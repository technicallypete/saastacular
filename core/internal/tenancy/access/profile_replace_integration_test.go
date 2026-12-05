//go:build integration

// OS005 (Plan r5 §8, N3; ported from Beginify G119 Plan r2 §1.2, §6): the Business Profile replacement cases of
// TestOnboarding (B-ONBOARDING-IT), registered in onboarding_integration_test.go. Each case builds its Workspaces
// (Groups) and profiles in one dedicated Organization so the existing ONB-* state hashes of the onboarding world are
// untouched.
//
//	RPL-1  a Workspace manager with a qualifying path switches; the other Workspace and both profile records intact.
//	RPL-2  override replacement: exact audit rows of the existing-profile and create-new requests (admin and owner),
//	       none for the qualifying-path manager, access.denied only with the override off. The raw-runtime half of
//	       RPL-2 (the three allowed override rows and the refused shapes) is RPL-8 item 8.
//	RPL-3  the current profile: success, zero writes, audit unchanged.
//	RPL-4  a stale expected profile, then two competing switches at the target lock: one wins, the other
//	       association_changed.
//	RPL-5  create-new: profile and association together; a fault at the replace statement leaves no orphan profile.
//	RPL-6  refusals: member-only, visible but ineligible candidate, unreadable and out-of-Organization candidates, a
//	       foreign Workspace, a selected-Group mismatch, an incomplete Workspace (association_missing).
//	RPL-7  access that came only from the former association is lost (read and update).
//	RPL-8  direct runtime SQL, no facade: the early proof of 00029 (items 1-8 with the before-state, stale predicate,
//	       target-lock and qualifying-path-lock observations), kept as a regression.
//	RPL-9  exact linked/unlinked counts: real, no-op, stale, refused, commit rollback, and both audit-fault rollbacks.
//	RPL-10 initial completion still answers association_exists after a replacement; one row with its id and created_at;
//	       a second row and a cross-Organization profile refused at the raw runtime boundary.
package access

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"core/internal/tenancy"
)

// rplWorld is the replacement fixture: Organization R with an owner and an admin (no Workspace role), a creator that
// owns every Workspace it creates (never a subject), a manager, a target-only manager, a Workspace member and a member
// without a Workspace; and a foreign Organization X with its owner and one profile.
type rplWorld struct {
	org, other                                       tenancy.OrganizationID
	owner, admin, creator, mgr, solo, viewer, member *itUser
	foreign                                          *itUser
	pX                                               tenancy.BusinessProfile
}

func (e *itEnv) rplWorld(t *testing.T) rplWorld {
	t.Helper()
	w := rplWorld{owner: e.newUser(t), admin: e.newUser(t), creator: e.newUser(t), mgr: e.newUser(t), solo: e.newUser(t),
		viewer: e.newUser(t), member: e.newUser(t), foreign: e.newUser(t)}
	w.org = e.org(t, fmt.Sprintf("Replace %d", itSeq.Add(1)))
	w.other = e.org(t, fmt.Sprintf("Replace Other %d", itSeq.Add(1)))
	e.grantOrg(t, w.org, w.owner, tenancy.OrgOwner)
	e.grantOrg(t, w.org, w.admin, tenancy.OrgAdmin)
	for _, u := range []*itUser{w.creator, w.mgr, w.solo, w.viewer, w.member} {
		e.grantOrg(t, w.org, u, tenancy.OrgMember)
	}
	e.grantOrg(t, w.other, w.foreign, tenancy.OrgOwner)
	w.pX = e.profile(t, w.other, "Replace Foreign")
	for _, u := range []*itUser{w.owner, w.admin, w.mgr, w.solo, w.viewer, w.member} {
		e.bind(t, u, w.org)
	}
	e.bind(t, w.foreign, w.other)
	return w
}

// rplWorkspace creates a Workspace of w.org (owned by the creator), attached to p, and grants each listed subject its
// role on it.
func (e *itEnv) rplWorkspace(t *testing.T, w rplWorld, name string, p tenancy.BusinessProfileID, grants map[*itUser]tenancy.GroupRole) tenancy.Group {
	t.Helper()
	g := e.group(t, w.org, w.creator, name, fmt.Sprintf("rpl-%d", itSeq.Add(1)))
	e.link(t, w.org, g.ID, p)
	for u, r := range grants {
		e.grantGroup(t, w.org, g.ID, u, r)
	}
	return g
}

// The raw replace statement, in the facade's form (tenancy store.go sqlReplaceAssociation: the expected profile in the
// predicate, one row or a stale result), with its parameters ordered organization, group, next, expected.
const rplUpdate = `UPDATE app.group_business_profiles SET business_profile_id = $3::text::uuid
WHERE organization_id = $1::text::uuid AND group_id = $2::text::uuid AND business_profile_id = $4::text::uuid`

// rplCommit runs fn in a runtime transaction with the given context (group "" = Organization-only) and commits it.
func rplCommit(t *testing.T, c *pgx.Conn, user, org, group string, fn func(tx pgx.Tx) error) error {
	t.Helper()
	ctx := context.Background()
	tx, err := c.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := rlsSet(ctx, tx, &user, &org, &group, nil); err != nil {
		t.Fatal(err)
	}
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// rplAssoc is the association of g as profile id (owner read), "" when absent.
func (e *itEnv) rplAssoc(t *testing.T, g tenancy.GroupID) string {
	t.Helper()
	var s string
	err := e.setup.QueryRow(context.Background(), `SELECT coalesce((SELECT business_profile_id::text FROM app.group_business_profiles
WHERE group_id = $1::text::uuid), '')`, g.String()).Scan(&s)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// rplLinkRows lists the linked/unlinked rows of Group g, oldest first, as action:resource:operation:actor:request.
func (e *itEnv) rplLinkRows(t *testing.T, g tenancy.GroupID) []string {
	t.Helper()
	rows, err := e.setup.Query(context.Background(), `SELECT action || ':' || resource_id::text || ':' || coalesce(operation, '-') || ':' ||
  coalesce(actor_user_id::text, '-') || ':' || coalesce(request_id, '-') FROM audit.events
WHERE group_id = $1::text::uuid AND action IN ('business_profile.linked', 'business_profile.unlinked') ORDER BY occurred_at, id`, g.String())
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatal(err)
		}
		out = append(out, s)
	}
	return out
}

// rplWaitLock waits (bounded) until backend pid waits on a heavyweight lock.
func (e *itEnv) rplWaitLock(t *testing.T, pid uint32) bool {
	t.Helper()
	for i := 0; i < 250; i++ {
		var waiting bool
		if err := e.setup.QueryRow(context.Background(), `SELECT coalesce((SELECT wait_event_type = 'Lock' FROM pg_stat_activity WHERE pid = $1), false)`,
			int32(pid)).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			return true
		}
		time.Sleep(20 * time.Millisecond)
	}
	return false
}

