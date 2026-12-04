//go:build integration

package access

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"core/internal/tenancy"
)

// TestAuthority is the G060 b2 entry point for the owner-only Group-management override and the bounded enabled mode
// (Plan r0 §5.2 T4/T5, r1 C3/C4/C5, correction02 C02-2): AUT-1..6 (owner-only write, direct runtime SQL, generic policy
// patch, default false, audit reasons) and MEM-OVR-1..8 (bounded administration, exclusions, self-grant refusals, the
// stale issuer and the independent-issuer upgrade). Subtest names follow the "<ROW-ID> <description>" convention, so a
// row selector is '^TestAuthority$/^MEM-OVR-8_'.
func TestAuthority(t *testing.T) {
	for _, c := range []struct {
		name string
		run  func(*testing.T)
	}{
		{"AUT-1 owner enables and disables with audit reasons", aut1OwnerEnablesDisables},
		{"AUT-2 admin, Group owner and member are refused", aut2NonOwnersRefused},
		{"AUT-3 direct runtime SQL by an admin meets the guard", aut3DirectSQLGuard},
		{"AUT-4 generic policy patch never sets the override", aut4GenericPolicyPatch},
		{"AUT-5 fresh Organizations default to false", aut5DefaultFalse},
		{"AUT-6 a disabled owner's raw runtime UPDATE meets the enabled-owner guard", aut6DisabledOwnerRawDenied},
		// OS009 (Req 1; Beginify G124 AUT-8..11): the Organization member picker authority (inviteOrganizationMembers).
		{"AUT-8 Group-only owner and admin read no Organization directory", aut8GroupOnlyNoDirectory},
		{"AUT-9 Group-only managers cannot invite by user ID", aut9GroupOnlyCannotIssue},
		{"AUT-10 another Organization's admin meets not_found", aut10OtherOrganizationAdminNotFound},
		{"AUT-11 picker refusal and override audit rows", aut11PickerAuditRows},
		{"MEM-OVR-1 enabled staff administer ordinary members and invitations", memOvr1EnabledAdministers},
		{"MEM-OVR-2 exclusions under the override", memOvr2Exclusions},
		{"MEM-OVR-3 disabled override denies the next administration", memOvr3DisableDenies},
		{"MEM-OVR-5 self-targeted legacy intent is never consumed", memOvr5SelfIntent},
		{"MEM-OVR-6 override issuer, new member consumes", memOvr6NewMemberConsumes},
		{"MEM-OVR-7 owner self-demotion and member leave unchanged", memOvr7OwnerAndLeave},
		{"MEM-OVR-8 independent manager upgrades a member by invitation", memOvr8IndependentUpgrade},
		{"O-OVR-2 invitation issued under the override, override disabled", oOvr2StaleOverrideIssuer},
		{"O-OVR-4 issuer disabled before the claim", oOvr4IssuerDisabled},
	} {
		t.Run(c.name, c.run)
	}
}

// ovrWorld is one Organization with an owner o, an admin f (no Group binding), a Group g created by o and members m and u.
type ovrWorld struct {
	e          *itEnv
	a          tenancy.OrganizationID
	g          tenancy.Group
	o, f, m, u *itUser
}

func newOvrWorld(t *testing.T, label string) ovrWorld {
	t.Helper()
	e := setupIT(t)
	w := ovrWorld{e: e, o: e.newUser(t), f: e.newUser(t), m: e.newUser(t), u: e.newUser(t)}
	w.a = e.org(t, label)
	e.grantOrg(t, w.a, w.o, tenancy.OrgOwner)
	e.grantOrg(t, w.a, w.f, tenancy.OrgAdmin)
	e.grantOrg(t, w.a, w.m, tenancy.OrgMember)
	e.grantOrg(t, w.a, w.u, tenancy.OrgMember)
	w.g = e.group(t, w.a, w.o, label+" Group", fmt.Sprintf("ovr-%d", itSeq.Add(1)))
	e.grantGroup(t, w.a, w.g.ID, w.m, tenancy.GroupMember)
	for _, x := range []*itUser{w.o, w.f, w.m, w.u} {
		e.bind(t, x, w.a)
	}
	return w
}

func (w ovrWorld) scope() Scope {
	gid := w.g.ID
	return Scope{Kind: tenancy.ScopeGroup, Group: &gid}
}

func (w ovrWorld) setOverride(t *testing.T, enabled bool) {
	t.Helper()
	c, tc := w.e.as(t, w.o, w.a)
	v, err := w.e.svc.SetGroupManagementOverride(c, tc, enabled)
	if err != nil || v.OverrideEnabled != enabled {
		t.Fatalf("owner sets the override to %t: %+v %v", enabled, v, err)
	}
}

