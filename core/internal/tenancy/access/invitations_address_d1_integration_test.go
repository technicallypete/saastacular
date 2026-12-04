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
// AdmitInvitationAtCallback) and, for issue, the raw RLS-permitted INSERT. Ported from the Beginify G120 D1 test with
// personnel removed and Workspace/Agency renamed Group/Organization: the shared helper block, then the address-accept-it
// rows TestAddressInvitationAcceptance (M-1..M-4), TestAddressInvitationRefusals (C-1..C-4) and
// TestAddressInvitationReplayRows (R-3). It reuses the P0 feasibility helpers (invitations_address_integration_test.go).
// Representative scale: one Organization per test and Groups of three members or fewer.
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

// d1OrgRoles lists u's Organization-scope roles in org (sorted, comma-separated; empty when none).
func (e *itEnv) d1OrgRoles(t *testing.T, org tenancy.OrganizationID, u tenancy.UserID) string {
	t.Helper()
	var s string
	if err := e.setup.QueryRow(context.Background(), `SELECT coalesce(string_agg(role::text, ',' ORDER BY role::text), '')
  FROM app.role_bindings WHERE organization_id = $1::text::uuid AND subject_user_id = $2::text::uuid
  AND scope_type = 'organization'`, org.String(), u.String()).Scan(&s); err != nil {
		t.Fatalf("Organization roles: %v", err)
	}
	return s
}