func (e *itEnv) rpl8(t *testing.T) {
	ctx := context.Background()
	w := e.rplWorld(t)
	rt := e.rlsRuntime(t)
	org := w.org.String()
	uid := func(u *itUser) *string { return ptr(u.id.String()) }
	orgOnly := ptr("")
	prof := func(name string) tenancy.BusinessProfile { return e.profile(t, w.org, name) }

	p1, p2, p3, p4, p5, p9 := prof("Replace P1"), prof("Replace P2"), prof("Replace P3"), prof("Replace P4 Unlinked"), prof("Replace P5"), prof("Replace P9")
	gT := e.rplWorkspace(t, w, "Replace Target", p1.ID, map[*itUser]tenancy.GroupRole{w.mgr: tenancy.GroupOwner, w.viewer: tenancy.GroupMember})
	gQ := e.rplWorkspace(t, w, "Replace Qualifying", p2.ID, map[*itUser]tenancy.GroupRole{w.mgr: tenancy.GroupOwner})
	gQ2 := e.rplWorkspace(t, w, "Replace Qualifying 2", p9.ID, map[*itUser]tenancy.GroupRole{w.mgr: tenancy.GroupAdmin})
	gZ := e.rplWorkspace(t, w, "Replace Unmanaged", p3.ID, nil)
	gS := e.rplWorkspace(t, w, "Replace Solo", p5.ID, map[*itUser]tenancy.GroupRole{w.solo: tenancy.GroupOwner})
	_ = gZ

	upd := func(tx pgx.Tx, g tenancy.GroupID, next, expected tenancy.BusinessProfileID) (string, int64) {
		return rlsStmt(t, tx, rplUpdate, org, g.String(), next.String(), expected.String())
	}
	obs := func(format string, args ...any) { t.Logf("RPL-8 observed: "+format, args...) }

	// Item 1: a Workspace owner with a second managed Workspace attached to P2 updates the target from P1 to P2.
	rlsTx(t, rt, uid(w.mgr), &org, orgOnly, nil, func(tx pgx.Tx) {
		st, n := upd(tx, gT.ID, p2.ID, p1.ID)
		obs("item1 manager P1->P2 (qualifying gQ): state=%q rows=%d", st, n)
		if st != "" || n != 1 {
			t.Errorf("item 1: manager with a qualifying path: SQLSTATE %q rows %d, want one row", st, n)
		}
		// A Group admin path (gQ2 -> P9) qualifies as well.
		st, n = upd(tx, gT.ID, p9.ID, p1.ID)
		obs("item1 manager P1->P9 (qualifying gQ2 group_admin): state=%q rows=%d", st, n)
		if st != "" || n != 1 {
			t.Errorf("item 1: Group-admin qualifying path: SQLSTATE %q rows %d, want one row", st, n)
		}
	})

	// Item 2 and the before-state: visible but ineligible candidates are refused by WITH CHECK; the target alone never
	// qualifies (the eligibility reader sees the pre-update association, so a subject whose only managed Workspace is
	// the target cannot qualify any candidate).
	rlsTx(t, rt, uid(w.mgr), &org, orgOnly, nil, func(tx pgx.Tx) {
		for _, c := range []struct {
			what string
			p    tenancy.BusinessProfileID
		}{{"P3 (attached to an unmanaged Workspace)", p3.ID}, {"P4 (unlinked)", p4.ID}, {"PX (another Organization)", w.pX.ID}} {
			st, n := upd(tx, gT.ID, c.p, p1.ID)
			obs("item2 manager P1->%s: state=%q rows=%d", c.what, st, n)
			if st != "42501" || n != 0 {
				t.Errorf("item 2: manager to %s: SQLSTATE %q rows %d, want 42501", c.what, st, n)
			}
		}
	})
	rlsTx(t, rt, uid(w.solo), &org, orgOnly, nil, func(tx pgx.Tx) {
		var before bool
		if err := tx.QueryRow(ctx, `SELECT app.rls_profile_eligible($1::text::uuid)`, p4.ID.String()).Scan(&before); err != nil {
			t.Fatal(err)
		}
		for _, c := range []struct {
			what string
			p    tenancy.BusinessProfileID
		}{{"P4 (unlinked)", p4.ID}, {"P3 (attached elsewhere)", p3.ID}} {
			st, n := upd(tx, gS.ID, c.p, p5.ID)
			obs("before-state: target-only manager P5->%s: state=%q rows=%d (eligible(P4) before=%t)", c.what, st, n, before)
			if st != "42501" || n != 0 {
				t.Errorf("before-state: the target alone qualified %s: SQLSTATE %q rows %d, want 42501", c.what, st, n)
			}
		}
		var vol, secdef string
		if err := tx.QueryRow(ctx, `SELECT provolatile::text, prosecdef::text FROM pg_proc WHERE oid = 'app.rls_profile_eligible(uuid)'::regprocedure`).Scan(&vol, &secdef); err != nil {
			t.Fatal(err)
		}
		obs("before-state: rls_profile_eligible provolatile=%s prosecdef=%s", vol, secdef)
		if vol != "s" || secdef != "true" {
			t.Errorf("rls_profile_eligible volatility/definer %s/%s, want s/true", vol, secdef)
		}
	})

	// Item 3: a profile created in the same transaction is eligible; the rolled-back transaction leaves no row.
	linksBefore := e.rplLinkRows(t, gT.ID)
	rlsTx(t, rt, uid(w.mgr), &org, orgOnly, nil, func(tx pgx.Tx) {
		np := rlsUUID(t)
		if _, err := tx.Exec(ctx, `INSERT INTO app.business_profiles (id, organization_id, display_name) VALUES ($1::text::uuid, $2::text::uuid, 'Replace New')`, np, org); err != nil {
			t.Fatalf("item 3: runtime profile insert: %v", err)
		}
		tag, err := tx.Exec(ctx, rplUpdate, org, gT.ID.String(), np, p1.ID.String())
		obs("item3 create-new in the same transaction: err=%v rows=%d", err, tag.RowsAffected())
		if err != nil || tag.RowsAffected() != 1 {
			t.Errorf("item 3: create-new replace: %v rows %d, want one row", err, tag.RowsAffected())
		}
	})
	if got := e.rplAssoc(t, gT.ID); got != p1.ID.String() {
		t.Errorf("item 3/6: a rolled-back replace changed the association to %s", got)
	}
	if got := e.rplLinkRows(t, gT.ID); len(got) != len(linksBefore) {
		t.Errorf("item 6: a rolled-back replace left audit rows: %v (before %v)", got, linksBefore)
	}

	// Item 4: key columns immutable, DELETE denied, an out-of-Organization profile refused by the same-Organization key.
	rlsTx(t, rt, uid(w.mgr), &org, orgOnly, nil, func(tx pgx.Tx) {
		for _, c := range []struct{ what, sql string }{
			{"id", `UPDATE app.group_business_profiles SET id = gen_random_uuid() WHERE group_id = $1::text::uuid`},
			{"organization_id", `UPDATE app.group_business_profiles SET organization_id = '` + w.other.String() + `'::uuid WHERE group_id = $1::text::uuid`},
			{"group_id", `UPDATE app.group_business_profiles SET group_id = '` + gQ.ID.String() + `'::uuid WHERE group_id = $1::text::uuid`},
			{"DELETE", `DELETE FROM app.group_business_profiles WHERE group_id = $1::text::uuid`},
		} {
			st, n := rlsStmt(t, tx, c.sql, gT.ID.String())
			obs("item4 runtime %s: state=%q rows=%d", c.what, st, n)
			if st != "42501" || n != 0 {
				t.Errorf("item 4: runtime %s: SQLSTATE %q rows %d, want 42501", c.what, st, n)
			}
		}
	})
	func() {
		tx, err := e.setup.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		for _, col := range []string{"id = gen_random_uuid()", "group_id = '" + gQ.ID.String() + "'::uuid"} {
			_, err := tx.Exec(ctx, `SAVEPOINT k`)
			if err != nil {
				t.Fatal(err)
			}
			_, err = tx.Exec(ctx, `UPDATE app.group_business_profiles SET `+col+` WHERE group_id = $1::text::uuid`, gT.ID.String())
			obs("item4 owner-connection key change %q: state=%q constraint=%q", col, pgState(err), pgConstraint(err))
			if pgState(err) != "23000" || pgConstraint(err) != "group_business_profiles_keys_immutable" {
				t.Errorf("item 4: owner-connection key change %q: %v, want the keys_immutable trigger refusal", col, err)
			}
			if _, err := tx.Exec(ctx, `ROLLBACK TO SAVEPOINT k`); err != nil {
				t.Fatal(err)
			}
		}
	}()

	// Item 7: the Organization override gate.
	refusedByUsing := func(label string, user *string, octx string, gctx *string, g tenancy.GroupID, next, exp tenancy.BusinessProfileID) {
		t.Helper()
		rlsTx(t, rt, user, &octx, gctx, nil, func(tx pgx.Tx) {
			st, n := upd(tx, g, next, exp)
			obs("item7 %s: state=%q rows=%d", label, st, n)
			if st != "" || n != 0 {
				t.Errorf("item 7: %s: SQLSTATE %q rows %d, want zero rows (USING)", label, st, n)
			}
		})
	}
	for _, u := range []struct {
		who string
		u   *itUser
	}{{"admin", w.admin}, {"owner", w.owner}} {
		refusedByUsing(u.who+" override off", uid(u.u), org, orgOnly, gT.ID, p4.ID, p1.ID)
	}
	refusedByUsing("Workspace member", uid(w.viewer), org, orgOnly, gT.ID, p2.ID, p1.ID)
	refusedByUsing("member without a Workspace role", uid(w.member), org, orgOnly, gT.ID, p2.ID, p1.ID)
	refusedByUsing("foreign user in its own Organization", uid(w.foreign), w.other.String(), orgOnly, gT.ID, p2.ID, p1.ID)
	refusedByUsing("foreign user claiming this Organization", uid(w.foreign), org, orgOnly, gT.ID, p2.ID, p1.ID)
	refusedByUsing("manager in another selected Workspace", uid(w.mgr), org, ptr(gQ.ID.String()), gT.ID, p2.ID, p1.ID)
	off := e.withOverride(t, w.owner, w.org)
	for _, u := range []struct {
		who string
		u   *itUser
	}{{"admin", w.admin}, {"owner", w.owner}} {
		rlsTx(t, rt, uid(u.u), &org, orgOnly, nil, func(tx pgx.Tx) {
			st, n := upd(tx, gT.ID, p4.ID, p1.ID)
			obs("item7 %s override on, unlinked candidate: state=%q rows=%d", u.who, st, n)
			if st != "" || n != 1 {
				t.Errorf("item 7: %s with the override: SQLSTATE %q rows %d, want one row", u.who, st, n)
			}
			st, n = upd(tx, gT.ID, w.pX.ID, p1.ID)
			obs("item4 %s override on, foreign profile: state=%q rows=%d", u.who, st, n)
			if st != "23503" || n != 0 {
				t.Errorf("item 4: %s override, foreign profile: SQLSTATE %q rows %d, want 23503 (same-Organization key)", u.who, st, n)
			}
		})
	}
	refusedByUsing("Workspace member, override on", uid(w.viewer), org, orgOnly, gT.ID, p2.ID, p1.ID)
	refusedByUsing("member, override on", uid(w.member), org, orgOnly, gT.ID, p4.ID, p1.ID)

	// Item 8: the three override rows of a replacement append with the override on; the widened allowlist admits nothing
	// else. Plus the existing override rows and an access.denied row per new operation.
	appendEv := func(tx pgx.Tx, action, outcome, reason, op, rtype, rid, group string) (string, int64) {
		null := func(s string) any {
			if s == "" {
				return nil
			}
			return s
		}
		return rlsStmt(t, tx, `INSERT INTO audit.events (action, outcome, reason, operation, resource_type, resource_id, organization_id, group_id)
VALUES ($1, $2, $3, $4, $5, $6::text::uuid, $7::text::uuid, $8::text::uuid)`, action, outcome, null(reason), null(op), null(rtype), null(rid), org, null(group))
	}
	type ev struct{ what, op, rtype, rid, group string }
	g, pc := gT.ID.String(), p2.ID.String()
	three := []ev{
		{"group/replace_existing", opReplaceProfileExisting, "group", g, g},
		{"group/replace_new", opReplaceProfileNew, "group", g, g},
		{"business_profile/replace_existing", opReplaceProfileExisting, "business_profile", pc, g},
	}
	refused := []ev{
		{"business_profile/replace_new", opReplaceProfileNew, "business_profile", pc, g},
		{"business_profile/replace_existing without a Group", opReplaceProfileExisting, "business_profile", pc, ""},
		{"group/replace_existing resource not the Group", opReplaceProfileExisting, "group", pc, g},
		{"group/replace_new resource not the Group", opReplaceProfileNew, "group", gQ.ID.String(), g},
	}
	existing := []ev{
		{"group/complete_new", "group.onboarding.complete_new", "group", g, g},
		{"group/complete_existing", "group.onboarding.complete_existing", "group", g, g},
		{"business_profile/complete_existing", "group.onboarding.complete_existing", "business_profile", pc, g},
		{"business_profile/update (owner, no Group)", "business_profile.update", "business_profile", pc, ""},
	}
	check := func(label string, u *itUser, evs []ev, want bool) {
		t.Helper()
		rlsTx(t, rt, uid(u), &org, orgOnly, nil, func(tx pgx.Tx) {
			for _, x := range evs {
				st, n := appendEv(tx, "access.override_used", "success", "", x.op, x.rtype, x.rid, x.group)
				obs("item8 %s %s: state=%q rows=%d", label, x.what, st, n)
				if ok := st == "" && n == 1; ok != want {
					t.Errorf("item 8: %s %s: SQLSTATE %q rows %d, want appended=%t", label, x.what, st, n, want)
				}
			}
		})
	}
	check("admin override on", w.admin, three, true)
	check("owner override on", w.owner, three, true)
	check("admin override on", w.admin, refused, false)
	check("owner override on, existing", w.owner, existing, true)
	check("manager (not an Organization admin)", w.mgr, three, false)
	rlsTx(t, rt, uid(w.mgr), &org, orgOnly, nil, func(tx pgx.Tx) {
		for _, op := range []string{opReplaceProfileExisting, opReplaceProfileNew} {
			for _, r := range []string{"role_not_permitted", "no_linked_path"} {
				st, n := appendEv(tx, "access.denied", "denied", r, op, "group", g, g)
				obs("item8 access.denied %s %s: state=%q rows=%d", op, r, st, n)
				if st != "" || n != 1 {
					t.Errorf("item 8: access.denied %s %s: SQLSTATE %q rows %d, want appended", op, r, st, n)
				}
			}
			st, n := appendEv(tx, "access.denied", "denied", "no_linked_path", op, "business_profile", pc, g)
			obs("item8 access.denied %s business_profile: state=%q rows=%d", op, st, n)
			if st != "" || n != 1 {
				t.Errorf("item 8: access.denied %s on the profile: SQLSTATE %q rows %d, want appended", op, st, n)
			}
		}
	})
	off()
	check("admin override off", w.admin, three, false)
	check("owner override off", w.owner, three, false)
	refusedByUsing("admin after the override is turned off", uid(w.admin), org, orgOnly, gT.ID, p4.ID, p1.ID)

	// Items 5 and 6, committed: the manager replaces gT P1 -> P2. The Workspace member whose only path to P1 was gT no
	// longer reads P1; exactly one unlinked (P1) and one linked (P2) plain row, same actor and request id.
	readP1 := func() int64 {
		var n int64
		rlsTx(t, rt, uid(w.viewer), &org, orgOnly, nil, func(tx pgx.Tx) {
			_, n = rlsStmt(t, tx, `SELECT id FROM app.business_profiles WHERE organization_id = $1::text::uuid AND id = $2::text::uuid`, org, p1.ID.String())
		})
		return n
	}
	viewerBefore := readP1()
	linksBefore = e.rplLinkRows(t, gT.ID)
	const req = "rpl8-request-0001"
	if err := rplCommit(t, rt, w.mgr.id.String(), org, "", func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT set_config('audit.request_id', $1, true)`, req); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, rplUpdate, org, gT.ID.String(), p2.ID.String(), p1.ID.String())
		if err == nil && tag.RowsAffected() != 1 {
			err = fmt.Errorf("rows %d", tag.RowsAffected())
		}
		return err
	}); err != nil {
		t.Fatalf("items 5/6: committed replace: %v", err)
	}
	viewerAfter := readP1()
	obs("item5 Workspace member reads P1: before=%d after=%d", viewerBefore, viewerAfter)
	if viewerBefore != 1 || viewerAfter != 0 {
		t.Errorf("item 5: member read of P1 before %d after %d, want 1 then 0", viewerBefore, viewerAfter)
	}
	after := e.rplLinkRows(t, gT.ID)
	added := rplNew(t, linksBefore, after) // one transaction's rows tie on occurred_at: their order is not asserted
	slices.Sort(added)
	mid := w.mgr.id.String()
	want := []string{"business_profile.unlinked:" + p1.ID.String() + ":-:" + mid + ":" + req, "business_profile.linked:" + p2.ID.String() + ":-:" + mid + ":" + req}
	slices.Sort(want)
	obs("item6 committed replace rows: %v", added)
	if fmt.Sprint(added) != fmt.Sprint(want) {
		t.Errorf("item 6: committed replace rows %v, want %v", added, want)
	}
	// A same-value update passes the policy, changes nothing and writes no event.
	n0 := len(after)
	if err := rplCommit(t, rt, w.mgr.id.String(), org, "", func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, rplUpdate, org, gT.ID.String(), p2.ID.String(), p2.ID.String())
		obs("item6 same-value update: err=%v rows=%d", err, tag.RowsAffected())
		return err
	}); err != nil {
		t.Fatalf("item 6: same-value update: %v", err)
	}
	if got := e.rplLinkRows(t, gT.ID); len(got) != n0 {
		t.Errorf("item 6: a same-value update wrote audit rows: %v", got[n0:])
	}

	// Stale predicate at the facade's write isolation (READ COMMITTED, tx.go): two sessions update the same row expecting
	// P2; the second blocks on the row lock, re-checks its predicate after the first commits and changes zero rows.
	rt2 := e.rlsRuntime(t)
	stale := func(iso pgx.TxIsoLevel) (int64, string) {
		t.Helper()
		cur := e.rplAssoc(t, gT.ID)
		next1, next2 := p9.ID.String(), p2.ID.String()
		if cur == p9.ID.String() {
			next1 = p2.ID.String()
			next2 = p9.ID.String()
		}
		tx1, err := rt.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx1.Rollback(ctx) }()
		user, gctx := w.mgr.id.String(), ""
		if err := rlsSet(ctx, tx1, &user, &org, &gctx, nil); err != nil {
			t.Fatal(err)
		}
		if tag, err := tx1.Exec(ctx, rplUpdate, org, gT.ID.String(), next1, cur); err != nil || tag.RowsAffected() != 1 {
			t.Fatalf("stale: first session: %v %d", err, tag.RowsAffected())
		}
		type res struct {
			n   int64
			err error
		}
		done := make(chan res, 1)
		go func() {
			tx2, err := rt2.BeginTx(ctx, pgx.TxOptions{IsoLevel: iso})
			if err != nil {
				done <- res{err: err}
				return
			}
			defer func() { _ = tx2.Rollback(ctx) }()
			if err := rlsSet(ctx, tx2, &user, &org, &gctx, nil); err != nil {
				done <- res{err: err}
				return
			}
			tag, err := tx2.Exec(ctx, rplUpdate, org, gT.ID.String(), next2, cur)
			if err == nil {
				err = tx2.Commit(ctx)
			}
			done <- res{n: tag.RowsAffected(), err: err}
		}()
		blocked := e.rplWaitLock(t, rt2.PgConn().PID())
		if err := tx1.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		r := <-done
		obs("stale predicate iso=%s: second blocked=%t rows=%d state=%q", iso, blocked, r.n, stateOrUnknown(r.err))
		if !blocked {
			t.Errorf("stale (%s): the second session did not wait on the row lock", iso)
		}
		return r.n, stateOrUnknown(r.err)
	}
	if n, st := stale(pgx.ReadCommitted); n != 0 || st != "" {
		t.Errorf("stale predicate (READ COMMITTED): rows %d SQLSTATE %q, want zero rows", n, st)
	}
	if _, st := stale(pgx.RepeatableRead); st != "40001" {
		t.Logf("RPL-8 observed: stale predicate at REPEATABLE READ answered %q (informational)", st)
	}

	// Target lock: the facade's FOR NO KEY UPDATE on the target Group (sqlFactTargetGroupLock) makes a concurrent
	// completion or replace of the same Workspace (the same first lock) wait until commit.
	lockSQL := func(mode string) string {
		return `SELECT id FROM app.groups WHERE organization_id = $1::text::uuid AND id = $2::text::uuid ` + mode
	}
	hold := func(c *pgx.Conn, u *itUser, g tenancy.GroupID, mode string) pgx.Tx {
		t.Helper()
		tx, err := c.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		user, gctx := u.id.String(), ""
		if err := rlsSet(ctx, tx, &user, &org, &gctx, nil); err != nil {
			t.Fatal(err)
		}
		rows, err := tx.Query(ctx, lockSQL(mode), org, g.String())
		n := 0
		if err == nil {
			for rows.Next() {
				n++
			}
			rows.Close()
			err = rows.Err()
		}
		if err != nil || n != 1 {
			t.Fatalf("hold %s on %s: %v rows %d", mode, g, err, n)
		}
		return tx
	}
	tryLock := func(c *pgx.Conn, u *itUser, g tenancy.GroupID, mode string) (string, int64) {
		t.Helper()
		var st string
		var n int64
		user := u.id.String()
		rlsTx(t, c, &user, &org, orgOnly, nil, func(tx pgx.Tx) {
			if _, err := tx.Exec(ctx, `SET LOCAL lock_timeout = '300ms'`); err != nil {
				t.Fatal(err)
			}
			st, n = rlsStmt(t, tx, lockSQL(mode), org, g.String())
		})
		return st, n
	}
	{
		h := hold(rt, w.mgr, gT.ID, "FOR NO KEY UPDATE")
		st, _ := tryLock(rt2, w.mgr, gT.ID, "FOR NO KEY UPDATE")
		obs("target lock held: concurrent target lock state=%q", st)
		if st != "55P03" {
			t.Errorf("target lock: a concurrent completion/replace lock on the same Workspace: SQLSTATE %q, want 55P03 (waits)", st)
		}
		if err := h.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		st, n := tryLock(rt2, w.mgr, gT.ID, "FOR NO KEY UPDATE")
		obs("target lock released: concurrent target lock state=%q rows=%d", st, n)
		if st != "" || n != 1 {
			t.Errorf("target lock after commit: SQLSTATE %q rows %d, want the lock", st, n)
		}
	}
	// Qualifying-path lock: the replacing manager holds its candidate Workspaces FOR SHARE; a replace of the qualifying
	// Workspace (FOR NO KEY UPDATE on it) waits, and the other order makes the first wait.
	{
		h := hold(rt, w.mgr, gQ.ID, "FOR SHARE")
		st, _ := tryLock(rt2, w.mgr, gQ.ID, "FOR NO KEY UPDATE")
		obs("qualifying path held FOR SHARE: replace lock on it state=%q", st)
		if st != "55P03" {
			t.Errorf("qualifying-path lock: SQLSTATE %q, want 55P03", st)
		}
		_ = h.Rollback(ctx)
		h = hold(rt, w.mgr, gQ.ID, "FOR NO KEY UPDATE")
		st, _ = tryLock(rt2, w.mgr, gQ.ID, "FOR SHARE")
		obs("qualifying Workspace held FOR NO KEY UPDATE: candidate FOR SHARE state=%q", st)
		if st != "55P03" {
			t.Errorf("qualifying-path lock (other order): SQLSTATE %q, want 55P03", st)
		}
		_ = h.Rollback(ctx)
	}
	// A path removed first leaves the dependent replace refused: gQ2 (the manager's path to P9) is replaced to a new
	// profile and committed; the manager's replace of gT to P9 is then refused by WITH CHECK.
	cur := e.rplAssoc(t, gT.ID)
	curID, err := tenancy.ParseBusinessProfileID(cur)
	if err != nil {
		t.Fatal(err)
	}
	if cur == p9.ID.String() {
		// Put gT back on P2 so P9 is the candidate.
		if err := rplCommit(t, rt, w.mgr.id.String(), org, "", func(tx pgx.Tx) error {
			_, err := tx.Exec(ctx, rplUpdate, org, gT.ID.String(), p2.ID.String(), cur)
			return err
		}); err != nil {
			t.Fatal(err)
		}
		curID = p2.ID
	}
	np := rlsUUID(t)
	if err := rplCommit(t, rt, w.mgr.id.String(), org, "", func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO app.business_profiles (id, organization_id, display_name) VALUES ($1::text::uuid, $2::text::uuid, 'Replace Path Removal')`, np, org); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, rplUpdate, org, gQ2.ID.String(), np, p9.ID.String())
		return err
	}); err != nil {
		t.Fatalf("path removal: %v", err)
	}
	rlsTx(t, rt, uid(w.mgr), &org, orgOnly, nil, func(tx pgx.Tx) {
		st, n := upd(tx, gT.ID, p9.ID, curID)
		obs("path removed first: dependent replace to P9 state=%q rows=%d", st, n)
		if st != "42501" || n != 0 {
			t.Errorf("path removed first: dependent replace: SQLSTATE %q rows %d, want 42501", st, n)
		}
	})
}