func (w ovrWorld) overrideValue(t *testing.T) bool {
	t.Helper()
	var v bool
	if err := w.e.setup.QueryRow(context.Background(), `SELECT group_management_override FROM app.organizations WHERE id = $1::text::uuid`,
		w.a.String()).Scan(&v); err != nil {
		t.Fatalf("override value: %v", err)
	}
	return v
}

func (w ovrWorld) events(t *testing.T, action, extra string, args ...any) int {
	t.Helper()
	return w.e.memCount(t, `SELECT count(*) FROM audit.events WHERE organization_id = $1::text::uuid AND action = $2`+extra,
		append([]any{w.a.String(), action}, args...)...)
}

// g124World is ovrWorld plus the Group gw created by wo, an ordinary Organization member (so gw's owner), with wa,
// another ordinary Organization member, as gw's admin: G124's two Group-only managers. The override stays off.
type g124World struct {
	ovrWorld
	gw     tenancy.Group
	wo, wa *itUser
}

func newG124World(t *testing.T, label string) g124World {
	t.Helper()
	w := g124World{ovrWorld: newOvrWorld(t, label)}
	e := w.e
	w.wo, w.wa = e.newUser(t), e.newUser(t)
	e.grantOrg(t, w.a, w.wo, tenancy.OrgMember)
	e.grantOrg(t, w.a, w.wa, tenancy.OrgMember)
	w.gw = e.group(t, w.a, w.wo, label+" Group", fmt.Sprintf("ovr-%d", itSeq.Add(1)))
	e.grantGroup(t, w.a, w.gw.ID, w.wa, tenancy.GroupAdmin)
	for _, x := range []*itUser{w.wo, w.wa} {
		e.bind(t, x, w.a)
	}
	return w
}

func (w g124World) wscope() Scope {
	gid := w.gw.ID
	return Scope{Kind: tenancy.ScopeGroup, Group: &gid}
}

// managers is G124's two Group-only managers of gw.
func (w g124World) managers() []struct {
	what string
	u    *itUser
} {
	return []struct {
		what string
		u    *itUser
	}{{"the Group-only owner", w.wo}, {"the Group-only admin", w.wa}}
}

// g124Refusal is a refusal's contract shape (code and field); an identical refusal has an identical shape.
func g124Refusal(err error) string {
	var ae *Error
	if !errors.As(err, &ae) {
		return fmt.Sprintf("not an access error: %v", err)
	}
	return fmt.Sprintf("%v|%v", ae.Code, ae.Field)
}

// g124ReaderStmts counts the captured statements that name the candidate reader.
func g124ReaderStmts(h *hookDB) int {
	n := 0
	for _, s := range h.capturedStmts() {
		if strings.Contains(s.sql, "invitation_candidates") {
			n++
		}
	}
	return n
}

// aut8GroupOnlyNoDirectory (G124 AC1): the Group-only owner and admin of gw list no candidates, on the first page
// and from a real mid-directory cursor, at limits 1 and 100: the same forbidden refusal every time, no candidate and no
// reader statement (the gate is the act's first statement). The control: the Organization owner o, owner of its own Group g,
// reads g's candidates through a captured reader statement (the matcher is live). The Group read's hint follows the same
// helper: false for both managers of gw, true for o on g.
func aut8GroupOnlyNoDirectory(t *testing.T) {
	w := newG124World(t, "AUT8")
	e := w.e
	defer e.hook.reset()
	oc, otc := e.as(t, w.o, w.a)
	e.hook.reset()
	e.hook.capture = true
	page, err := e.svc.ListInvitationCandidates(oc, otc, w.g.ID, "", 100)
	if err != nil || len(page.Candidates) < 2 {
		t.Fatalf("the Organization owner lists its own Group's candidates: %+v %v", page, err)
	}
	if g124ReaderStmts(e.hook) == 0 {
		t.Fatal("the control read captured no candidate reader statement; the statement matcher is stale")
	}
	if g, err := e.svc.GetGroupOnboarding(oc, otc, w.g.ID); err != nil || !g.CanInviteOrganizationMembers {
		t.Errorf("the Organization owner's hint on its own Group: %+v %v, want can_invite_organization_members true", g, err)
	}
	mid := page.Candidates[len(page.Candidates)/2].UserID.String()
	first := ""
	for _, m := range w.managers() {
		c, tc := e.as(t, m.u, w.a)
		for _, after := range []string{"", mid} {
			for _, limit := range []int{1, 100} {
				what := fmt.Sprintf("%s lists gw's candidates (cursor %t, limit %d)", m.what, after != "", limit)
				e.hook.reset()
				e.hook.capture = true
				p, err := e.svc.ListInvitationCandidates(c, tc, w.gw.ID, after, limit)
				memWantCode(t, what, err, CodeForbidden, "")
				if len(p.Candidates) != 0 || p.Next != nil {
					t.Errorf("%s: %d candidates, next %v; want none", what, len(p.Candidates), p.Next)
				}
				if n := g124ReaderStmts(e.hook); n != 0 {
					t.Errorf("%s: %d candidate reader statements, want none", what, n)
				}
				if s := g124Refusal(err); first == "" {
					first = s
				} else if s != first {
					t.Errorf("%s: refusal %s differs from the first %s", what, s, first)
				}
			}
		}
		g, err := e.svc.GetGroupOnboarding(c, tc, w.gw.ID)
		if err != nil || !g.CanManage || g.CanInviteOrganizationMembers {
			t.Errorf("%s's hints on gw: %+v %v, want can_manage true and can_invite_organization_members false", m.what, g, err)
		}
	}
}

