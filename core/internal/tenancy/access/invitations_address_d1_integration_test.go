//go:build integration

package access

import (
	"context"
	"fmt"
	"testing"

	"core/internal/identity"
	"core/internal/tenancy"
)

// OS009-T1 D1 rows (Plan AC1-AC3): the Group address invitation through the access facade (IssueInvitation,
// AdmitInvitationAtCallback) and, for issue, the raw RLS-permitted INSERT. Ported from the Beginify G120 D1 test; this
// file currently holds the shared helper block only (the D1 tests follow in a later step). It reuses the P0 feasibility
// helpers (invitations_address_integration_test.go). Representative scale: one Organization per test and Groups of
// three members or fewer.
//
// UNVERIFIED (W2's facade, not yet read in this tree): IssuedInvitation, Recipient{Address}, the Invitation view fields
// IssuerDisplayName, IntendedAddress, ConsumedBy, Status and RecipientKind, EnrollmentAdmission,
// Service.AdmitInvitationAtCallback(ctx, evidence, handle, id, token) and tenancy.ParseInvitationID.

// d1Pending counts g's pending invitations (unconsumed and unrevoked).
func (e *itEnv) d1Pending(t *testing.T, g tenancy.GroupID) int {
	t.Helper()
	return e.memCount(t, `SELECT count(*) FROM app.invitations WHERE group_id = $1::text::uuid AND consumed_at IS NULL
  AND revoked_at IS NULL`, g.String())
}

// d1Groups counts u's Group bindings anywhere in org.
func (e *itEnv) d1Groups(t *testing.T, org tenancy.OrganizationID, u tenancy.UserID) int {
	t.Helper()
	return e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE organization_id = $1::text::uuid
  AND subject_user_id = $2::text::uuid AND scope_type = 'group'`, org.String(), u.String())
}

// d1Issue issues a Group address invitation of g through the facade as u in org; sel selects a Group context (nil for
// the plain Organization context).
func (e *itEnv) d1Issue(t *testing.T, u *itUser, org tenancy.OrganizationID, sel *tenancy.GroupID, g tenancy.GroupID, role,
	addr string) (IssuedInvitation, error) {
	t.Helper()
	var ctx context.Context
	var tc *TenantContext
	if sel == nil {
		ctx, tc = e.as(t, u, org)
	} else {
		c, done := beginAs(t, e.svc, context.Background(), u, org)
		t.Cleanup(done)
		ctx, tc = c, resolve(t, e.svc, c, org, *sel)
	}
	gid := g
	return e.svc.IssueInvitation(ctx, tc, Scope{Kind: tenancy.ScopeGroup, Group: &gid}, role, Recipient{Address: &addr}, 0)
}

// d1Insert is adrIssue with an optional selected Group context: the raw RLS-permitted INSERT as u.
func (e *itEnv) d1Insert(t *testing.T, u *itUser, org tenancy.OrganizationID, sel *tenancy.GroupID, g tenancy.GroupID, role,
	addr string) error {
	t.Helper()
	group := ""
	if sel != nil {
		group = sel.String()
	}
	ctx := context.Background()
	tx, err := e.rlsRuntime(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// UNVERIFIED: rlsSet's third argument is the selected Group (adrIssue passes "" for none).
	if err := rlsSet(ctx, tx, ptr(u.id.String()), ptr(org.String()), ptr(group), nil); err != nil {
		t.Fatal(err)
	}
	token := fmt.Sprintf("d1-token-%d-%s", itSeq.Add(1), e.canaries[0])
	if _, err := tx.Exec(ctx, adrIssueStmt, org.String(), g.String(), role, u.id.String(), addr, tenancy.InvitationDigest(token)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// d1AdmitWith runs the callback-time admission of the address invitation inv with the evidence ev and the handle h.
func (e *itEnv) d1AdmitWith(t *testing.T, ev identity.VerifiedAddress, h identity.EnrollmentHandle, inv, tok string) (EnrollmentAdmission, error) {
	t.Helper()
	id, err := tenancy.ParseInvitationID(inv)
	if err != nil {
		t.Fatalf("invitation id %q: %v", inv, err)
	}
	return e.svc.AdmitInvitationAtCallback(context.Background(), ev, h, id, tok)
}

// d1Admit is d1AdmitWith with r's attested evidence (r.sub, r.addr).
func (e *itEnv) d1Admit(t *testing.T, r adrRecipient, h identity.EnrollmentHandle, inv, tok string) (EnrollmentAdmission, error) {
	t.Helper()
	return e.d1AdmitWith(t, e.memAttest(t, r.sub, r.addr), h, inv, tok)
}

// d1Join issues a role invitation of g to r as bob and admits it through the facade (admitted).
func (e *itEnv) d1Join(t *testing.T, w *adrWorld, g tenancy.GroupID, r adrRecipient, role string) (string, string) {
	t.Helper()
	inv, tok := e.adrMustIssue(t, w.bob, w.org, g, role, r.addr)
	out, err := e.d1Admit(t, r, e.enrHandle(t, r.id, w.org), inv, tok)
	if err != nil || out.Outcome != string(tenancy.AdmitAdmitted) {
		t.Fatalf("fixture admission: %+v %v", out, err)
	}
	return inv, tok
}

// d1RemoveGroup deletes u's Group bindings (Workspace-only removal; the Organization binding survives).
func (e *itEnv) d1RemoveGroup(t *testing.T, w *adrWorld, u tenancy.UserID) {
	t.Helper()
	e.invRaw(t, w.carol, w.org, `DELETE FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'group'`, u.String())
}

// d1RemoveAgency deletes u's Group then Organization bindings (the departure records an unlifted restriction).
func (e *itEnv) d1RemoveAgency(t *testing.T, w *adrWorld, u tenancy.UserID) {
	t.Helper()
	e.d1RemoveGroup(t, w, u)
	e.invRaw(t, w.carol, w.org, `DELETE FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'organization'`, u.String())
}

// d1ViewKey is the comparable shape of an invitation view (no ID, deadline or token).
func d1ViewKey(v Invitation) string {
	group, issuer := "", ""
	if v.Scope.Group != nil {
		group = v.Scope.Group.String()
	}
	if v.IssuerDisplayName != nil {
		issuer = *v.IssuerDisplayName
	}
	return fmt.Sprintf("scope=%v/%s role=%s issuer=%q user=%t address=%t consumed=%t status=%s kind=%s", v.Scope.Kind, group, v.Role,
		issuer, v.IntendedUserID != nil, v.IntendedAddress != nil, v.ConsumedBy != nil, v.Status, v.RecipientKind)
}
