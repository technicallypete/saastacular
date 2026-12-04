package tenancy

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// OS009-T1 (Plan §3.2, D10): the transaction-scoped acceptance primitives of the Group address invitation, ported from
// Beginify G120. The issue-side declarations (RecipientUser, RecipientAddress, Invitation.GroupAddress) stay in
// invitations.go; the statements (sqlInvitationIntent, sqlAcceptGroupAddress) stay in store.go.

// The kinds of app.rls_invitation_intent: an Organization invitation, a Group address invitation, or "" (NULL: an
// unknown or foreign id, or a Group row naming its recipient by user ID).
const (
	IntentOrganization = "organization"
	IntentGroupAddress = "group_address"
)

// The outcomes of app.invitation_accept_group_address beyond the claim set (ClaimJoined, ClaimUpgraded,
// ClaimAlreadyMember): the verified consumed replay of the same consumer with current or no longer current access (the
// entry wrote only the status continuation) and the refusal of a dead own credential or a consumed row past its deadline.
const (
	AddressReplayCurrent    = "replay_current"
	AddressReplayNotCurrent = "replay_not_current"
	AddressExpired          = "enrollment_expired"
)

// The two closed outcomes the address acceptance adds to the callback: both replay outcomes are reported as
// OutcomeInvitationReplayed; bounded-retry exhaustion is OutcomeAcceptanceBusy (Plan §4.1.2, S9).
const (
	OutcomeInvitationReplayed = "invitation_replayed"
	OutcomeAcceptanceBusy     = "acceptance_busy"
)

// InvitationIntentTx reads the trusted discriminator of invitation id of org inside the caller's transaction (always one
// row; no context is read): the kind (IntentOrganization, IntentGroupAddress or "") and whether it is pending.
func InvitationIntentTx(ctx context.Context, tx pgx.Tx, org OrganizationID, id InvitationID) (string, bool, error) {
	if zero(org) || zero(id) {
		return "", false, newError(CodeInvalidID)
	}
	var kind string
	var pending bool
	if err := tx.QueryRow(ctx, sqlInvitationIntent, uuidArg(id), uuidArg(org)).Scan(&kind, &pending); err != nil {
		return "", false, classify(err)
	}
	return kind, pending, nil
}

// AddressAcceptance is one call of the Group address acceptance entry: Credential is the digest of the enrollment
// credential the same callback's T1 issued (the handle's), Token the forwarded invitation token, and Issuer, Subject and
// Address the identity-attested evidence (built by the access facade only, never from request input).
type AddressAcceptance struct {
	Credential     []byte
	OrganizationID OrganizationID
	ID             InvitationID
	Token          string
	Issuer         string
	Subject        string
	Address        string
}

// AddressAcceptOutcome is the entry's row: Outcome one of ClaimJoined, ClaimUpgraded, ClaimAlreadyMember (all ids set),
// AddressReplayCurrent (ids set, nothing but the continuation written), AddressReplayNotCurrent or AddressExpired (ids
// zero).
type AddressAcceptOutcome struct {
	Outcome             string
	OrganizationID      OrganizationID
	GroupID             GroupID
	Role                string
	OrganizationBinding BindingID
	GroupBinding        BindingID
}

// AcceptGroupAddressTx calls app.invitation_accept_group_address once inside the caller's IDENTITY-shape transaction. A
// malformed token, address, principal or credential is refused before the statement; the entry's not_found is the closed
// invitation_not_found; its RAISEs arrive as their codes (enrollment_restricted P0001, issuer_authority_lost 23000). A
// lock conflict (55P03) or a class-40 abort is classified here like any store failure; the caller reads the SQLSTATE
// from its own transaction (the access facade's trackedTx) to decide a bounded retry. Any other outcome, or a success
// row without its ids, is internal.
func AcceptGroupAddressTx(ctx context.Context, tx pgx.Tx, a AddressAcceptance) (AddressAcceptOutcome, error) {
	if zero(a.OrganizationID) || zero(a.ID) || len(a.Credential) == 0 || a.Issuer == "" || a.Subject == "" {
		return AddressAcceptOutcome{}, newError(CodeInvalidID)
	}
	if !ValidInvitationToken(a.Token) {
		return AddressAcceptOutcome{}, newError(CodeInvalidToken)
	}
	addr, err := NormalizeAddress(a.Address)
	if err != nil {
		return AddressAcceptOutcome{}, err
	}
	var outcome string
	var org, group, ob, gb pgtype.UUID
	var role pgtype.Text
	if err := tx.QueryRow(ctx, sqlAcceptGroupAddress, a.Credential, uuidArg(a.OrganizationID), uuidArg(a.ID),
		InvitationDigest(a.Token), a.Issuer, a.Subject, addr).Scan(&outcome, &org, &group, &role, &ob, &gb); err != nil {
		return AddressAcceptOutcome{}, classify(one(err, CodeInvitationNotFound))
	}
	switch outcome {
	case claimNotFound:
		return AddressAcceptOutcome{}, newError(CodeInvitationNotFound)
	case AddressReplayNotCurrent, AddressExpired:
		return AddressAcceptOutcome{Outcome: outcome}, nil
	case ClaimJoined, ClaimUpgraded, ClaimAlreadyMember, AddressReplayCurrent:
	default:
		return AddressAcceptOutcome{}, newError(CodeInternal)
	}
	if !org.Valid || !group.Valid || !role.Valid || !ob.Valid || !gb.Valid {
		return AddressAcceptOutcome{}, newError(CodeInternal)
	}
	return AddressAcceptOutcome{Outcome: outcome, OrganizationID: OrganizationID(org.Bytes), GroupID: GroupID(group.Bytes),
		Role: role.String, OrganizationBinding: BindingID(ob.Bytes), GroupBinding: BindingID(gb.Bytes)}, nil
}