// aut9GroupOnlyCannotIssue (G124 AC3): each Group-only manager posting a gw invitation for an Organization
// member, a non-member and an unknown user ID meets the same forbidden refusal and writes no invitation row; the raw
// runtime INSERT of the same invitation for the member and the non-member is the engine's 42501 with zero rows. The
// control: the Organization owner o's raw insert in its own Group g for the member is admitted (one row, rolled back).
func aut9GroupOnlyCannotIssue(t *testing.T) {
	w := newG124World(t, "AUT9")
	e := w.e
	outsider := e.newUser(t) // no binding in the Organization: a non-member
	unknown, err := tenancy.ParseUserID(rlsUUID(t))
	if err != nil {
		t.Fatal(err)
	}
	rows := func() int {
		return e.memCount(t, `SELECT count(*) FROM app.invitations WHERE group_id = $1::text::uuid`, w.gw.ID.String())
	}
	before := rows()
	recipients := []struct {
		what string
		id   tenancy.UserID
	}{{"an Organization member", w.u.id}, {"a non-member", outsider.id}, {"an unknown user ID", unknown}}
	first := ""
	for _, m := range w.managers() {
		c, tc := e.as(t, m.u, w.a)
		for _, r := range recipients {
			id := r.id
			what := fmt.Sprintf("%s invites %s to gw", m.what, r.what)
			_, err := e.svc.IssueInvitation(c, tc, w.wscope(), string(tenancy.GroupMember), Recipient{UserID: &id}, 0)
			memWantCode(t, what, err, CodeForbidden, "")
			if s := g124Refusal(err); first == "" {
				first = s
			} else if s != first {
				t.Errorf("%s: refusal %s differs from the first %s", what, s, first)
			}
		}
	}
	if n := rows(); n != before {
		t.Errorf("gw's invitation rows: %d after the refusals, want %d", n, before)
	}
	const insert = `INSERT INTO app.invitations (id, organization_id, scope_type, scope_id, group_id, role, issuer_user_id,
  intended_user_id, token_digest, expires_at) VALUES (gen_random_uuid(), $1::uuid, 'group', $2::uuid, $2::uuid, 'group_member', $3::uuid,
  $4::uuid, sha256(convert_to(gen_random_uuid()::text, 'UTF8')), now() + interval '7 days')`
	rt := e.rlsRuntime(t)
	for _, m := range w.managers() {
		rlsTx(t, rt, ptr(m.u.id.String()), ptr(w.a.String()), ptr(""), nil, func(tx pgx.Tx) {
			for _, r := range []struct {
				what string
				u    *itUser
			}{{"an Organization member", w.u}, {"a non-member", outsider}} {
				if st, n := rlsStmt(t, tx, insert, w.a.String(), w.gw.ID.String(), m.u.id.String(), r.u.id.String()); st != "42501" || n != 0 {
					t.Errorf("%s's raw gw invitation insert for %s: SQLSTATE %q rows %d, want 42501 and none", m.what, r.what, st, n)
				}
			}
		})
	}
	rlsTx(t, rt, ptr(w.o.id.String()), ptr(w.a.String()), ptr(""), nil, func(tx pgx.Tx) {
		if st, n := rlsStmt(t, tx, insert, w.a.String(), w.g.ID.String(), w.o.id.String(), w.u.id.String()); st != "" || n != 1 {
			t.Errorf("the Organization owner's raw invitation insert in its own Group: SQLSTATE %q rows %d, want one row", st, n)
		}
	})
}

