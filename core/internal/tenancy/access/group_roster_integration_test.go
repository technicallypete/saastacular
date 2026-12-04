//go:build integration

package access

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"core/internal/tenancy"
)

// TestGroupRoster is the OS009-T1 read-only Group roster (Beginify G120 E4): ListGroupRoster, recorded under the
// operation membership.roster that 00027 adds to the closed set, no capability, the SelfMembership gate. Only a current
// member of the exact Group reads its current members, each row exactly {user_id, display_name, role, self}; every other
// caller is not_found (or context_denied, with one access.denied row, when its Organization binding is gone), and the
// 00027 policy-reader definer app.rls_group_roster returns zero rows, without an error, for the same callers and for a
// raw empty, IDENTITY, foreign-Organization or mismatched selected-Group context. The environment is setupIT's migrated
// tip. Recorded deviation S10: a refused (not_found) roster read here also writes a membership.roster access.denied row
// (markDenied), so the audit-row assertion below is a lower bound.
// Representative scale: Organization A with owner o (creator and so owner of Groups g and g3), admin f, members m and
// k (members of g, so g has three members), n (owner of its own Group g2), u (no Group), z (member of g3, the departing
// caller) and y (also a member of Organization C and its Group gc only); Organization B with owner ob, admin fb and
// Group gb, for the override-only case; Organization C with owner oc and Group gc (two members).
// Thirteen subtests.
func TestGroupRoster(t *testing.T) {
	e := setupIT(t)
	ctx := context.Background()
	o, f, m, k, n, u, z, y := e.newUser(t), e.newUser(t), e.newUser(t), e.newUser(t), e.newUser(t), e.newUser(t), e.newUser(t), e.newUser(t)
	a := e.org(t, fmt.Sprintf("Roster A %d", itSeq.Add(1)))
	e.grantOrg(t, a, o, tenancy.OrgOwner)
	e.grantOrg(t, a, f, tenancy.OrgAdmin)
	for _, x := range []*itUser{m, k, n, u, z, y} {
		e.grantOrg(t, a, x, tenancy.OrgMember)
	}
	g := e.group(t, a, o, "Roster Group", fmt.Sprintf("roster-%d", itSeq.Add(1)))
	e.grantGroup(t, a, g.ID, m, tenancy.GroupMember)
	e.grantGroup(t, a, g.ID, k, tenancy.GroupMember)
	g2 := e.group(t, a, n, "Roster Other", fmt.Sprintf("roster-%d", itSeq.Add(1)))
	g3 := e.group(t, a, o, "Roster Leaving", fmt.Sprintf("roster-%d", itSeq.Add(1)))
	e.grantGroup(t, a, g3.ID, z, tenancy.GroupMember)
	for _, x := range []*itUser{o, f, m, k, n, u, z} {
		e.bind(t, x, a)
	}
	// Organization C (the foreign Organization): y holds a Group role there only.
	oc := e.newUser(t)
	c := e.org(t, fmt.Sprintf("Roster C %d", itSeq.Add(1)))
	e.grantOrg(t, c, oc, tenancy.OrgOwner)
	e.grantOrg(t, c, y, tenancy.OrgMember)
	gc := e.group(t, c, oc, "Roster Foreign", fmt.Sprintf("roster-%d", itSeq.Add(1)))
	e.grantGroup(t, c, gc.ID, y, tenancy.GroupMember)
	// A pending Group address invitation of g: its address must never reach the roster, a record or an audit row.
	addr := memAddr("roster")
	e.adrMustIssue(t, o, a, g.ID, string(tenancy.GroupMember), addr)
	logStart := len(e.logs.String())

	members := map[tenancy.UserID]string{o.id: string(tenancy.GroupOwner), m.id: string(tenancy.GroupMember), k.id: string(tenancy.GroupMember)}

	t.Run("a member reads the roster", func(t *testing.T) {
		mctx, mtc := e.as(t, m, a)
		p, err := e.svc.ListGroupRoster(mctx, mtc, g.ID, "", 0)
		if err != nil {
			t.Fatalf("member reads the roster: %v", err)
		}
		if len(p.Members) != 3 || p.Next != nil {
			t.Fatalf("roster %+v, want the three members on one page", p)
		}
		for _, r := range p.Members {
			if want, ok := members[r.UserID]; !ok || r.Role != want || r.Self != (r.UserID == m.id) || r.DisplayName == nil {
				t.Errorf("roster row %+v", r)
			}
		}
		if got := e.rosterRaw(t, m, a, g.ID); got != 3 {
			t.Errorf("the definer returned %d rows to a member, want 3", got)
		}
	})

	t.Run("a member of another Group is refused", func(t *testing.T) {
		nctx, ntc := e.as(t, n, a)
		_, err := e.svc.ListGroupRoster(nctx, ntc, g.ID, "", 0)
		memWantCode(t, "another Group's owner", err, CodeNotFound, "")
		if got := e.rosterRaw(t, n, a, g.ID); got != 0 {
			t.Errorf("the definer returned %d rows to another Group's owner", got)
		}
		if p, err := e.svc.ListGroupRoster(nctx, ntc, g2.ID, "", 0); err != nil || len(p.Members) != 1 || !p.Members[0].Self {
			t.Errorf("n reads its own Group: %+v %v", p, err)
		}
	})

	t.Run("a non-member is refused", func(t *testing.T) {
		for _, x := range []struct {
			what string
			u    *itUser
		}{{"an Organization member", u}, {"an Organization admin", f}} {
			xctx, xtc := e.as(t, x.u, a)
			_, err := e.svc.ListGroupRoster(xctx, xtc, g.ID, "", 0)
			memWantCode(t, x.what, err, CodeNotFound, "")
			if got := e.rosterRaw(t, x.u, a, g.ID); got != 0 {
				t.Errorf("the definer returned %d rows to %s", got, x.what)
			}
		}
	})

	t.Run("override-only access is refused", func(t *testing.T) {
		ob, fb := e.newUser(t), e.newUser(t)
		b := e.org(t, fmt.Sprintf("Roster B %d", itSeq.Add(1)))
		e.grantOrg(t, b, ob, tenancy.OrgOwner)
		e.grantOrg(t, b, fb, tenancy.OrgAdmin)
		gb := e.group(t, b, ob, "Roster Override", fmt.Sprintf("roster-%d", itSeq.Add(1)))
		e.bind(t, ob, b)
		e.bind(t, fb, b)
		octx, otc := e.as(t, ob, b)
		if v, err := e.svc.SetGroupManagementOverride(octx, otc, true); err != nil || !v.OverrideEnabled {
			t.Fatalf("enable the override: %+v %v", v, err)
		}
		fctx, ftc := e.as(t, fb, b)
		gid := gb.ID
		// The override is effective for administration (the non-vacuous control) ...
		if _, err := e.svc.ListMembers(fctx, ftc, Scope{Kind: tenancy.ScopeGroup, Group: &gid}, "", 0, ""); err != nil {
			t.Fatalf("the override admin lists members: %v", err)
		}
		// ... and never makes a roster reader.
		_, err := e.svc.ListGroupRoster(fctx, ftc, gb.ID, "", 0)
		memWantCode(t, "override-only admin", err, CodeNotFound, "")
		if got := e.rosterRaw(t, fb, b, gb.ID); got != 0 {
			t.Errorf("the definer returned %d rows to the override-only admin", got)
		}
	})

	t.Run("a caller whose Organization membership is no longer current is refused", func(t *testing.T) {
		deniedRows := func() int {
			return e.memCount(t, `SELECT count(*) FROM audit.events WHERE action = 'access.denied' AND operation = 'membership.roster'
  AND reason = 'organization_not_permitted' AND organization_id IS NULL AND actor_user_id = $1::text::uuid`, z.id.String())
		}
		zctx, ztc := e.as(t, z, a)
		if p, err := e.svc.ListGroupRoster(zctx, ztc, g3.ID, "", 0); err != nil || len(p.Members) != 2 {
			t.Fatalf("z reads g3 before leaving: %+v %v", p, err)
		}
		if n := deniedRows(); n != 0 {
			t.Fatalf("%d access.denied membership.roster rows of z before the refusal, want 0", n)
		}
		// The Organization binding removed after Resolve; the Group binding remains.
		if _, err := e.setup.Exec(ctx, `DELETE FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'organization'`, z.id.String()); err != nil {
			t.Fatal(err)
		}
		_, err := e.svc.ListGroupRoster(zctx, ztc, g3.ID, "", 0)
		memWantCode(t, "no current Organization binding", err, CodeContextDenied, "")
		if r := e.lastReason(t); r != string(reasonOrganizationNotPermitted) {
			t.Errorf("reason %q, want organization_not_permitted", r)
		}
		// The existing context-denial path records the refusal under membership.roster (IDENTITY shape, attributed to z).
		if n := deniedRows(); n != 1 {
			t.Errorf("%d access.denied membership.roster rows of z, want 1", n)
		}
		if got := e.rosterRaw(t, z, a, g3.ID); got != 0 {
			t.Errorf("the definer returned %d rows without a current Organization role", got)
		}
	})

	t.Run("the raw definer refuses an empty context", func(t *testing.T) {
		if got := e.rosterRawCtx(t, nil, nil, nil, g.ID); got != 0 {
			t.Errorf("the definer returned %d rows to an uninitialized context", got)
		}
		if got := e.rosterRawCtx(t, ptr(""), ptr(""), ptr(""), g.ID); got != 0 {
			t.Errorf("the definer returned %d rows to an empty context", got)
		}
	})

	t.Run("the raw definer refuses an IDENTITY context", func(t *testing.T) {
		if got := e.rosterRawCtx(t, ptr(m.id.String()), nil, nil, g.ID); got != 0 {
			t.Errorf("the definer returned %d rows to a member's IDENTITY context (organization unset)", got)
		}
		if got := e.rosterRawCtx(t, ptr(m.id.String()), ptr(""), ptr(""), g.ID); got != 0 {
			t.Errorf("the definer returned %d rows to a member's IDENTITY context (organization empty)", got)
		}
	})

	t.Run("the raw definer refuses a Group of a foreign Organization", func(t *testing.T) {
		// The non-vacuous control: y reads gc in its own Organization C context (oc and y).
		if got := e.rosterRawCtx(t, ptr(y.id.String()), ptr(c.String()), ptr(""), gc.ID); got != 2 {
			t.Fatalf("the definer returned %d rows to y in Organization C, want 2", got)
		}
		// A valid Organization A context of the same user, reading C's Group: m holds a role in neither, y in C only.
		for _, x := range []struct {
			what string
			u    *itUser
		}{{"a member of A only", m}, {"a member of C's Group in an A context", y}} {
			if got := e.rosterRawCtx(t, ptr(x.u.id.String()), ptr(a.String()), ptr(""), gc.ID); got != 0 {
				t.Errorf("the definer returned %d rows to %s", got, x.what)
			}
		}
		mctx, mtc := e.as(t, m, a)
		_, err := e.svc.ListGroupRoster(mctx, mtc, gc.ID, "", 0)
		memWantCode(t, "a foreign Organization's Group", err, CodeNotFound, "")
	})

	t.Run("the raw definer refuses a mismatched selected Group", func(t *testing.T) {
		// o owns both g and g3: with g selected it reads g; with g3 selected the same read is empty.
		if got := e.rosterRawCtx(t, ptr(o.id.String()), ptr(a.String()), ptr(g.ID.String()), g.ID); got != 3 {
			t.Fatalf("the definer returned %d rows to o with g selected, want 3", got)
		}
		if got := e.rosterRawCtx(t, ptr(o.id.String()), ptr(a.String()), ptr(g3.ID.String()), g.ID); got != 0 {
			t.Errorf("the definer returned %d rows to o with another Group selected", got)
		}
	})

	t.Run("three members read with limit 2 come back in two pages", func(t *testing.T) {
		kctx, ktc := e.as(t, k, a)
		p1, err := e.svc.ListGroupRoster(kctx, ktc, g.ID, "", 2)
		if err != nil || len(p1.Members) != 2 || p1.Next == nil || *p1.Next != p1.Members[1].UserID {
			t.Fatalf("page 1: %+v %v", p1, err)
		}
		p2, err := e.svc.ListGroupRoster(kctx, ktc, g.ID, p1.Next.String(), 2)
		if err != nil || len(p2.Members) != 1 || p2.Next != nil {
			t.Fatalf("page 2: %+v %v", p2, err)
		}
		seen := map[tenancy.UserID]bool{}
		for _, r := range append(append([]RosterMember{}, p1.Members...), p2.Members...) {
			if seen[r.UserID] {
				t.Errorf("%s twice", r.UserID)
			}
			seen[r.UserID] = true
			if _, ok := members[r.UserID]; !ok {
				t.Errorf("%s is not a member", r.UserID)
			}
		}
		if len(seen) != 3 {
			t.Errorf("%d distinct members across the pages, want 3", len(seen))
		}
	})

	t.Run("an invalid limit is refused", func(t *testing.T) {
		mctx, mtc := e.as(t, m, a)
		for _, lim := range []int{-1, tenancy.MaxMembersPage + 1} {
			_, err := e.svc.ListGroupRoster(mctx, mtc, g.ID, "", lim)
			memWantCode(t, fmt.Sprintf("limit %d", lim), err, CodeInvalidInput, "")
		}
		_, err := e.svc.ListGroupRoster(mctx, mtc, g.ID, "not-a-cursor", 2)
		memWantCode(t, "a malformed cursor", err, CodeInvalidInput, "")
	})

	t.Run("no fixture address appears in the output", func(t *testing.T) {
		octx, otc := e.as(t, o, a)
		p, err := e.svc.ListGroupRoster(octx, otc, g.ID, "", 0)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(p)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(raw), addr) {
			t.Errorf("the roster carries an address: %s", raw)
		}
	})

	t.Run("the record operation is membership.roster", func(t *testing.T) {
		mctx, mtc := e.as(t, m, a)
		from := len(e.logs.String())
		if _, err := e.svc.ListGroupRoster(mctx, mtc, g.ID, "", 0); err != nil {
			t.Fatal(err)
		}
		var recs []map[string]any
		for _, r := range e.recordsSince(t, from) {
			if r["event"] == "access.decision" {
				recs = append(recs, r)
			}
		}
		if len(recs) != 1 || recs[0]["operation"] != opMembershipRoster || recs[0]["outcome"] != outcomeAllow {
			t.Errorf("access.decision records %v, want one membership.roster allow", recs)
		}
		if len(recs) == 1 {
			if _, ok := recs[0]["capability"]; ok {
				t.Errorf("the roster record carries a capability: %v", recs[0])
			}
		}
		// No record since the fixture world was built, and no membership.roster audit row, carries the fixture address.
		if strings.Contains(e.logs.String()[logStart:], addr) {
			t.Error("a log record carries the fixture address")
		}
		rows := e.memCount(t, `SELECT count(*) FROM audit.events WHERE operation = 'membership.roster'`)
		leaks := e.memCount(t, `SELECT count(*) FROM audit.events ev WHERE ev.operation = 'membership.roster'
  AND strpos(lower(ev::text), lower($1)) > 0`, addr)
		if rows < 1 || leaks != 0 {
			t.Errorf("%d membership.roster audit rows (want at least the departing caller's), %d carrying the address", rows, leaks)
		}
	})
}

// rosterRaw counts the rows the 00027 definer app.rls_group_roster returns to u in org's context (no selected Group),
// called directly through the runtime login.
func (e *itEnv) rosterRaw(t *testing.T, u *itUser, org tenancy.OrganizationID, g tenancy.GroupID) int {
	t.Helper()
	return e.rosterRawCtx(t, ptr(u.id.String()), ptr(org.String()), ptr(""), g)
}

// rosterRawCtx counts the rows app.rls_group_roster returns for Group g under the raw context settings (rlsSet: a nil
// pointer leaves that setting uninitialized), through the runtime login; any error fails the test (no error leak).
func (e *itEnv) rosterRawCtx(t *testing.T, user, org, group *string, g tenancy.GroupID) int {
	t.Helper()
	c := e.rlsRuntime(t)
	ctx := context.Background()
	tx, err := c.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := rlsSet(ctx, tx, user, org, group, nil); err != nil {
		t.Fatal(err)
	}
	var got int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM app.rls_group_roster($1::text::uuid, NULL, 100)`, g.String()).Scan(&got); err != nil {
		t.Fatalf("the roster definer: %v", err)
	}
	return got
}