// --- the facade cases (RPL-1..7, 9, 10), on one shared rplWorld --------------------------------------------------------

// rplPair is one case's Workspaces: target gT on P1 (the manager owns it, the viewer is its member) and gQ on P2 (the
// manager owns it: the manager's qualifying path to P2).
type rplPair struct {
	p1, p2 tenancy.BusinessProfile
	gT, gQ tenancy.Group
}

func (e *itEnv) rplPair(t *testing.T, w rplWorld, name string) rplPair {
	t.Helper()
	c := rplPair{p1: e.profile(t, w.org, name+" P1"), p2: e.profile(t, w.org, name+" P2")}
	c.gT = e.rplWorkspace(t, w, name+" Target", c.p1.ID, map[*itUser]tenancy.GroupRole{w.mgr: tenancy.GroupOwner, w.viewer: tenancy.GroupMember})
	c.gQ = e.rplWorkspace(t, w, name+" Qualifying", c.p2.ID, map[*itUser]tenancy.GroupRole{w.mgr: tenancy.GroupOwner})
	return c
}

// rplRows lists the audit rows of Group g, or whose resource is one of ids, oldest first, as
// action:resource_type:resource_id:operation:actor:request.
func (e *itEnv) rplRows(t *testing.T, g tenancy.GroupID, ids ...string) []string {
	t.Helper()
	rows, err := e.setup.Query(context.Background(), `SELECT action || ':' || coalesce(resource_type, '-') || ':' || coalesce(resource_id::text, '-') || ':' ||
  coalesce(operation, '-') || ':' || coalesce(actor_user_id::text, '-') || ':' || coalesce(request_id, '-') FROM audit.events
WHERE group_id = $1::text::uuid OR resource_id::text = ANY ($2::text[]) ORDER BY occurred_at, id`, g.String(), append([]string{}, ids...))
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatal(err)
		}
		out = append(out, s)
	}
	return out
}