// aut10OtherOrganizationAdminNotFound (G124 AC6): an Organization admin of B, in B's context, against A's Groups (o's g
// and the Group-only gw) meets not_found on the picker and on the issue: the active-Organization target rule holds
// before the picker authority.
func aut10OtherOrganizationAdminNotFound(t *testing.T) {
	w := newG124World(t, "AUT10")
	e := w.e
	b := e.org(t, "AUT10 B")
	adminB := e.newUser(t)
	e.grantOrg(t, b, adminB, tenancy.OrgAdmin)
	e.bind(t, adminB, b)
	c, tc := e.as(t, adminB, b)
	for _, g := range []struct {
		what string
		id   tenancy.GroupID
	}{{"A's Group g", w.g.ID}, {"A's Group gw", w.gw.ID}} {
		gid := g.id
		_, err := e.svc.ListInvitationCandidates(c, tc, gid, "", 0)
		memWantCode(t, "B's admin lists the candidates of "+g.what, err, CodeNotFound, "")
		_, err = e.svc.IssueInvitation(c, tc, Scope{Kind: tenancy.ScopeGroup, Group: &gid}, string(tenancy.GroupMember), Recipient{UserID: &w.u.id}, 0)
		memWantCode(t, "B's admin invites to "+g.what, err, CodeNotFound, "")
	}
}

// aut11PickerAuditRows (G124 AC12, with the AC11 decision records): a Group-only owner's picker and issue refusals
// (C4) each write exactly one access.denied row (the operation, role_not_permitted, gw as the Group resource) and one
// deny access.decision record, and no access.override_used row; the Organization admin f's issue under the override (C2)
// writes exactly one access.override_used row for gw and one allow record with allowed_override.
func aut11PickerAuditRows(t *testing.T) {
	w := newG124World(t, "AUT11")
	e := w.e
	denials := func(op string, actor *itUser) int {
		return e.memCount(t, `SELECT count(*) FROM audit.events WHERE action = 'access.denied' AND outcome = 'denied' AND operation = $1
  AND reason = 'role_not_permitted' AND actor_user_id = $2::text::uuid AND organization_id = $3::text::uuid
  AND group_id = $4::text::uuid AND resource_type = 'group' AND resource_id = $4::text::uuid`, op, actor.id.String(), w.a.String(), w.gw.ID.String())
	}
	overrides := func(actor *itUser) int {
		return w.events(t, "access.override_used", " AND actor_user_id = $3::text::uuid AND resource_type = 'group' AND group_id = $4::text::uuid",
			actor.id.String(), w.gw.ID.String())
	}
	c, tc := e.as(t, w.wo, w.a)
	for _, op := range []struct {
		name string
		call func() error
	}{
		{opInvitationCandidates, func() error {
			_, err := e.svc.ListInvitationCandidates(c, tc, w.gw.ID, "", 0)
			return err
		}},
		{opInvitationIssue, func() error {
			_, err := e.svc.IssueInvitation(c, tc, w.wscope(), string(tenancy.GroupMember), Recipient{UserID: &w.u.id}, 0)
			return err
		}},
	} {
		from := len(e.logs.String())
		memWantCode(t, "the Group-only owner's "+op.name, op.call(), CodeForbidden, "")
		if n := denials(op.name, w.wo); n != 1 {
			t.Errorf("%s: access.denied rows %d, want 1", op.name, n)
		}
		recs := e.memOpRecords(t, from, op.name)
		if len(recs) != 1 || recs[0]["outcome"] != outcomeDeny || recs[0]["reason"] != string(reasonRoleNotPermitted) {
			t.Errorf("%s: access.decision records %v, want one deny with reason role_not_permitted", op.name, recs)
		}
	}
	if n := overrides(w.wo); n != 0 {
		t.Errorf("the refused Group-only owner recorded %d override rows", n)
	}
	w.setOverride(t, true)
	fc, ftc := e.as(t, w.f, w.a)
	from := len(e.logs.String())
	if _, err := e.svc.IssueInvitation(fc, ftc, w.wscope(), string(tenancy.GroupMember), Recipient{UserID: &w.u.id}, 0); err != nil {
		t.Fatalf("the Organization admin issues under the override: %v", err)
	}
	if n := overrides(w.f); n != 1 {
		t.Errorf("access.override_used rows for the override issue: %d, want 1", n)
	}
	recs := e.memOpRecords(t, from, opInvitationIssue)
	if len(recs) != 1 || recs[0]["outcome"] != outcomeAllow || recs[0]["reason"] != string(reasonAllowedOverride) {
		t.Errorf("the override issue's access.decision records %v, want one allow with reason allowed_override", recs)
	}
}