// TestAddressInvitationAcceptance (AC2; Plan §6.1 M-1..M-4): one subtest per destination enrollment mode
// (tenancy.EnrollmentInviteOnly, EnrollmentRequestAccess, EnrollmentOpen), each with five recipient rows: a newcomer
// (M-1), a plain Organization member and an org_admin outside the Group (M-2), and a group_member of the named Group who
// also belongs to a second Group, offered a higher and an equal role (M-3). Organization roles are preserved (or created
// as org_member for the newcomer) with exactly one membership row, only the exact Group binding is created or upgraded,
// the invitation is consumed with its invitation.consumed audit event, no enrollment request is written, and the
// admitted newcomer creates a Group through the access facade Service.CreateGroup (M-4).
func TestAddressInvitationAcceptance(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	admitted, already := string(tenancy.AdmitAdmitted), string(tenancy.AdmitAlreadyMember)
	type row struct {
		name       string
		newcomer   bool
		orgRole    tenancy.OrganizationRole // the existing recipient's Organization role (unused for the newcomer)
		prior      tenancy.GroupRole        // the existing role on the named Group ("" for none)
		role       string                   // the offered Group role
		want       string                   // the facade outcome
		newBinding bool                     // a new binding on the named Group
	}
	rows := []row{
		{"newcomer", true, tenancy.OrgMember, "", "group_member", admitted, true},
		{"org_member_outside_group", false, tenancy.OrgMember, "", "group_member", admitted, true},
		{"org_admin_outside_group", false, tenancy.OrgAdmin, "", "group_member", admitted, true},
		{"lower_group_role", false, tenancy.OrgMember, tenancy.GroupMember, "group_admin", admitted, false},
		{"equal_group_role", false, tenancy.OrgMember, tenancy.GroupMember, "group_member", already, false},
	}
	for _, mode := range []tenancy.EnrollmentMode{tenancy.EnrollmentInviteOnly, tenancy.EnrollmentRequestAccess, tenancy.EnrollmentOpen} {
		t.Run(string(mode), func(t *testing.T) {
			for _, k := range rows {
				t.Run(k.name, func(t *testing.T) {
					e.adrMode(t, w.org, string(mode))
					g := e.adrGroup(t, w)
					var r adrRecipient
					var second tenancy.GroupID
					if k.newcomer {
						r = e.adrNewcomer(t)
					} else {
						u := e.newUser(t)
						e.grantOrg(t, w.org, u, k.orgRole)
						r = adrMemberOf(u)
						if k.prior != "" {
							e.grantGroup(t, w.org, g, u, k.prior)
							// M-3: also a member of a second Group, which must not change.
							second = e.adrGroup(t, w)
							e.grantGroup(t, w.org, second, u, tenancy.GroupMember)
						}
					}
					rolesBefore := e.d1OrgRoles(t, w.org, r.id)
					groupsBefore := e.d1Groups(t, w.org, r.id)
					inv, tok := e.adrMustIssue(t, w.bob, w.org, g, k.role, r.addr)
					h := e.enrHandle(t, r.id, w.org)
					out, err := e.d1Admit(t, r, h, inv, tok)
					if err != nil || out.Outcome != k.want {
						t.Fatalf("admission: %+v %v, want %s", out, err, k.want)
					}
					if n := e.memOrgBindings(t, w.org, r.id); n != 1 {
						t.Fatalf("Organization membership bindings: %d, want 1", n)
					}
					wantRoles := rolesBefore
					if k.newcomer {
						wantRoles = "org_member"
					}
					if got := e.d1OrgRoles(t, w.org, r.id); got != wantRoles {
						t.Fatalf("Organization roles: %q, want %q (preserved, or created as org_member)", got, wantRoles)
					}
					if n := e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid
  AND scope_type = 'group' AND scope_id = $2::text::uuid AND role = $3`, r.id.String(), g.String(), k.role); n != 1 {
						t.Fatalf("Group binding at %s: %d, want 1", k.role, n)
					}
					want := groupsBefore
					if k.newBinding {
						want++
					}
					if n := e.d1Groups(t, w.org, r.id); n != want {
						t.Fatalf("Group bindings in the Organization: %d, want %d (only the exact Group)", n, want)
					}
					if !zero(second) {
						if n := e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid
  AND scope_type = 'group' AND scope_id = $2::text::uuid AND role = 'group_member'`, r.id.String(), second.String()); n != 1 {
							t.Fatalf("second Group binding: %d group_member rows, want 1 (unchanged)", n)
						}
					}
					if n := e.memCount(t, `SELECT count(*) FROM app.invitations WHERE id = $1::text::uuid AND consumed_at IS NOT NULL`,
						inv); n != 1 {
						t.Fatalf("the invitation must be consumed")
					}
					if n := e.cbConsumedEvents(t, inv); n != 1 {
						t.Fatalf("invitation.consumed audit events: %d, want 1", n)
					}
					// No enrollment request (00016 app.enrollment_requests) in any mode: the address claim is the admission.
					if n := e.memCount(t, `SELECT count(*) FROM app.enrollment_requests WHERE organization_id = $1::text::uuid
  AND user_id = $2::text::uuid`, w.org.String(), r.id.String()); n != 0 {
						t.Fatalf("enrollment request rows: %d, want 0", n)
					}
					if k.want == admitted {
						if ok, _ := e.enrAdmitted(t, h); !ok {
							t.Fatalf("the credential must carry the admission proof")
						}
					}
					if k.newcomer {
						// M-4: the admitted newcomer signs in ordinarily (the membership binding exists, so the fixture adds
						// none) and creates a Group through the access facade (group.create), as its initial group_owner.
						nu := &itUser{id: r.id, sub: r.sub, first: "Newcomer"}
						e.bind(t, nu, w.org)
						ctx, tc := e.as(t, nu, w.org)
						slug := fmt.Sprintf("d1-new-%d", itSeq.Add(1))
						created, err := e.svc.CreateGroup(ctx, tc, "Newcomer Group "+slug, slug)
						if err != nil {
							t.Fatalf("group.create after admission: %v", err)
						}
						if n := e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid
  AND scope_type = 'group' AND scope_id = $2::text::uuid AND role = 'group_owner'`, r.id.String(), created.Group.ID.String()); n != 1 {
							t.Fatalf("group.create after admission: %d owner bindings, want 1", n)
						}
						if n := e.memOrgBindings(t, w.org, r.id); n != 1 {
							t.Fatalf("Organization membership bindings after group.create: %d, want 1", n)
						}
					}
				})
			}
		})
	}
}

// TestAddressInvitationRefusals (AC3; Plan §6.1 C-1..C-4): Invite only. Each refusal leaves the recipient's bindings,
// the invitation's consumption, the Organization's audit rows, restrictions and the credential's proof and continuation
// unchanged (zero writes).
func TestAddressInvitationRefusals(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	e.adrMode(t, w.org, string(tenancy.EnrollmentInviteOnly))
	foreign := e.org(t, fmt.Sprintf("D1 Foreign %d", itSeq.Add(1)))
	pending := func(t *testing.T, issuer *itUser) (tenancy.GroupID, adrRecipient, string, string, identity.EnrollmentHandle) {
		t.Helper()
		g := e.adrGroup(t, w)
		if issuer != w.bob {
			e.grantGroup(t, w.org, g, issuer, tenancy.GroupAdmin)
		}
		r := e.adrNewcomer(t)
		inv, tok := e.adrMustIssue(t, issuer, w.org, g, "group_member", r.addr)
		return g, r, inv, tok, e.enrHandle(t, r.id, w.org)
	}
	refused := func(t *testing.T, name string, g tenancy.GroupID, u tenancy.UserID, inv string, h identity.EnrollmentHandle,
		call func() error, code Code, field string) {
		t.Helper()
		before := e.adrSnapOf(t, w, u, g, inv, h.Digest[:])
		memWantCode(t, name, call(), code, field)
		adrWant(t, name, e.adrSnapOf(t, w, u, g, inv, h.Digest[:]), before)
	}

	t.Run("wrong_subject", func(t *testing.T) {
		// Address possession is the authority (intended_user_id stays NULL until the claim). A wrong subject is evidence
		// attested for a different canonical user than the credential's: refused invalid_input (evidence) before any
		// statement, nothing written for either user.
		g, r, inv, tok, h := pending(t, w.bob)
		other := e.adrNewcomer(t)
		otherBefore := e.adrSnapOf(t, w, other.id, g, inv, h.Digest[:])
		refused(t, "wrong subject", g, r.id, inv, h, func() error {
			_, err := e.d1AdmitWith(t, e.memAttest(t, other.sub, other.addr), h, inv, tok)
			return err
		}, CodeInvalidInput, fieldEvidence)
		adrWant(t, "the other subject after the wrong subject", e.adrSnapOf(t, w, other.id, g, inv, h.Digest[:]), otherBefore)
	})
	t.Run("wrong_address", func(t *testing.T) {
		// The right subject with another address: the entry's exact-intent decision is the closed not_found.
		g, r, inv, tok, h := pending(t, w.bob)
		refused(t, "wrong address", g, r.id, inv, h, func() error {
			_, err := e.d1Admit(t, adrRecipient{sub: r.sub, id: r.id, addr: memAddr("d1x")}, h, inv, tok)
			return err
		}, CodeNotFound, "")
	})
	t.Run("foreign_host", func(t *testing.T) {
		g, r, inv, tok, h := pending(t, w.bob)
		h.Origin = itOriginOf(foreign)
		refused(t, "foreign host", g, r.id, inv, h, func() error {
			_, err := e.d1Admit(t, r, h, inv, tok)
			return err
		}, CodeConflict, fieldHostChanged)
	})
	t.Run("unverified_evidence", func(t *testing.T) {
		g, r, inv, tok, h := pending(t, w.bob)
		refused(t, "unverified evidence", g, r.id, inv, h, func() error {
			_, err := e.d1AdmitWith(t, identity.VerifiedAddress{}, h, inv, tok)
			return err
		}, CodeInvalidInput, fieldEvidence)
	})
	t.Run("disabled_recipient", func(t *testing.T) {
		g := e.adrGroup(t, w)
		u := e.newUser(t)
		e.grantOrg(t, w.org, u, tenancy.OrgMember)
		r := adrMemberOf(u)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		h := e.enrHandle(t, r.id, w.org)
		ev := e.memAttest(t, r.sub, r.addr)
		// The existing disable fixture (audit/authority tests): status 'disabled' with disabled_at set, a trusted write.
		e.adrTrusted(t, `UPDATE app.users SET status = 'disabled', disabled_at = now() WHERE id = $1::text::uuid`, r.id.String())
		// 00027 decision 2: a disabled recipient (enabled IS NOT TRUE) is the closed not_found, never distinguishable.
		refused(t, "disabled recipient", g, r.id, inv, h, func() error {
			_, err := e.d1AdmitWith(t, ev, h, inv, tok)
			return err
		}, CodeNotFound, "")
	})
	t.Run("barred_unlifted_restriction", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		e.d1Join(t, w, g, r, "group_member")
		e.d1RemoveAgency(t, w, r.id)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		h := e.enrHandle(t, r.id, w.org)
		if s := e.adrSnapOf(t, w, r.id, g, inv, h.Digest[:]); s.restrictions < 1 {
			t.Fatalf("the Organization removal must record an unlifted restriction: %+v", s)
		}
		refused(t, "barred", g, r.id, inv, h, func() error {
			_, err := e.d1Admit(t, r, h, inv, tok)
			return err
		}, CodeConflict, fieldEnrollmentRestricted)
	})
	t.Run("expired", func(t *testing.T) {
		g, r, inv, tok, h := pending(t, w.bob)
		e.adrExpire(t, inv)
		// 00027 decision 4: a pending row past expires_at is the closed not_found (the consumed-row case is
		// enrollment_expired, covered by the callback tests), nothing written.
		refused(t, "expired", g, r.id, inv, h, func() error {
			_, err := e.d1Admit(t, r, h, inv, tok)
			return err
		}, CodeNotFound, "")
	})
	t.Run("revoked", func(t *testing.T) {
		g, r, inv, tok, h := pending(t, w.bob)
		a := perHold(t, e.rlsRuntime(t), w.bob, w.org)
		if _, err := a.tx.Exec(a.ctx, `UPDATE app.invitations SET revoked_at = now() WHERE id = $1::text::uuid`, inv); err != nil {
			t.Fatalf("revoke: %v (SQLSTATE %s)", err, pgState(err))
		}
		if err := a.tx.Commit(a.ctx); err != nil {
			t.Fatal(err)
		}
		refused(t, "revoked", g, r.id, inv, h, func() error {
			_, err := e.d1Admit(t, r, h, inv, tok)
			return err
		}, CodeNotFound, "")
	})
	t.Run("issuer_demoted_between_issue_and_claim", func(t *testing.T) {
		// frank (org_admin) issues as group_admin of g, then is demoted to group_member: issuer_authority_lost, which the
		// enrollment closed set answers as not_found.
		g, r, inv, tok, h := pending(t, w.frank)
		e.invRaw(t, w.carol, w.org, `UPDATE app.role_bindings SET role = 'group_member' WHERE subject_user_id = $1::text::uuid
  AND scope_type = 'group' AND scope_id = $2::text::uuid`, w.frank.id.String(), g.String())
		refused(t, "issuer demoted", g, r.id, inv, h, func() error {
			_, err := e.d1Admit(t, r, h, inv, tok)
			return err
		}, CodeNotFound, "")
	})
}

// TestAddressInvitationReplayRows (AC3; Plan §6.1 R-3): replay cannot restore removed membership. Each replay row asserts
// the facade's closed answer (invitation_replayed with the continuation, never a binding or a proof), the guarded
// recovery reader's current flag, and the entry's outcome by name through the database contract.
func TestAddressInvitationReplayRows(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	c := e.rlsRuntime(t)
	e.adrMode(t, w.org, string(tenancy.EnrollmentInviteOnly))
	replayed := func(t *testing.T, name string, g tenancy.GroupID, r adrRecipient, inv, tok, outcome string, current bool) {
		t.Helper()
		h := e.enrHandle(t, r.id, w.org)
		before := e.adrSnapOf(t, w, r.id, g, inv, h.Digest[:])
		out, err := e.d1Admit(t, r, h, inv, tok)
		if err != nil || out.Outcome != tenancy.OutcomeInvitationReplayed || !zero(out.BindingID) {
			t.Fatalf("%s facade: %+v %v, want %s without a binding", name, out, err, tenancy.OutcomeInvitationReplayed)
		}
		want := before
		want.continued = 1
		adrWant(t, name+" (facade: continuation, no second grant, no proof)", e.adrSnapOf(t, w, r.id, g, inv, h.Digest[:]), want)
		if _, cur := e.adrRecovery(t, c, r.id, inv, w.org); cur != current {
			t.Fatalf("%s: recovery current %v, want %v", name, cur, current)
		}
		hash := e.adrCred(t, w.org, r.id)
		before = e.adrSnapOf(t, w, r.id, g, inv, hash)
		db, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
		if err != nil || db.outcome != outcome {
			t.Fatalf("%s entry: %+v %v (SQLSTATE %s), want %s", name, db, err, pgState(err), outcome)
		}
		want = before
		want.continued = 1
		adrWant(t, name+" (entry)", e.adrSnapOf(t, w, r.id, g, inv, hash), want)
	}

	t.Run("authentic_retry_replay_current", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv, tok := e.d1Join(t, w, g, r, "group_member")
		replayed(t, "authentic retry", g, r, inv, tok, "replay_current", true)
	})
	t.Run("group_only_removal_replay_not_current", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv, tok := e.d1Join(t, w, g, r, "group_member")
		e.d1RemoveGroup(t, w, r.id)
		if n := e.memOrgBindings(t, w.org, r.id); n != 1 {
			t.Fatalf("the Organization binding must survive: %d", n)
		}
		replayed(t, "after Group-only removal", g, r, inv, tok, "replay_not_current", false)
	})
	t.Run("unlifted_restriction_first_and_on_replay", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv1, tok1 := e.d1Join(t, w, g, r, "group_member")
		e.d1RemoveAgency(t, w, r.id)
		inv2, tok2 := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		h := e.enrHandle(t, r.id, w.org)
		before := e.adrSnapOf(t, w, r.id, g, inv2, h.Digest[:])
		if before.restrictions < 1 {
			t.Fatalf("the Organization removal must record an unlifted restriction: %+v", before)
		}
		_, err := e.d1Admit(t, r, h, inv2, tok2)
		memWantCode(t, "first acceptance while restricted", err, CodeConflict, fieldEnrollmentRestricted)
		adrWant(t, "after the first refusal", e.adrSnapOf(t, w, r.id, g, inv2, h.Digest[:]), before)
		_, err = e.d1Admit(t, r, h, inv1, tok1)
		memWantCode(t, "replay while restricted", err, CodeConflict, fieldEnrollmentRestricted)
		adrWant(t, "after the replay refusal (restriction still unlifted)", e.adrSnapOf(t, w, r.id, g, inv2, h.Digest[:]), before)
	})
	t.Run("pending_after_organization_removal_enrollment_restricted", func(t *testing.T) {
		g := e.adrGroup(t, w)
		u := e.newUser(t)
		e.grantOrg(t, w.org, u, tenancy.OrgMember)
		r := adrMemberOf(u)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		e.d1RemoveAgency(t, w, r.id)
		h := e.enrHandle(t, r.id, w.org)
		before := e.adrSnapOf(t, w, r.id, g, inv, h.Digest[:])
		_, err := e.d1Admit(t, r, h, inv, tok)
		memWantCode(t, "pending after Organization removal", err, CodeConflict, fieldEnrollmentRestricted)
		after := e.adrSnapOf(t, w, r.id, g, inv, h.Digest[:])
		adrWant(t, "after the refusal", after, before)
		if after.consumed != 0 || e.d1Pending(t, g) != 1 {
			t.Fatalf("the invitation must stay pending: %+v", after)
		}
	})
}