// rplNew is the rows of after not in before (a multiset difference, in after's order): rows that tie on occurred_at
// are ordered by their random id, so a new row need not sort after an old one.
func rplNew(t *testing.T, before, after []string) []string {
	t.Helper()
	left := map[string]int{}
	for _, r := range before {
		left[r]++
	}
	var out []string
	for _, r := range after {
		if left[r] > 0 {
			left[r]--
			continue
		}
		out = append(out, r)
	}
	if len(out) != len(after)-len(before) {
		t.Fatalf("audit rows went from %d to %d, %d new: a prior row disappeared", len(before), len(after), len(out))
	}
	return out
}

// rplAdded is the new rows of after (rplNew), each without its actor and request fields, sorted (the rows of one
// transaction share occurred_at, so their order is not asserted).
func rplAdded(t *testing.T, before, after []string) []string {
	t.Helper()
	var out []string
	for _, r := range rplNew(t, before, after) {
		out = append(out, strings.Join(strings.Split(r, ":")[:4], ":"))
	}
	slices.Sort(out)
	return out
}

// rplTail is a row's actor:request.
func rplTail(r string) string { return strings.Join(strings.Split(r, ":")[4:], ":") }

// rplRow is the association row of g as id|created_at (owner read).
func (e *itEnv) rplRow(t *testing.T, g tenancy.GroupID) string {
	t.Helper()
	var s string
	if err := e.setup.QueryRow(context.Background(), `SELECT coalesce((SELECT id::text || '|' || created_at::text FROM app.group_business_profiles
WHERE group_id = $1::text::uuid), '')`, g.String()).Scan(&s); err != nil {
		t.Fatal(err)
	}
	return s
}