func aut1OwnerEnablesDisables(t *testing.T) {
	w := newOvrWorld(t, "AUT1")
	c, tc := w.e.as(t, w.o, w.a)
	if v, err := w.e.svc.GetGroupAuthority(c, tc); err != nil || v.OverrideEnabled || !v.CanChange {
		t.Fatalf("owner reads the default: %+v %v", v, err)
	}
	w.setOverride(t, true)
	w.setOverride(t, true) // absolute set: a no-op records nothing
	w.setOverride(t, false)
	if w.overrideValue(t) {
		t.Error("the override stayed enabled")
	}
	on := w.events(t, "organization.policy_changed", " AND reason = 'group_management_override_enabled'")
	off := w.events(t, "organization.policy_changed", " AND reason = 'group_management_override_disabled'")
	if on != 1 || off != 1 {
		t.Errorf("policy_changed reasons: %d enabled, %d disabled, want 1 and 1", on, off)
	}
	if n := w.events(t, "organization.policy_changed", " AND actor_user_id = $3::text::uuid AND resource_id = organization_id", w.o.id.String()); n != 2 {
		t.Errorf("attributed policy_changed rows: %d, want 2", n)
	}
	fc, ftc := w.e.as(t, w.f, w.a)
	if v, err := w.e.svc.GetGroupAuthority(fc, ftc); err != nil || v.CanChange {
		t.Errorf("admin reads the setting: %+v %v (can_change must be false)", v, err)
	}
}

func aut2NonOwnersRefused(t *testing.T) {
	w := newOvrWorld(t, "AUT2")
	// f also owns its own Group: still no override authority.
	w.e.group(t, w.a, w.f, "AUT2 admin's Group", fmt.Sprintf("ovr-%d", itSeq.Add(1)))
	go1 := w.e.newUser(t)
	w.e.grantOrg(t, w.a, go1, tenancy.OrgMember)
	w.e.group(t, w.a, go1, "AUT2 member's Group", fmt.Sprintf("ovr-%d", itSeq.Add(1)))
	w.e.bind(t, go1, w.a)
	for _, x := range []*itUser{w.f, go1, w.m} {
		c, tc := w.e.as(t, x, w.a)
		_, err := w.e.svc.SetGroupManagementOverride(c, tc, true)
		memWantCode(t, "non-owner enables", err, CodeForbidden, "")
	}
	if w.overrideValue(t) {
		t.Error("a refused write changed the override")
	}
	if n := w.events(t, "access.denied", " AND operation = 'organization.set_group_override'"); n != 3 {
		t.Errorf("recorded override denials: %d, want 3", n)
	}
}

func aut3DirectSQLGuard(t *testing.T) {
	w := newOvrWorld(t, "AUT3")
	rt := w.e.rlsRuntime(t)
	defer rt.Close(context.Background())
	f, a := w.f.id.String(), w.a.String()
	rlsTx(t, rt, &f, &a, ptr(""), nil, func(tx pgx.Tx) {
		st, cn, _ := rlsStmtC(t, tx, `UPDATE app.organizations SET group_management_override = true WHERE id = $1::text::uuid`, a)
		if st != "42501" || cn != "group_override_owner" {
			t.Errorf("admin direct UPDATE: SQLSTATE %q constraint %q, want 42501 group_override_owner", st, cn)
		}
	})
	o := w.o.id.String()
	rlsTx(t, rt, &o, &a, ptr(""), nil, func(tx pgx.Tx) {
		st, _, n := rlsStmtC(t, tx, `UPDATE app.organizations SET group_management_override = true WHERE id = $1::text::uuid`, a)
		if st != "" || n != 1 {
			t.Errorf("owner direct UPDATE: SQLSTATE %q rows %d, want success", st, n)
		}
	})
	if w.overrideValue(t) {
		t.Error("the rolled-back runtime transactions changed the override")
	}
}

// aut6DisabledOwnerRawDenied (AUT-6, amendment01 A2): a second owner f (promoted by o through the facade) is disabled
// by the emergency DisableUser, which keeps its bindings; f's raw runtime UPDATE of the override is refused by the
// enabled-owner check of the guard (users FOR SHARE, status active) with 42501 group_override_owner, and the value is
// unchanged. The active owner's raw positive is AUT-3.
func aut6DisabledOwnerRawDenied(t *testing.T) {
	w := newOvrWorld(t, "AUT6")
	ctx := context.Background()
	c, tc := w.e.as(t, w.o, w.a)
	if _, err := w.e.svc.PromoteToOwner(c, tc, memOrgScope, w.f.id); err != nil {
		t.Fatalf("promote f to a second owner: %v", err)
	}
	if err := w.e.id.DisableUser(ctx, w.f.id.String()); err != nil {
		t.Fatalf("disable f: %v", err)
	}
	if r := w.e.memRole(t, w.a.String(), w.f.id); r != string(tenancy.OrgOwner) {
		t.Fatalf("the disabled owner's binding: %s, want it retained as %s", r, tenancy.OrgOwner)
	}
	rt := w.e.rlsRuntime(t)
	defer rt.Close(ctx)
	f, a := w.f.id.String(), w.a.String()
	rlsTx(t, rt, &f, &a, ptr(""), nil, func(tx pgx.Tx) {
		st, cn, n := rlsStmtC(t, tx, `UPDATE app.organizations SET group_management_override = true WHERE id = $1::text::uuid`, a)
		if st != "42501" || cn != "group_override_owner" || n != 0 {
			t.Errorf("disabled owner direct UPDATE: SQLSTATE %q constraint %q rows %d, want 42501 group_override_owner", st, cn, n)
		}
	})
	if w.overrideValue(t) {
		t.Error("the refused raw UPDATE changed the override")
	}
}

func aut4GenericPolicyPatch(t *testing.T) {
	w := newOvrWorld(t, "AUT4")
	c, tc := w.e.as(t, w.o, w.a)
	p, err := w.e.svc.SetOrganizationPolicy(c, tc, tenancy.OrganizationPolicy{GroupAdminsEditBusinessProfiles: false, GroupManagementOverride: true})
	if err != nil || p.GroupManagementOverride || w.overrideValue(t) {
		t.Errorf("generic policy patch: %+v %v, override %t (must stay false)", p, err, w.overrideValue(t))
	}
}

func aut5DefaultFalse(t *testing.T) {
	w := newOvrWorld(t, "AUT5")
	if w.overrideValue(t) {
		t.Error("a fresh Organization has the override enabled")
	}
	c, tc := w.e.as(t, w.f, w.a)
	_, err := w.e.svc.ListMembers(c, tc, w.scope(), "", 0, "")
	memWantCode(t, "admin lists Group members by default", err, CodeForbidden, "")
	if _, err := w.e.svc.GetGroupOnboarding(c, tc, w.g.ID); err != nil {
		t.Errorf("admin reads Group metadata by default: %v", err)
	}
}

func memOvr1EnabledAdministers(t *testing.T) {
	w := newOvrWorld(t, "MEMOVR1")
	w.setOverride(t, true)
	c, tc := w.e.as(t, w.f, w.a)
	if _, err := w.e.svc.ListMembers(c, tc, w.scope(), "", 0, ""); err != nil {
		t.Fatalf("enabled admin lists members: %v", err)
	}
	if _, err := w.e.svc.RenameGroup(c, tc, w.g.ID, "MEMOVR1 renamed"); err != nil {
		t.Errorf("enabled admin renames: %v", err)
	}
	if _, err := w.e.svc.ChangeMemberRole(c, tc, w.scope(), w.m.id, string(tenancy.GroupAdmin)); err != nil {
		t.Errorf("enabled admin promotes a member to admin: %v", err)
	}
	if _, err := w.e.svc.IssueInvitation(c, tc, w.scope(), string(tenancy.GroupMember), Recipient{UserID: &w.u.id}, 0); err != nil {
		t.Errorf("enabled admin invites: %v", err)
	}
	if n := w.events(t, "access.override_used", " AND actor_user_id = $3::text::uuid AND resource_type = 'group' AND group_id = $4::text::uuid",
		w.f.id.String(), w.g.ID.String()); n != 3 {
		t.Errorf("access.override_used rows: %d, want 3 (rename, role change, invitation)", n)
	}
	g, err := w.e.svc.GetGroupOnboarding(c, tc, w.g.ID)
	if err != nil || g.SelfRole != "" || !g.CanManage || g.ManagementSource != managementOrganizationOverride {
		t.Errorf("hints under the override: %+v %v", g, err)
	}
	_, err = w.e.svc.SelfMembership(c, tc, w.scope())
	memWantCode(t, "override is not a self membership", err, CodeNotFound, "")
	// The Group owner's own administration records no override row.
	oc, otc := w.e.as(t, w.o, w.a)
	if _, err := w.e.svc.RenameGroup(oc, otc, w.g.ID, "MEMOVR1 by owner"); err != nil {
		t.Errorf("Group owner renames: %v", err)
	}
	if n := w.events(t, "access.override_used", " AND actor_user_id = $3::text::uuid", w.o.id.String()); n != 0 {
		t.Errorf("Group owner recorded %d override rows", n)
	}
}