func rplLinked(p tenancy.BusinessProfileID) string {
	return "business_profile.linked:business_profile:" + p.String() + ":-"
}

func rplUnlinked(p tenancy.BusinessProfileID) string {
	return "business_profile.unlinked:business_profile:" + p.String() + ":-"
}

func rplOverride(rtype, rid, op string) string {
	return "access.override_used:" + rtype + ":" + rid + ":" + op
}

// rplWantField asserts err is conflict with the given field.
func rplWantField(t *testing.T, what string, err error, field string) {
	t.Helper()
	var ae *Error
	if CodeOf(err) != CodeConflict || !asError(err, &ae) || ae.Field != field {
		t.Errorf("%s: %v, want conflict field %s", what, err, field)
	}
}

func (e *itEnv) rpl1(t *testing.T, w rplWorld) {
	c := e.rplPair(t, w, "RPL1")
	rctx, tc := e.as(t, w.mgr, w.org)
	row0, q0, prof0 := e.rplRow(t, c.gT.ID), e.rplAssoc(t, c.gQ.ID), e.part(t, "business_profiles", w.org)
	got, err := e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p1.ID, c.p2.ID)
	if err != nil || !got.Complete || got.BusinessProfileID == nil || *got.BusinessProfileID != c.p2.ID || got.Group.ID != c.gT.ID {
		t.Fatalf("manager replace P1 -> P2: %+v %v", got, err)
	}
	if a := e.rplAssoc(t, c.gT.ID); a != c.p2.ID.String() {
		t.Errorf("target association %s, want P2", a)
	}
	if r := e.rplRow(t, c.gT.ID); r != row0 {
		t.Errorf("the association row changed identity: %s, was %s", r, row0)
	}
	if a := e.rplAssoc(t, c.gQ.ID); a != q0 {
		t.Errorf("the other Workspace's association changed: %s, was %s", a, q0)
	}
	if e.part(t, "business_profiles", w.org) != prof0 {
		t.Error("a profile record changed")
	}
	if r, err := e.svc.GetGroupOnboarding(rctx, tc, c.gT.ID); err != nil || !r.Complete || r.BusinessProfileID == nil || *r.BusinessProfileID != c.p2.ID {
		t.Errorf("read-back %+v %v", r, err)
	}
}

func (e *itEnv) rpl2(t *testing.T, w rplWorld) {
	// The qualifying-path manager (the RPL-1 actor): the plain rows only, no access.override_used.
	c := e.rplPair(t, w, "RPL2 Manager")
	rctx, tc := e.as(t, w.mgr, w.org)
	before := e.rplRows(t, c.gT.ID)
	if _, err := e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p1.ID, c.p2.ID); err != nil {
		t.Fatalf("manager replace: %v", err)
	}
	if got, want := rplAdded(t, before, e.rplRows(t, c.gT.ID)), []string{rplLinked(c.p2.ID), rplUnlinked(c.p1.ID)}; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("manager replace rows %v, want %v (no override row)", got, want)
	}

	// Override off: the admin (no Workspace role) is refused; access.denied only.
	off := e.withOverride(t, w.owner, w.org)
	off()
	o := e.rplPair(t, w, "RPL2 Off")
	unattached := e.profile(t, w.org, "RPL2 Off Unattached")
	actx, atc := e.as(t, w.admin, w.org)
	before = e.rplRows(t, o.gT.ID, unattached.ID.String())
	d0 := e.onbDenied(t, w.org, opReplaceProfileExisting)
	_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(actx, atc, o.gT.ID, o.p1.ID, unattached.ID)
	wantCode(t, "admin, override off", err, CodeForbidden)
	for _, r := range rplAdded(t, before, e.rplRows(t, o.gT.ID, unattached.ID.String())) {
		if !strings.HasPrefix(r, "access.denied:") {
			t.Errorf("override off: unexpected row %s", r)
		}
	}
	if n := e.onbDenied(t, w.org, opReplaceProfileExisting); n != d0+1 {
		t.Errorf("override off: access.denied replace_existing rows %d, want %d", n, d0+1)
	}
	if a := e.rplAssoc(t, o.gT.ID); a != o.p1.ID.String() {
		t.Errorf("override off: association %s, want P1", a)
	}

	// Override on: the admin and the owner, each with an existing unattached profile and with create-new.
	e.withOverride(t, w.owner, w.org)
	for _, u := range []struct {
		who string
		u   *itUser
	}{{"admin", w.admin}, {"owner", w.owner}} {
		c := e.rplPair(t, w, "RPL2 "+u.who)
		cand := e.profile(t, w.org, "RPL2 "+u.who+" Unattached")
		uctx, utc := e.as(t, u.u, w.org)
		g := c.gT.ID.String()
		before := e.rplRows(t, c.gT.ID, cand.ID.String())
		got, err := e.svc.ReplaceGroupBusinessProfileWithProfile(uctx, utc, c.gT.ID, c.p1.ID, cand.ID)
		if err != nil || got.BusinessProfileID == nil || *got.BusinessProfileID != cand.ID {
			t.Fatalf("%s override replace (existing): %+v %v", u.who, got, err)
		}
		want := []string{rplOverride("business_profile", cand.ID.String(), opReplaceProfileExisting), rplOverride("group", g, opReplaceProfileExisting),
			rplLinked(cand.ID), rplUnlinked(c.p1.ID)}
		slices.Sort(want)
		if got := rplAdded(t, before, e.rplRows(t, c.gT.ID, cand.ID.String())); fmt.Sprint(got) != fmt.Sprint(want) {
			t.Errorf("%s override replace (existing) rows %v, want %v", u.who, got, want)
		}
		if a := e.rplAssoc(t, c.gT.ID); a != cand.ID.String() {
			t.Errorf("%s override replace (existing): association %s", u.who, a)
		}
		// Create-new: one Group override row, never a profile override row.
		before = e.rplRows(t, c.gT.ID)
		got, err = e.svc.ReplaceGroupBusinessProfileWithNewProfile(uctx, utc, c.gT.ID, cand.ID, tenancy.BusinessContext{DisplayName: "RPL2 " + u.who + " New"})
		if err != nil || got.BusinessProfileID == nil {
			t.Fatalf("%s override replace (new): %+v %v", u.who, got, err)
		}
		np := *got.BusinessProfileID
		want = []string{"business_profile.created:business_profile:" + np.String() + ":-", rplOverride("group", g, opReplaceProfileNew),
			rplLinked(np), rplUnlinked(cand.ID)}
		slices.Sort(want)
		if got := rplAdded(t, before, e.rplRows(t, c.gT.ID, np.String())); fmt.Sprint(got) != fmt.Sprint(want) {
			t.Errorf("%s override replace (new) rows %v, want %v", u.who, got, want)
		}
	}
}