func memOvr2Exclusions(t *testing.T) {
	w := newOvrWorld(t, "MEMOVR2")
	w.setOverride(t, true)
	c, tc := w.e.as(t, w.f, w.a)
	_, err := w.e.svc.IssueInvitation(c, tc, w.scope(), string(tenancy.GroupMember), Recipient{UserID: &w.f.id}, 0)
	memWantCode(t, "self-invitation", err, CodeInvalidInput, fieldSelfTarget)
	_, err = w.e.svc.IssueInvitation(c, tc, w.scope(), string(tenancy.GroupOwner), Recipient{UserID: &w.u.id}, 0)
	memWantCode(t, "owner-role invitation", err, CodeInvalidInput, string(tenancy.CodeInvalidRole))
	_, err = w.e.svc.PromoteToOwner(c, tc, w.scope(), w.m.id)
	if err == nil {
		t.Error("the override promoted to Group owner")
	}
	err = w.e.svc.LeaveScope(c, tc, w.scope())
	memWantCode(t, "leave without a binding", err, CodeForbidden, "")
	err = w.e.svc.RemoveMember(c, tc, w.scope(), w.o.id)
	memWantCode(t, "remove the Group owner", err, CodeForbidden, fieldOwnerSubject)
}

func memOvr3DisableDenies(t *testing.T) {
	w := newOvrWorld(t, "MEMOVR3")
	w.setOverride(t, true)
	c, tc := w.e.as(t, w.f, w.a)
	if _, err := w.e.svc.ListMembers(c, tc, w.scope(), "", 0, ""); err != nil {
		t.Fatalf("enabled: %v", err)
	}
	w.setOverride(t, false)
	_, err := w.e.svc.ListMembers(c, tc, w.scope(), "", 0, "")
	memWantCode(t, "after disable", err, CodeForbidden, "")
	// Genuine Group membership survives turning the override off.
	if r := w.e.memRole(t, w.g.ID.String(), w.m.id); r != string(tenancy.GroupMember) {
		t.Errorf("member role after disable: %s", r)
	}
}

func memOvr5SelfIntent(t *testing.T) {
	w := newOvrWorld(t, "MEMOVR5")
	// A legacy self-targeted intent (issuer = recipient = m) inserted by the superuser setup connection.
	token, digest, err := tenancy.NewInvitationToken()
	if err != nil {
		t.Fatal(err)
	}
	var id string
	if err := w.e.setup.QueryRow(context.Background(), `INSERT INTO app.invitations (id, organization_id, scope_type, scope_id, group_id, role,
  issuer_user_id, intended_user_id, token_digest, expires_at) VALUES (gen_random_uuid(), $1::text::uuid, 'group', $2::text::uuid,
  $2::text::uuid, 'group_admin', $3::text::uuid, $3::text::uuid, $4, now() + interval '1 day') RETURNING id::text`,
		w.a.String(), w.g.ID.String(), w.m.id.String(), digest).Scan(&id); err != nil {
		t.Fatalf("legacy intent: %v", err)
	}
	iid, _ := tenancy.ParseInvitationID(id)
	c, tc := w.e.as(t, w.m, w.a)
	_, err = w.e.svc.AcceptGroupInvitation(c, tc, iid, token)
	memWantCode(t, "self-issued claim", err, CodeNotFound, "")
	if n := w.e.memCount(t, `SELECT count(*) FROM app.invitations WHERE id = $1::text::uuid AND consumed_at IS NULL`, id); n != 1 {
		t.Error("the self-issued intent was consumed")
	}
	if r := w.e.memRole(t, w.g.ID.String(), w.m.id); r != string(tenancy.GroupMember) {
		t.Errorf("role after the refused claim: %s", r)
	}
}

func memOvr6NewMemberConsumes(t *testing.T) {
	w := newOvrWorld(t, "MEMOVR6")
	w.setOverride(t, true)
	c, tc := w.e.as(t, w.f, w.a)
	iss, err := w.e.svc.IssueInvitation(c, tc, w.scope(), string(tenancy.GroupMember), Recipient{UserID: &w.u.id}, 0)
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	uc, utc := w.e.as(t, w.u, w.a)
	out, err := w.e.svc.AcceptGroupInvitation(uc, utc, iss.Invitation.ID, iss.Token)
	if err != nil || out.Outcome != tenancy.ClaimJoined {
		t.Fatalf("accept: %+v %v", out, err)
	}
	// The claim grants exactly one binding, in the Group (the fixture's Organization grant of u is not the claim's).
	if n := w.events(t, "membership.granted", " AND subject_user_id = $3::text::uuid AND group_id = $4::text::uuid", w.u.id.String(),
		w.g.ID.String()); n != 1 {
		t.Errorf("membership.granted in the Group: %d, want 1", n)
	}
}

func memOvr7OwnerAndLeave(t *testing.T) {
	w := newOvrWorld(t, "MEMOVR7")
	w.setOverride(t, true)
	mc, mtc := w.e.as(t, w.m, w.a)
	if err := w.e.svc.LeaveScope(mc, mtc, w.scope()); err != nil {
		t.Errorf("member leaves: %v", err)
	}
}

func memOvr8IndependentUpgrade(t *testing.T) {
	w := newOvrWorld(t, "MEMOVR8")
	w.setOverride(t, true)
	c, tc := w.e.as(t, w.f, w.a)
	iss, err := w.e.svc.IssueInvitation(c, tc, w.scope(), string(tenancy.GroupAdmin), Recipient{UserID: &w.m.id}, 0)
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	var before string
	if err := w.e.setup.QueryRow(context.Background(), `SELECT id::text FROM app.role_bindings WHERE scope_type = 'group'
  AND scope_id = $1::text::uuid AND subject_user_id = $2::text::uuid`, w.g.ID.String(), w.m.id.String()).Scan(&before); err != nil {
		t.Fatal(err)
	}
	counts := func() [3]int {
		return [3]int{w.events(t, "invitation.consumed", ""), w.events(t, "membership.role_changed", ""), w.events(t, "membership.granted", "")}
	}
	base := counts() // correction02 C02-2 deltas: consumed +1, role_changed +1, granted +0 (the fixture's grants precede)
	mc, mtc := w.e.as(t, w.m, w.a)
	out, err := w.e.svc.AcceptGroupInvitation(mc, mtc, iss.Invitation.ID, iss.Token)
	if err != nil || out.Outcome != tenancy.ClaimUpgraded || out.Binding == nil || out.Binding.ID.String() != before ||
		out.Binding.Role != string(tenancy.GroupAdmin) {
		t.Fatalf("upgrade: %+v %v", out, err)
	}
	if got := counts(); got != [3]int{base[0] + 1, base[1] + 1, base[2]} {
		t.Errorf("consumed/role_changed/granted: %v from %v, want +1 +1 +0", got, base)
	}
	if n := w.events(t, "access.override_used", " AND operation = 'invitation.issue'"); n != 1 {
		t.Errorf("override_used for the issuance: %d", n)
	}
	out, err = w.e.svc.AcceptGroupInvitation(mc, mtc, iss.Invitation.ID, iss.Token)
	if err != nil || out.Outcome != tenancy.ClaimAlreadyMember {
		t.Errorf("replay: %+v %v", out, err)
	}
}

func oOvr2StaleOverrideIssuer(t *testing.T) {
	w := newOvrWorld(t, "OOVR2")
	w.setOverride(t, true)
	c, tc := w.e.as(t, w.f, w.a)
	iss, err := w.e.svc.IssueInvitation(c, tc, w.scope(), string(tenancy.GroupMember), Recipient{UserID: &w.u.id}, 0)
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	w.setOverride(t, false)
	uc, utc := w.e.as(t, w.u, w.a)
	_, err = w.e.svc.AcceptGroupInvitation(uc, utc, iss.Invitation.ID, iss.Token)
	memWantCode(t, "claim after the override was disabled", err, CodeConflict, string(tenancy.CodeIssuerAuthorityLost))
	if n := w.e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE scope_type = 'group' AND scope_id = $1::text::uuid
  AND subject_user_id = $2::text::uuid`, w.g.ID.String(), w.u.id.String()); n != 0 {
		t.Error("a stale override invitation granted a binding")
	}
}

func oOvr4IssuerDisabled(t *testing.T) {
	w := newOvrWorld(t, "OOVR4")
	w.setOverride(t, true)
	c, tc := w.e.as(t, w.f, w.a)
	iss, err := w.e.svc.IssueInvitation(c, tc, w.scope(), string(tenancy.GroupMember), Recipient{UserID: &w.u.id}, 0)
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	if _, err := w.e.setup.Exec(context.Background(), `UPDATE app.users SET status = 'disabled', disabled_at = now() WHERE id = $1::text::uuid`,
		w.f.id.String()); err != nil {
		t.Fatalf("disable issuer: %v", err)
	}
	uc, utc := w.e.as(t, w.u, w.a)
	_, err = w.e.svc.AcceptGroupInvitation(uc, utc, iss.Invitation.ID, iss.Token)
	memWantCode(t, "claim after the issuer was disabled", err, CodeConflict, string(tenancy.CodeIssuerAuthorityLost))
}