func (e *itEnv) rpl3(t *testing.T, w rplWorld) {
	c := e.rplPair(t, w, "RPL3")
	s, h := e.service(e.id)
	rctx, _ := beginAs(t, s, context.Background(), w.mgr, w.org)
	tc := resolve(t, s, rctx, w.org, tenancy.GroupID{})
	state, rows := e.state(t, w.org), e.rplRows(t, c.gT.ID, c.p1.ID.String())
	h.reset()
	got, err := s.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p1.ID, c.p1.ID)
	if err != nil || !got.Complete || got.BusinessProfileID == nil || *got.BusinessProfileID != c.p1.ID {
		t.Fatalf("replace with the current profile: %+v %v", got, err)
	}
	if _, stmts := h.counts(); slices.Contains(stmts, "W") || slices.Contains(stmts, "IP") || slices.Contains(stmts, "IA") {
		t.Errorf("the no-op wrote: %v", stmts)
	}
	if e.state(t, w.org) != state {
		t.Error("the no-op changed state")
	}
	if after := e.rplRows(t, c.gT.ID, c.p1.ID.String()); len(after) != len(rows) {
		t.Errorf("the no-op wrote audit rows: %v", after[len(rows):])
	}
}

func (e *itEnv) rpl4(t *testing.T, w rplWorld) {
	ctx := context.Background()
	c := e.rplPair(t, w, "RPL4")
	p3 := e.profile(t, w.org, "RPL4 P3")
	e.rplWorkspace(t, w, "RPL4 Qualifying 2", p3.ID, map[*itUser]tenancy.GroupRole{w.mgr: tenancy.GroupOwner})
	rctx, tc := e.as(t, w.mgr, w.org)
	// A stale expected profile: conflict association_changed, zero writes.
	state := e.state(t, w.org)
	_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p2.ID, p3.ID)
	rplWantField(t, "stale expected", err, fieldAssociationChanged)
	_, err = e.svc.ReplaceGroupBusinessProfileWithNewProfile(rctx, tc, c.gT.ID, c.p2.ID, tenancy.BusinessContext{DisplayName: "RPL4 Stale New"})
	rplWantField(t, "stale expected, new", err, fieldAssociationChanged)
	if e.state(t, w.org) != state {
		t.Error("a stale replace changed state")
	}
	// Two competing switches from P1: the first pauses after its replace statement holding the target lock; the second
	// waits on that lock, then reads the committed association and answers association_changed.
	s1, h1 := e.service(e.id)
	c1, _ := beginAs(t, s1, ctx, w.mgr, w.org)
	t1 := resolve(t, s1, c1, w.org, tenancy.GroupID{})
	p := newPause()
	h1.on("after", "W", p.hook)
	a := start(func() error {
		_, err := s1.ReplaceGroupBusinessProfileWithProfile(c1, t1, c.gT.ID, c.p1.ID, c.p2.ID)
		return err
	})
	p.wait(t, "first switch")
	b := start(func() error {
		_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p1.ID, p3.ID)
		return err
	})
	e.waitWaiters(t, 1)
	close(p.release)
	if err := a.wait(t, "first switch"); err != nil {
		t.Errorf("first switch: %v", err)
	}
	rplWantField(t, "second switch", b.wait(t, "second switch"), fieldAssociationChanged)
	if a := e.rplAssoc(t, c.gT.ID); a != c.p2.ID.String() {
		t.Errorf("after the race the association is %s, want the winner P2", a)
	}
	if n := e.onbCount(t, `SELECT count(*) FROM app.group_business_profiles WHERE group_id = $1::text::uuid`, c.gT.ID.String()); n != 1 {
		t.Errorf("association rows %d, want 1", n)
	}
}

func (e *itEnv) rpl5(t *testing.T, w rplWorld) {
	c := e.rplPair(t, w, "RPL5")
	profiles := func() int {
		return e.onbCount(t, `SELECT count(*) FROM app.business_profiles WHERE organization_id = $1::text::uuid`, w.org.String())
	}
	s, h := e.service(e.id)
	rctx, _ := beginAs(t, s, context.Background(), w.mgr, w.org)
	tc := resolve(t, s, rctx, w.org, tenancy.GroupID{})
	// Validation: zero transactions.
	h.reset()
	_, err := s.ReplaceGroupBusinessProfileWithNewProfile(rctx, tc, c.gT.ID, c.p1.ID, tenancy.BusinessContext{})
	wantCode(t, "invalid context", err, CodeInvalidInput)
	if n, _ := h.counts(); n != 0 {
		t.Errorf("validation began %d transactions", n)
	}
	// A fault at the replace statement after the profile insert: no orphan profile, P1 still attached.
	n0, row0 := profiles(), e.rplRow(t, c.gT.ID)
	h.setFail("W")
	_, err = s.ReplaceGroupBusinessProfileWithNewProfile(rctx, tc, c.gT.ID, c.p1.ID, tenancy.BusinessContext{DisplayName: "RPL5 Faulted"})
	wantCode(t, "fault at the replace statement", err, CodeUnavailable)
	h.setFail("")
	if _, stmts := h.counts(); !slices.Contains(stmts, "IP") || !slices.Contains(stmts, "W") {
		t.Errorf("the profile insert did not precede the faulted replace: %v", stmts)
	}
	if profiles() != n0 {
		t.Error("an orphan profile survived the fault")
	}
	if a, r := e.rplAssoc(t, c.gT.ID), e.rplRow(t, c.gT.ID); a != c.p1.ID.String() || r != row0 {
		t.Errorf("after the fault the association is %s (%s), want P1 (%s)", a, r, row0)
	}
	// Success: the profile and the association change together.
	h.reset()
	got, err := s.ReplaceGroupBusinessProfileWithNewProfile(rctx, tc, c.gT.ID, c.p1.ID, tenancy.BusinessContext{DisplayName: "RPL5 New"})
	if err != nil || got.BusinessProfileID == nil || !got.Complete {
		t.Fatalf("create-new replace: %+v %v", got, err)
	}
	np := *got.BusinessProfileID
	if profiles() != n0+1 || e.rplAssoc(t, c.gT.ID) != np.String() || e.rplRow(t, c.gT.ID) != row0 {
		t.Errorf("create-new: profiles %d (want %d), association %s (want the new profile), row %s (want %s)", profiles(), n0+1,
			e.rplAssoc(t, c.gT.ID), e.rplRow(t, c.gT.ID), row0)
	}
	if bp, err := s.GetBusinessProfile(rctx, tc, np); err != nil || bp.Context.DisplayName != "RPL5 New" {
		t.Errorf("new profile read %+v %v", bp, err)
	}
	if bp, err := e.model.GetBusinessProfile(context.Background(), w.org, c.p1.ID); err != nil || bp.ID != c.p1.ID {
		t.Errorf("the previous profile record: %+v %v", bp, err)
	}
}

func (e *itEnv) rpl6(t *testing.T, w rplWorld) {
	ctx := context.Background()
	c := e.rplPair(t, w, "RPL6")
	p6, p4 := e.profile(t, w.org, "RPL6 Member Only"), e.profile(t, w.org, "RPL6 Unlinked")
	e.rplWorkspace(t, w, "RPL6 Member Workspace", p6.ID, map[*itUser]tenancy.GroupRole{w.mgr: tenancy.GroupMember})
	gI := e.group(t, w.org, w.creator, "RPL6 Incomplete", fmt.Sprintf("rpl-%d", itSeq.Add(1)))
	e.grantGroup(t, w.org, gI.ID, w.mgr, tenancy.GroupOwner)
	gF := e.group(t, w.other, w.foreign, "RPL6 Foreign", fmt.Sprintf("rpl-%d", itSeq.Add(1)))
	mctx, mtc := e.as(t, w.mgr, w.org)
	vctx, vtc := e.as(t, w.viewer, w.org)
	nctx, ntc := e.as(t, w.member, w.org)
	sctx, _ := beginAs(t, e.svc, ctx, w.mgr, w.org)
	stc := resolve(t, e.svc, sctx, w.org, c.gQ.ID)
	newCtx := tenancy.BusinessContext{DisplayName: "RPL6 Refused New"}
	state, links := e.state(t, w.org, w.other), e.rplLinkRows(t, c.gT.ID)
	for _, r := range []struct {
		what string
		run  func() error
		code Code
	}{
		{"Workspace member", func() error {
			_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(vctx, vtc, c.gT.ID, c.p1.ID, c.p2.ID)
			return err
		}, CodeForbidden},
		{"Workspace member, new", func() error {
			_, err := e.svc.ReplaceGroupBusinessProfileWithNewProfile(vctx, vtc, c.gT.ID, c.p1.ID, newCtx)
			return err
		}, CodeForbidden},
		{"Organization member without the Workspace", func() error {
			_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(nctx, ntc, c.gT.ID, c.p1.ID, c.p2.ID)
			return err
		}, CodeNotFound},
		{"visible but ineligible candidate (member-only path)", func() error {
			_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(mctx, mtc, c.gT.ID, c.p1.ID, p6.ID)
			return err
		}, CodeForbidden},
		{"unreadable unlinked candidate", func() error {
			_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(mctx, mtc, c.gT.ID, c.p1.ID, p4.ID)
			return err
		}, CodeNotFound},
		{"out-of-Organization candidate", func() error {
			_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(mctx, mtc, c.gT.ID, c.p1.ID, w.pX.ID)
			return err
		}, CodeNotFound},
		{"foreign-tenant Workspace", func() error {
			_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(mctx, mtc, gF.ID, w.pX.ID, c.p2.ID)
			return err
		}, CodeNotFound},
		{"selected-Group mismatch", func() error {
			_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(sctx, stc, c.gT.ID, c.p1.ID, c.p2.ID)
			return err
		}, CodeNotFound}, // a target outside the selected Group is concealed, as for every Group-scoped write
	} {
		wantCode(t, r.what, r.run(), r.code)
	}
	if r := e.rplAssoc(t, c.gT.ID); r != c.p1.ID.String() {
		t.Errorf("a refusal changed the association to %s", r)
	}
	// N3: an authorized state conflict is not a policy denial. decisions returns the access.decision records since mark.
	decisions := func(mark int) []map[string]any {
		var out []map[string]any
		for _, r := range e.recordsSince(t, mark) {
			if r["event"] == "access.decision" {
				out = append(out, r)
			}
		}
		return out
	}
	dE0, dN0 := e.onbDenied(t, w.org, opReplaceProfileExisting), e.onbDenied(t, w.org, opReplaceProfileNew)
	// An incomplete Workspace (authorized manager): conflict association_missing (reason write_conflict, replaceable) in
	// both modes, zero writes, no access.denied row; every decision record carries write_conflict, never a policy denial
	// reason. Initial completion stays the only insert.
	mark := len(e.logs.String())
	_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(mctx, mtc, gI.ID, c.p2.ID, c.p2.ID)
	rplWantField(t, "incomplete Workspace", err, fieldAssociationMissing)
	_, err = e.svc.ReplaceGroupBusinessProfileWithNewProfile(mctx, mtc, gI.ID, c.p2.ID, newCtx)
	rplWantField(t, "incomplete Workspace, new", err, fieldAssociationMissing)
	if ds := decisions(mark); len(ds) != 2 {
		t.Errorf("association_missing: %d access.decision records, want one per call: %v", len(ds), ds)
	} else {
		for _, d := range ds {
			if d["outcome"] != outcomeDeny || d["reason"] != string(reasonWriteConflict) {
				t.Errorf("association_missing decision record %v, want outcome %s reason %s (a state conflict, not a policy denial)", d, outcomeDeny, reasonWriteConflict)
			}
		}
	}
	if dE, dN := e.onbDenied(t, w.org, opReplaceProfileExisting), e.onbDenied(t, w.org, opReplaceProfileNew); dE != dE0 || dN != dN0 {
		t.Errorf("association_missing wrote access.denied rows: replace_existing %d -> %d, replace_new %d -> %d", dE0, dE, dN0, dN)
	}
	// A policy denial (the Workspace member): forbidden, one access.denied row, a decision record whose reason is the
	// policy denial, never write_conflict.
	mark = len(e.logs.String())
	_, err = e.svc.ReplaceGroupBusinessProfileWithProfile(vctx, vtc, c.gT.ID, c.p1.ID, c.p2.ID)
	wantCode(t, "Workspace member (policy denial)", err, CodeForbidden)
	if ds := decisions(mark); len(ds) != 1 || ds[0]["outcome"] != outcomeDeny || ds[0]["reason"] == string(reasonWriteConflict) {
		t.Errorf("policy denial decision records %v, want one deny record with a policy reason", ds)
	}
	if dE := e.onbDenied(t, w.org, opReplaceProfileExisting); dE != dE0+1 {
		t.Errorf("policy denial: access.denied replace_existing rows %d, want %d", dE, dE0+1)
	}
	if e.state(t, w.org, w.other) != state {
		t.Error("a refused replace changed state")
	}
	if l := e.rplLinkRows(t, c.gT.ID); len(l) != len(links) {
		t.Errorf("a refused replace wrote link rows: %v", l[len(links):])
	}
}

func (e *itEnv) rpl7(t *testing.T, w rplWorld) {
	c := e.rplPair(t, w, "RPL7")
	ed := e.newUser(t)
	e.grantOrg(t, w.org, ed, tenancy.OrgMember)
	e.grantGroup(t, w.org, c.gT.ID, ed, tenancy.GroupAdmin)
	e.bind(t, ed, w.org)
	e.setFlag(t, w.org, true)
	t.Cleanup(func() { e.setFlag(t, w.org, false) })
	vctx, vtc := e.as(t, w.viewer, w.org)
	ectx, etc := e.as(t, ed, w.org)
	if _, err := e.svc.GetBusinessProfile(vctx, vtc, c.p1.ID); err != nil {
		t.Fatalf("member read of P1 before: %v", err)
	}
	if _, can, err := e.svc.GetBusinessProfileView(ectx, etc, c.p1.ID); err != nil || !can {
		t.Fatalf("Workspace admin update hint on P1 before: %v %v", can, err)
	}
	rctx, tc := e.as(t, w.mgr, w.org)
	if _, err := e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p1.ID, c.p2.ID); err != nil {
		t.Fatalf("replace: %v", err)
	}
	wantCode(t, "member read of P1 after", func() error { _, err := e.svc.GetBusinessProfile(vctx, vtc, c.p1.ID); return err }(), CodeNotFound)
	wantCode(t, "Workspace admin read of P1 after", func() error { _, err := e.svc.GetBusinessProfile(ectx, etc, c.p1.ID); return err }(), CodeNotFound)
	state := e.state(t, w.org)
	_, err := e.svc.UpdateBusinessProfile(ectx, etc, c.p1.ID, tenancy.BusinessContext{DisplayName: "RPL7 Hijacked"})
	if code := CodeOf(err); code != CodeNotFound && code != CodeForbidden {
		t.Errorf("Workspace admin update of P1 after: %v", err)
	}
	if e.state(t, w.org) != state {
		t.Error("a refused update changed state")
	}
	if _, err := e.svc.GetBusinessProfile(vctx, vtc, c.p2.ID); err != nil {
		t.Errorf("member read of the new P2: %v", err)
	}
}

func (e *itEnv) rpl9(t *testing.T, w rplWorld) {
	ctx := context.Background()
	c := e.rplPair(t, w, "RPL9")
	p3, p4 := e.profile(t, w.org, "RPL9 P3"), e.profile(t, w.org, "RPL9 Unattached")
	e.rplWorkspace(t, w, "RPL9 Qualifying 2", p3.ID, map[*itUser]tenancy.GroupRole{w.mgr: tenancy.GroupOwner})
	rctx, tc := e.as(t, w.mgr, w.org)
	links := func() []string {
		return slices.DeleteFunc(e.rplRows(t, c.gT.ID), func(r string) bool {
			return !strings.HasPrefix(r, "business_profile.linked:") && !strings.HasPrefix(r, "business_profile.unlinked:")
		})
	}
	none := func(what string, before []string) {
		t.Helper()
		if after := links(); len(after) != len(before) {
			t.Errorf("%s: new link rows %v", what, after[len(before):])
		}
	}
	// A real replacement P1 -> P2: exactly one unlinked P1 and one linked P2, operation NULL, same actor and request.
	l0 := links()
	if _, err := e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p1.ID, c.p2.ID); err != nil {
		t.Fatalf("replace: %v", err)
	}
	l1 := links()
	if got, want := rplAdded(t, l0, l1), []string{rplLinked(c.p2.ID), rplUnlinked(c.p1.ID)}; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("real replacement rows %v, want %v", got, want)
	} else if n := rplNew(t, l0, l1); rplTail(n[0]) != rplTail(n[1]) || !strings.HasPrefix(rplTail(n[0]), w.mgr.id.String()+":") {
		a, b := rplTail(n[0]), rplTail(n[1])
		t.Errorf("real replacement rows carry %s and %s, want the manager and one request", a, b)
	}
	// No-op, stale and refused: none.
	if _, err := e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p2.ID, c.p2.ID); err != nil {
		t.Errorf("no-op: %v", err)
	}
	none("no-op", l1)
	_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p1.ID, p3.ID)
	rplWantField(t, "stale", err, fieldAssociationChanged)
	none("stale", l1)
	vctx, vtc := e.as(t, w.viewer, w.org)
	_, err = e.svc.ReplaceGroupBusinessProfileWithProfile(vctx, vtc, c.gT.ID, c.p2.ID, p3.ID)
	wantCode(t, "refused", err, CodeForbidden)
	_, err = e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p2.ID, p4.ID)
	wantCode(t, "refused candidate", err, CodeNotFound)
	none("refusals", l1)
	// Rolled back after the replace statement (COMMIT refused, the transaction rolled back): none, still P2.
	s, h := e.service(e.id)
	sctx, _ := beginAs(t, s, ctx, w.mgr, w.org)
	stc := resolve(t, s, sctx, w.org, tenancy.GroupID{})
	h.setCommit(commitDefinitive)
	_, err = s.ReplaceGroupBusinessProfileWithProfile(sctx, stc, c.gT.ID, c.p2.ID, p3.ID)
	h.setCommit(commitNormal)
	wantCode(t, "rolled-back commit", err, CodeUnavailable)
	none("rolled-back commit", l1)
	if a := e.rplAssoc(t, c.gT.ID); a != c.p2.ID.String() {
		t.Errorf("rolled-back commit: association %s, want P2", a)
	}
	// Audit-fault rollbacks: a test-owned constraint on audit.events (owner connection, this private database) refuses
	// one row of this Group, dropped at once. First the trigger-written linked row (the unlinked row is then already
	// written in the transaction), then the facade-written access.override_used row on the override path.
	fault := func(what, check string, run func() error) {
		t.Helper()
		name := fmt.Sprintf("rpl_audit_fault_%d", itSeq.Add(1))
		if _, err := e.setup.Exec(ctx, `ALTER TABLE audit.events ADD CONSTRAINT `+name+` CHECK (`+check+` OR group_id IS DISTINCT FROM '`+
			c.gT.ID.String()+`'::uuid) NOT VALID`); err != nil {
			t.Fatal(err)
		}
		err := run()
		if _, derr := e.setup.Exec(ctx, `ALTER TABLE audit.events DROP CONSTRAINT `+name); derr != nil {
			t.Fatal(derr)
		}
		if err == nil {
			t.Errorf("%s: the replace succeeded", what)
		}
		none(what, l1)
		if a := e.rplAssoc(t, c.gT.ID); a != c.p2.ID.String() {
			t.Errorf("%s: association %s, want P2", what, a)
		}
	}
	fault("linked-row audit fault", "action <> 'business_profile.linked'", func() error {
		_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p2.ID, p3.ID)
		return err
	})
	e.withOverride(t, w.owner, w.org)
	actx, atc := e.as(t, w.admin, w.org)
	fault("override-row audit fault", "action <> 'access.override_used'", func() error {
		_, err := e.svc.ReplaceGroupBusinessProfileWithProfile(actx, atc, c.gT.ID, c.p2.ID, p4.ID)
		return err
	})
}

func (e *itEnv) rpl10(t *testing.T, w rplWorld) {
	c := e.rplPair(t, w, "RPL10")
	rctx, tc := e.as(t, w.mgr, w.org)
	row0 := e.rplRow(t, c.gT.ID)
	if _, err := e.svc.ReplaceGroupBusinessProfileWithProfile(rctx, tc, c.gT.ID, c.p1.ID, c.p2.ID); err != nil {
		t.Fatalf("replace: %v", err)
	}
	state := e.state(t, w.org)
	_, err := e.svc.CompleteGroupOnboardingWithNewProfile(rctx, tc, c.gT.ID, tenancy.BusinessContext{DisplayName: "RPL10 Replay"})
	rplWantField(t, "initial completion (new) replayed", err, string(tenancy.CodeAssociationExists))
	_, err = e.svc.CompleteGroupOnboardingWithProfile(rctx, tc, c.gT.ID, c.p2.ID)
	rplWantField(t, "initial completion (existing) replayed", err, string(tenancy.CodeAssociationExists))
	if e.state(t, w.org) != state {
		t.Error("a replayed completion changed state")
	}
	if n := e.onbCount(t, `SELECT count(*) FROM app.group_business_profiles WHERE group_id = $1::text::uuid`, c.gT.ID.String()); n != 1 || e.rplRow(t, c.gT.ID) != row0 {
		t.Errorf("association rows %d, row %s, want one row %s", n, e.rplRow(t, c.gT.ID), row0)
	}
	// The existing constraints at the raw runtime boundary: a second row for the Workspace, a cross-Organization profile.
	rt := e.rlsRuntime(t)
	org := w.org.String()
	ins := `INSERT INTO app.group_business_profiles (organization_id, group_id, business_profile_id) VALUES ($1::text::uuid, $2::text::uuid, $3::text::uuid)`
	rlsTx(t, rt, ptr(w.mgr.id.String()), &org, ptr(""), nil, func(tx pgx.Tx) {
		st, n := rlsStmt(t, tx, ins, org, c.gT.ID.String(), c.p2.ID.String())
		t.Logf("RPL-10 observed: second row for the Workspace: state=%q rows=%d", st, n)
		if st != "23505" || n != 0 {
			t.Errorf("second row for the Workspace: SQLSTATE %q rows %d, want 23505", st, n)
		}
	})
	gI := e.group(t, w.org, w.creator, "RPL10 Incomplete", fmt.Sprintf("rpl-%d", itSeq.Add(1)))
	e.withOverride(t, w.owner, w.org)
	rlsTx(t, rt, ptr(w.admin.id.String()), &org, ptr(""), nil, func(tx pgx.Tx) {
		st, n := rlsStmt(t, tx, ins, org, gI.ID.String(), w.pX.ID.String())
		t.Logf("RPL-10 observed: cross-Organization profile: state=%q rows=%d", st, n)
		if st != "23503" || n != 0 {
			t.Errorf("cross-Organization profile: SQLSTATE %q rows %d, want 23503", st, n)
		}
	})
}
