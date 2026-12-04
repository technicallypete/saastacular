//go:build integration

package access

import (
	"context"
	"crypto/rand"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"core/internal/tenancy"
)

// OS009-T1 P0 feasibility (Plan §7 steps 1-5, the A9 row and the non-personnel serialization rows), ported from the
// Beginify G120 P0 test at the binding packet source. It runs on the migrated version-27 template through the attested
// runtime login and calls the 00027 functions directly. The facade, the T1 gate, guarded status and the Go retry wrapper
// are B1; where a step names them, this test drives the database contract they call and says so. Representative scale:
// one Organization (carol org_owner, frank org_admin, bob org_member and owner of `research`, alice and dave members) and
// Groups of three members or fewer.
//
// Port deviations: the destination has no personnel table or role (D2/D3). The personnel steps, the isolated-role catalog
// rows, adrSetActive and the personnel races are not ported. The retry-exhaustion row holds the recipient's credential
// lock instead of a personnel row lock.
//
// ASSUMED SQL NAMES (Plan §3.2 contract; W1's 00026/00027 bind them): app.invitation_accept_group_address(bytea, uuid,
// uuid, bytea, text, text, text) with the six output columns below, app.rls_invitation_intent(uuid, uuid) -> (kind,
// pending), app.rls_invitation_recovery(uuid, uuid) -> (recoverable, "current"), the column
// app.enrollment_sessions.replay_invitation_id and the claim-writer role <database>_claim_writer.

// UNVERIFIED: the runtime INSERT grant on app.invitations (00015) and W1's 00027 policy branch admit exactly these
// columns for a Group address row.
const adrIssueStmt = `INSERT INTO app.invitations (id, organization_id, scope_type, scope_id, group_id, role, issuer_user_id,
  intended_address, token_digest, expires_at)
VALUES (gen_random_uuid(), $1::text::uuid, 'group', $2::text::uuid, $2::text::uuid, $3, $4::text::uuid, $5, $6::bytea, now() + interval '1 day')`

const adrAcceptStmt = `SELECT outcome, coalesce(organization_id::text, ''), coalesce(group_id::text, ''), coalesce(role, ''),
  coalesce(organization_binding_id::text, ''), coalesce(group_binding_id::text, '')
FROM app.invitation_accept_group_address($1::bytea, $2::text::uuid, $3::text::uuid, $4::bytea, $5::text, $6::text, $7::text)`

const adrIntentStmt = `SELECT coalesce(kind, ''), pending FROM app.rls_invitation_intent($1::text::uuid, $2::text::uuid)`

const adrRecoveryStmt = `SELECT recoverable, "current" FROM app.rls_invitation_recovery($1::text::uuid, $2::text::uuid)`

// adrOrgDelete is the RLS-permitted raw removal of a user's Organization binding (step 7 races).
const adrOrgDelete = `DELETE FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'organization'
  AND scope_id = $2::text::uuid`

type adrWorld struct {
	org                            tenancy.OrganizationID
	carol, frank, bob, alice, dave *itUser
	research                       tenancy.Group
}

type adrRecipient struct {
	sub  string
	id   tenancy.UserID
	addr string
}

type adrCall struct {
	hash                  []byte
	org                   tenancy.OrganizationID
	inv, token, sub, addr string
}

type adrOut struct{ outcome, org, group, role, orgBinding, groupBinding string }

// adrSnap is every table the entry could write, for one recipient, Group, invitation and credential.
type adrSnap struct {
	orgBindings, groupBindings, groupAdmins, consumed, audit, admitted, continued, restrictions int
}

// perHeld is one raw runtime transaction held open (ported from Beginify personnel_ordering_integration_test.go).
type perHeld struct {
	tx  pgx.Tx
	ctx context.Context
}

// perHold begins a runtime transaction on c in actor's Organization-only context in org; the caller commits or rolls
// back (rolled back at cleanup otherwise).
func perHold(t *testing.T, c *pgx.Conn, actor *itUser, org tenancy.OrganizationID) *perHeld {
	t.Helper()
	ctx := context.Background()
	tx, err := c.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	if err := rlsSet(ctx, tx, ptr(actor.id.String()), ptr(org.String()), ptr(""), nil); err != nil {
		t.Fatal(err)
	}
	return &perHeld{tx: tx, ctx: ctx}
}

// invHoldIdentity begins a runtime transaction on c in user's IDENTITY context (user set, no Organization or Group),
// the shape the callback entry runs in.
func invHoldIdentity(t *testing.T, c *pgx.Conn, user tenancy.UserID) *perHeld {
	t.Helper()
	ctx := context.Background()
	tx, err := c.Begin(ctx)
	if err != nil {
		t.Fatalf("begin the runtime identity transaction: %v (SQLSTATE %s)", err, pgState(err))
	}
	t.Cleanup(func() { _ = tx.Rollback(ctx) })
	if err := rlsSet(ctx, tx, ptr(user.String()), ptr(""), ptr(""), nil); err != nil {
		t.Fatalf("set the runtime identity context: %v (SQLSTATE %s)", err, pgState(err))
	}
	return &perHeld{tx: tx, ctx: ctx}
}

// invRaw runs sql as the attested superuser in the request context of actor in org (a trusted raw edit whose capture
// is attributed to actor) and commits.
func (e *itEnv) invRaw(t *testing.T, actor *itUser, org tenancy.OrganizationID, sql string, args ...any) {
	t.Helper()
	ctx := context.Background()
	tx, err := e.setupDB.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := rlsSet(ctx, tx, ptr(actor.id.String()), ptr(org.String()), ptr(""), nil); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, sql, args...); err != nil {
		t.Fatalf("trusted raw statement: %v (SQLSTATE %s, %s)", err, pgState(err), pgConstraint(err))
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
}

func (e *itEnv) adrNewWorld(t *testing.T) *adrWorld {
	t.Helper()
	w := &adrWorld{org: e.org(t, fmt.Sprintf("Address Invitations %s %d", e.canaries[0], itSeq.Add(1)))}
	w.carol, w.frank, w.bob, w.alice, w.dave = e.newUser(t), e.newUser(t), e.newUser(t), e.newUser(t), e.newUser(t)
	e.grantOrg(t, w.org, w.carol, tenancy.OrgOwner)
	e.grantOrg(t, w.org, w.frank, tenancy.OrgAdmin)
	e.bind(t, w.carol, w.org)
	for _, u := range []*itUser{w.bob, w.alice, w.dave} {
		e.grantOrg(t, w.org, u, tenancy.OrgMember)
	}
	w.research = e.group(t, w.org, w.bob, "Research", "research")
	if n := e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'group'
  AND scope_id = $2::text::uuid AND role = 'group_owner'`, w.bob.id.String(), w.research.ID.String()); n != 1 {
		t.Fatalf("fixture: bob must own research (got %d owner bindings)", n)
	}
	return w
}

// adrGroup is a fresh Group of w owned by bob (each case keeps its Group at three members or fewer).
func (e *itEnv) adrGroup(t *testing.T, w *adrWorld) tenancy.GroupID {
	t.Helper()
	slug := fmt.Sprintf("adr-%d", itSeq.Add(1))
	return e.group(t, w.org, w.bob, slug, slug).ID
}

// adrNewcomer maps a new principal to a new user with no Organization binding.
func (e *itEnv) adrNewcomer(t *testing.T) adrRecipient {
	t.Helper()
	sub, id := e.memPrincipal(t, "ADR")
	return adrRecipient{sub: sub, id: id, addr: memAddr("adr")}
}

func adrMemberOf(u *itUser) adrRecipient {
	return adrRecipient{sub: u.sub, id: u.id, addr: memAddr("adrm")}
}

// adrIssue inserts a Group-scope address invitation as issuer through the runtime login in issuer's Organization
// context (the raw RLS-permitted statement) and returns its id and token, or the refusal.
func (e *itEnv) adrIssue(t *testing.T, issuer *itUser, org tenancy.OrganizationID, g tenancy.GroupID, role, addr string) (string, string, error) {
	t.Helper()
	token, _, terr := tenancy.NewInvitationToken()
	if terr != nil {
		t.Fatal(terr)
	}
	c := e.rlsRuntime(t)
	ctx := context.Background()
	tx, err := c.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := rlsSet(ctx, tx, ptr(issuer.id.String()), ptr(org.String()), ptr(""), nil); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, adrIssueStmt, org.String(), g.String(), role, issuer.id.String(), addr, tenancy.InvitationDigest(token)); err != nil {
		return "", "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return "", "", err
	}
	var id string
	if err := e.setup.QueryRow(ctx, `SELECT id::text FROM app.invitations WHERE token_digest = $1`, tenancy.InvitationDigest(token)).Scan(&id); err != nil {
		t.Fatalf("read the issued invitation: %v", err)
	}
	return id, token, nil
}

func (e *itEnv) adrMustIssue(t *testing.T, issuer *itUser, org tenancy.OrganizationID, g tenancy.GroupID, role, addr string) (string, string) {
	t.Helper()
	id, token, err := e.adrIssue(t, issuer, org, g, role, addr)
	if err != nil {
		t.Fatalf("issue %s to %s: %v (SQLSTATE %s)", role, addr, err, pgState(err))
	}
	return id, token
}

// adrCred inserts a live enrollment credential of u in org (trusted fixture write) and returns its hash.
func (e *itEnv) adrCred(t *testing.T, org tenancy.OrganizationID, u tenancy.UserID) []byte {
	t.Helper()
	hash, csrf := make([]byte, 32), make([]byte, 32)
	if _, err := rand.Read(hash); err != nil {
		t.Fatal(err)
	}
	if _, err := rand.Read(csrf); err != nil {
		t.Fatal(err)
	}
	if _, err := e.setup.Exec(context.Background(), `INSERT INTO app.enrollment_sessions (id, user_id, organization_id, origin,
  credential_hash, csrf_token, provider_session_id, expires_at)
VALUES (gen_random_uuid(), $1::text::uuid, $2::text::uuid, 'https://app.example.test', $3, $4, $5, now() + interval '20 minutes')`,
		u.String(), org.String(), hash, csrf, fmt.Sprintf("adr-ps-%d", itSeq.Add(1))); err != nil {
		t.Fatalf("insert the credential: %v", err)
	}
	return hash
}

// adrAcceptIn calls the entry once in the held IDENTITY transaction; it takes no *testing.T (goroutine-safe).
func (e *itEnv) adrAcceptIn(h *perHeld, a adrCall) (adrOut, error) {
	var o adrOut
	err := h.tx.QueryRow(h.ctx, adrAcceptStmt, a.hash, a.org.String(), a.inv, tenancy.InvitationDigest(a.token), e.fake.Issuer, a.sub, a.addr).
		Scan(&o.outcome, &o.org, &o.group, &o.role, &o.orgBinding, &o.groupBinding)
	return o, err
}

// adrAccept runs one entry call by u in its own runtime IDENTITY transaction: committed on success, rolled back on error.
func (e *itEnv) adrAccept(t *testing.T, c *pgx.Conn, u tenancy.UserID, a adrCall) (adrOut, error) {
	t.Helper()
	h := invHoldIdentity(t, c, u)
	o, err := e.adrAcceptIn(h, a)
	if err != nil {
		if rerr := h.tx.Rollback(h.ctx); rerr != nil {
			t.Fatalf("roll back the refused entry (%v): %v", err, rerr)
		}
		return o, err
	}
	return o, h.tx.Commit(h.ctx)
}

func adrRetryable(err error) bool {
	switch pgState(err) {
	case "55P03", "40P01", "40001":
		return true
	}
	return false
}

// adrRetryBackoff is the Plan's busy-path schedule: three retries after 25, 50 and 100 ms.
var adrRetryBackoff = []time.Duration{25 * time.Millisecond, 50 * time.Millisecond, 100 * time.Millisecond}

// adrRetry is the database side of the retry contract (the Go wrapper is B1): the first attempt and up to three retries
// on 55P03/40P01/40001 after a known rollback, then acceptance_busy. It returns the outcome, the attempts and the final
// error.
func (e *itEnv) adrRetry(t *testing.T, c *pgx.Conn, u tenancy.UserID, a adrCall) (adrOut, int, error) {
	t.Helper()
	for attempt := 1; ; attempt++ {
		o, err := e.adrAccept(t, c, u, a)
		if err == nil || !adrRetryable(err) {
			return o, attempt, err
		}
		if attempt > len(adrRetryBackoff) {
			return adrOut{outcome: "acceptance_busy"}, attempt, nil
		}
		time.Sleep(adrRetryBackoff[attempt-1])
	}
}

func (e *itEnv) adrSnapOf(t *testing.T, w *adrWorld, u tenancy.UserID, g tenancy.GroupID, inv string, hash []byte) adrSnap {
	t.Helper()
	var s adrSnap
	s.orgBindings = e.memOrgBindings(t, w.org, u)
	s.groupBindings = e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid
  AND scope_type = 'group' AND scope_id = $2::text::uuid`, u.String(), g.String())
	s.groupAdmins = e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid
  AND scope_type = 'group' AND scope_id = $2::text::uuid AND role = 'group_admin'`, u.String(), g.String())
	s.consumed = e.memCount(t, `SELECT count(*) FROM app.invitations WHERE id = $1::text::uuid AND consumed_at IS NOT NULL`, inv)
	s.audit = e.memCount(t, `SELECT count(*) FROM audit.events WHERE organization_id = $1::text::uuid`, w.org.String())
	s.admitted = e.memCount(t, `SELECT count(*) FROM app.enrollment_sessions WHERE credential_hash = $1 AND admitted_at IS NOT NULL`, hash)
	s.continued = e.memCount(t, `SELECT count(*) FROM app.enrollment_sessions WHERE credential_hash = $1
  AND replay_invitation_id IS NOT NULL`, hash)
	s.restrictions = e.memCount(t, `SELECT count(*) FROM app.enrollment_restrictions WHERE organization_id = $1::text::uuid
  AND user_id = $2::text::uuid AND lifted_at IS NULL`, w.org.String(), u.String())
	return s
}

// adrTrusted runs one trusted fixture write as the setup superuser with triggers off (a clock move the lifecycle
// triggers would otherwise refuse); never an assertion subject.
func (e *itEnv) adrTrusted(t *testing.T, sql string, args ...any) {
	t.Helper()
	ctx := context.Background()
	tx, err := e.setupDB.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// UNVERIFIED: replica mode is the least invasive way to move expires_at past the invitation key-immutability trigger.
	if _, err := tx.Exec(ctx, `SET LOCAL session_replication_role = replica`); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, sql, args...); err != nil {
		t.Fatalf("trusted fixture write: %v (SQLSTATE %s)", err, pgState(err))
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
}

func (e *itEnv) adrExpire(t *testing.T, inv string) {
	t.Helper()
	e.adrTrusted(t, `UPDATE app.invitations SET created_at = least(created_at, now() - interval '1 hour'),
  expires_at = now() - interval '1 second' WHERE id = $1::text::uuid`, inv)
}

// adrMode sets org's enrollment mode (00016: invite_only, request_access, open). The constraint
// organizations_open_requires_resolved_history (00016) requires a resolved enrollment history for open, so the fixture
// records one when it is missing.
// UNVERIFIED: no 00016 trigger refuses this direct setup write of enrollment_history_resolved_at.
func (e *itEnv) adrMode(t *testing.T, org tenancy.OrganizationID, mode string) {
	t.Helper()
	if _, err := e.setup.Exec(context.Background(), `UPDATE app.organizations SET enrollment_mode = $2,
  enrollment_history_resolved_at = CASE WHEN $2 = 'open' THEN coalesce(enrollment_history_resolved_at, now())
    ELSE enrollment_history_resolved_at END
WHERE id = $1::text::uuid`, org.String(), mode); err != nil {
		t.Fatalf("set enrollment mode %s: %v (SQLSTATE %s)", mode, err, pgState(err))
	}
}

// adrJoin issues a role invitation of g to r and accepts it in a committed transaction; it returns the invitation and
// token.
func (e *itEnv) adrJoin(t *testing.T, c *pgx.Conn, w *adrWorld, g tenancy.GroupID, r adrRecipient, role string) (string, string) {
	t.Helper()
	inv, tok := e.adrMustIssue(t, w.bob, w.org, g, role, r.addr)
	out, err := e.adrAccept(t, c, r.id, adrCall{hash: e.adrCred(t, w.org, r.id), org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
	if err != nil || (out.outcome != "joined" && out.outcome != "upgraded") {
		t.Fatalf("fixture acceptance: %+v, %v (SQLSTATE %s)", out, err, pgState(err))
	}
	return inv, tok
}

func (e *itEnv) adrRecovery(t *testing.T, c *pgx.Conn, u tenancy.UserID, inv string, org tenancy.OrganizationID) (bool, bool) {
	t.Helper()
	h := invHoldIdentity(t, c, u)
	defer func() { _ = h.tx.Rollback(h.ctx) }()
	var rec, cur bool
	if err := h.tx.QueryRow(h.ctx, adrRecoveryStmt, inv, org.String()).Scan(&rec, &cur); err != nil {
		t.Fatalf("recovery reader: %v (SQLSTATE %s)", err, pgState(err))
	}
	return rec, cur
}

// adrFullStmt is the full snapshot: row counts and content hashes of every table an entry or its retry could write. All
// role bindings; the Organization's invitations (their pending state included); the recipient's credentials with their
// proof and continuation columns; the recipient's restriction rows; the Organization's audit events and the global audit
// count.
const adrFullStmt = `SELECT concat_ws(' | ',
  (SELECT count(*) || ':' || coalesce(md5(string_agg(b::text, ',' ORDER BY b.id)), '') FROM app.role_bindings b),
  (SELECT count(*) || ':' || coalesce(md5(string_agg(i::text, ',' ORDER BY i.id)), '') FROM app.invitations i
     WHERE i.organization_id = $1::text::uuid),
  (SELECT count(*) || ':' || coalesce(md5(string_agg(concat_ws(',', s.id, s.admitted_at, s.admitted_binding_id, s.replay_invitation_id,
     s.revoked_at), ';' ORDER BY s.id)), '') FROM app.enrollment_sessions s WHERE s.user_id = $2::text::uuid),
  (SELECT count(*) || ':' || coalesce(md5(string_agg(r::text, ',' ORDER BY r::text)), '') FROM app.enrollment_restrictions r
     WHERE r.organization_id = $1::text::uuid AND r.user_id = $2::text::uuid),
  (SELECT count(*) || ':' || coalesce(md5(string_agg(a::text, ',' ORDER BY a::text)), '') FROM audit.events a
     WHERE a.organization_id = $1::text::uuid),
  (SELECT count(*) FROM audit.events))`

func (e *itEnv) adrFull(t *testing.T, org tenancy.OrganizationID, u tenancy.UserID) string {
	t.Helper()
	var s string
	if err := e.setup.QueryRow(context.Background(), adrFullStmt, org.String(), u.String()).Scan(&s); err != nil {
		t.Fatalf("full snapshot: %v (SQLSTATE %s)", err, pgState(err))
	}
	return s
}

func adrWantFull(t *testing.T, what, got, want string) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: full snapshot changed:\n got %s\nwant %s", what, got, want)
	}
}

func adrWant(t *testing.T, what string, got, want adrSnap) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: tables %+v, want %+v", what, got, want)
	}
}

func adrWantErr(t *testing.T, what string, err error, state, text string) {
	t.Helper()
	if err == nil || pgState(err) != state || !strings.Contains(err.Error(), text) {
		t.Fatalf("%s: %v (SQLSTATE %s), want %s %s", what, err, pgState(err), state, text)
	}
}

// adrWaitPast waits in database time until inv's deadline has passed.
func (e *itEnv) adrWaitPast(t *testing.T, inv string) {
	t.Helper()
	for i := 0; ; i++ {
		var past bool
		if err := e.setup.QueryRow(context.Background(), `SELECT clock_timestamp() > expires_at FROM app.invitations WHERE id = $1::text::uuid`, inv).Scan(&past); err != nil {
			t.Fatal(err)
		}
		if past {
			return
		}
		if i == 60 {
			t.Fatalf("the deadline never passed in database time")
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func TestAddressInvitationFeasibility(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	c := e.rlsRuntime(t)

	// Step 1 (A2, new policy branch): a Workspace-only manager inserts the address shape; a plain member cannot.
	t.Run("step1_workspace_manager_inserts_address_row", func(t *testing.T) {
		addr := memAddr("adr1")
		inv, _ := e.adrMustIssue(t, w.bob, w.org, w.research.ID, "group_member", addr)
		if n := e.memCount(t, `SELECT count(*) FROM app.invitations WHERE id = $1::text::uuid AND scope_type = 'group'
  AND intended_user_id IS NULL AND intended_address = $2 AND consumed_at IS NULL`, inv, addr); n != 1 {
			t.Fatalf("address row shape: %d rows", n)
		}
		if _, _, err := e.adrIssue(t, w.alice, w.org, w.research.ID, "group_member", memAddr("adr1x")); pgState(err) != "42501" {
			t.Fatalf("a member with no Group role inserted an address row: %v", err)
		}
	})

	// Step 2 (A3): an Agency admin with the override on and no Group role is refused by RLS.
	t.Run("step2_agency_admin_with_override_refused", func(t *testing.T) {
		off := e.withOverride(t, w.carol, w.org)
		defer off()
		if _, _, err := e.adrIssue(t, w.frank, w.org, w.research.ID, "group_member", memAddr("adr2")); pgState(err) != "42501" {
			t.Fatalf("frank inserted an address row under the override: %v", err)
		}
	})

	// Step 3 (A1): a newcomer in invite_only; discriminator then one entry call in one IDENTITY transaction.
	t.Run("step3_newcomer_invite_only_one_transaction", func(t *testing.T) {
		e.adrMode(t, w.org, "invite_only")
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		hash := e.adrCred(t, w.org, r.id)
		before := e.adrSnapOf(t, w, r.id, g, inv, hash)
		h := invHoldIdentity(t, c, r.id)
		var kind string
		var pending bool
		if err := h.tx.QueryRow(h.ctx, adrIntentStmt, inv, w.org.String()).Scan(&kind, &pending); err != nil || kind != "group_address" || !pending {
			t.Fatalf("discriminator: %q %v %v", kind, pending, err)
		}
		out, err := e.adrAcceptIn(h, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
		if err != nil || out.outcome != "joined" || out.orgBinding == "" || out.groupBinding == "" || out.role != "group_member" {
			t.Fatalf("entry: %+v %v (SQLSTATE %s)", out, err, pgState(err))
		}
		if err := h.tx.Commit(h.ctx); err != nil {
			t.Fatal(err)
		}
		after := e.adrSnapOf(t, w, r.id, g, inv, hash)
		if after.orgBindings != 1 || after.groupBindings != 1 || after.consumed != 1 || after.admitted != 1 || after.continued != 0 ||
			after.audit <= before.audit {
			t.Fatalf("after acceptance: %+v (before %+v)", after, before)
		}
		if n := e.memCount(t, `SELECT count(*) FROM app.enrollment_sessions WHERE credential_hash = $1 AND admitted_binding_id::text = $2`,
			hash, out.orgBinding); n != 1 {
			t.Fatalf("the T2 proof must carry the Organization binding")
		}
		// UNVERIFIED (measured here): the binding-insert audit triggers record both grants in IDENTITY context.
		if n := e.memCount(t, `SELECT count(*) FROM audit.events WHERE action = 'membership.granted' AND resource_id::text IN ($1, $2)`,
			out.orgBinding, out.groupBinding); n != 2 {
			t.Fatalf("membership.granted rows: %d, want 2", n)
		}
		if n := e.memCount(t, `SELECT count(*) FROM audit.events WHERE action = 'invitation.consumed' AND resource_id::text = $1`, inv); n != 1 {
			t.Fatalf("invitation.consumed rows: %d, want 1", n)
		}
		var kind2 string
		var pending2 bool
		if err := e.setup.QueryRow(context.Background(), adrIntentStmt, inv, w.org.String()).Scan(&kind2, &pending2); err != nil ||
			kind2 != "group_address" || pending2 {
			t.Fatalf("discriminator after consumption: %q %v %v", kind2, pending2, err)
		}
	})

	// Step 4 (A6): a current Organization member gains one Group binding; the Organization role is unchanged.
	t.Run("step4_existing_member_one_group_binding", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := adrMemberOf(w.alice)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		hash := e.adrCred(t, w.org, r.id)
		out, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
		if err != nil || out.outcome != "joined" {
			t.Fatalf("entry: %+v %v", out, err)
		}
		s := e.adrSnapOf(t, w, r.id, g, inv, hash)
		if s.orgBindings != 1 || s.groupBindings != 1 || s.consumed != 1 || s.admitted != 1 {
			t.Fatalf("after acceptance: %+v", s)
		}
		if n := e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'organization'
  AND scope_id = $2::text::uuid AND role = 'org_member' AND id::text = $3`, r.id.String(), w.org.String(), out.orgBinding); n != 1 {
			t.Fatalf("the existing org_member binding must be returned unchanged")
		}
	})

	// A9: a T1 enrollment session that the runtime itself writes for a current Organization member, through the
	// unchanged enrollment_sessions_insert policy (00016:607-608, IDENTITY shape), is accepted and admitted.
	// UNVERIFIED: the runtime INSERT grant (00016) covers exactly these nine columns.
	t.Run("a9_member_t1_session_accepted_and_admitted", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := adrMemberOf(w.dave)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		hash := make([]byte, 32)
		if _, err := rand.Read(hash); err != nil {
			t.Fatal(err)
		}
		// The runtime write must commit: rlsTx and rlsStmt's savepoint always roll back, so it runs as a plain statement in
		// its own runtime transaction, committed.
		ctx := context.Background()
		tx, err := e.rlsRuntime(t).Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if err := rlsSet(ctx, tx, ptr(r.id.String()), ptr(""), ptr(""), nil); err != nil {
			t.Fatal(err)
		}
		if tag, err := tx.Exec(ctx, `INSERT INTO app.enrollment_sessions (id, user_id, organization_id, origin, credential_hash, csrf_token,
  provider_session_id, created_at, expires_at) VALUES (gen_random_uuid(), $1::text::uuid, $2::text::uuid, 'https://app.example.test',
  $3, $3, $4, now(), now() + interval '20 minutes')`, r.id.String(), w.org.String(), hash, fmt.Sprintf("adr-a9-%d", itSeq.Add(1))); err != nil || tag.RowsAffected() != 1 {
			t.Fatalf("the runtime T1 write for a current member: %v (SQLSTATE %s)", err, pgState(err))
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatalf("commit the runtime T1 write: %v (SQLSTATE %s)", err, pgState(err))
		}
		out, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
		if err != nil || out.outcome != "joined" || out.groupBinding == "" {
			t.Fatalf("entry with the member's T1 session: %+v %v (SQLSTATE %s)", out, err, pgState(err))
		}
		if s := e.adrSnapOf(t, w, r.id, g, inv, hash); s.orgBindings != 1 || s.groupBindings != 1 || s.consumed != 1 || s.admitted != 1 {
			t.Fatalf("after acceptance: %+v", s)
		}
	})

	// Step 5: the single authority boundary as a raw permitted caller.
	t.Run("step5a_forced_failure_before_commit_persists_nothing", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		hash := e.adrCred(t, w.org, r.id)
		before := e.adrSnapOf(t, w, r.id, g, inv, hash)
		h := invHoldIdentity(t, c, r.id)
		if out, err := e.adrAcceptIn(h, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr}); err != nil || out.outcome != "joined" {
			t.Fatalf("entry: %+v %v", out, err)
		}
		if err := h.tx.Rollback(h.ctx); err != nil {
			t.Fatal(err)
		}
		adrWant(t, "after the forced failure", e.adrSnapOf(t, w, r.id, g, inv, hash), before)
	})

	t.Run("step5b_unlifted_restriction_first_and_on_replay", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv1, tok1 := e.adrJoin(t, c, w, g, r, "group_member")
		e.invRaw(t, w.carol, w.org, `DELETE FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'group'`, r.id.String())
		e.invRaw(t, w.carol, w.org, `DELETE FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'organization'`, r.id.String())
		inv2, tok2 := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		hash := e.adrCred(t, w.org, r.id)
		before := e.adrSnapOf(t, w, r.id, g, inv2, hash)
		if before.restrictions < 1 {
			t.Fatalf("the Agency removal must record an unlifted restriction: %+v", before)
		}
		_, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv2, token: tok2, sub: r.sub, addr: r.addr})
		adrWantErr(t, "pending after Agency removal", err, "P0001", "enrollment_restricted")
		adrWant(t, "after the pending refusal", e.adrSnapOf(t, w, r.id, g, inv2, hash), before)
		_, err = e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv1, token: tok1, sub: r.sub, addr: r.addr})
		adrWantErr(t, "consumed replay after Agency removal", err, "P0001", "enrollment_restricted")
		adrWant(t, "after the replay refusal", e.adrSnapOf(t, w, r.id, g, inv2, hash), before)
	})

	t.Run("step5c_replay_current_fresh_credential", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv, tok := e.adrJoin(t, c, w, g, r, "group_member")
		hash := e.adrCred(t, w.org, r.id)
		before := e.adrSnapOf(t, w, r.id, g, inv, hash)
		out, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
		if err != nil || out.outcome != "replay_current" || out.groupBinding == "" {
			t.Fatalf("replay: %+v %v", out, err)
		}
		want := before
		want.continued = 1
		adrWant(t, "after replay_current", e.adrSnapOf(t, w, r.id, g, inv, hash), want)
	})

	t.Run("step5d_replay_not_current_after_workspace_removal", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv, tok := e.adrJoin(t, c, w, g, r, "group_member")
		e.invRaw(t, w.carol, w.org, `DELETE FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'group'`, r.id.String())
		hash := e.adrCred(t, w.org, r.id)
		before := e.adrSnapOf(t, w, r.id, g, inv, hash)
		out, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
		if err != nil || out != (adrOut{outcome: "replay_not_current"}) {
			t.Fatalf("replay: %+v %v", out, err)
		}
		want := before
		want.continued = 1
		adrWant(t, "after replay_not_current", e.adrSnapOf(t, w, r.id, g, inv, hash), want)
	})

	t.Run("step5e_pending_mismatches_write_nothing", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		hash := e.adrCred(t, w.org, r.id)
		other := e.adrCred(t, w.org, w.alice.id)
		before := e.adrSnapOf(t, w, r.id, g, inv, hash)
		good := adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr}
		for _, tc := range []struct {
			name string
			call adrCall
			want string
		}{
			{"wrong_address", adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: memAddr("adrx")}, "not_found"},
			{"wrong_principal", adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: w.alice.sub, addr: r.addr}, "not_found"},
			{"wrong_digest", adrCall{hash: hash, org: w.org, inv: inv, token: tok + "x", sub: r.sub, addr: r.addr}, "not_found"},
			{"another_users_credential", adrCall{hash: other, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr}, "enrollment_expired"},
		} {
			out, err := e.adrAccept(t, c, r.id, tc.call)
			if err != nil || out != (adrOut{outcome: tc.want}) {
				t.Fatalf("%s: %+v %v", tc.name, out, err)
			}
			adrWant(t, tc.name, e.adrSnapOf(t, w, r.id, g, inv, hash), before)
		}
		if out, err := e.adrAccept(t, c, r.id, good); err != nil || out.outcome != "joined" {
			t.Fatalf("the exact intent must still be accepted afterwards: %+v %v", out, err)
		}
	})

	t.Run("step5e2_original_consumer_wrong_token_or_address", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv, tok := e.adrJoin(t, c, w, g, r, "group_member")
		hash := e.adrCred(t, w.org, r.id)
		before := e.adrSnapOf(t, w, r.id, g, inv, hash)
		for name, call := range map[string]adrCall{
			"wrong_token":   {hash: hash, org: w.org, inv: inv, token: tok + "x", sub: r.sub, addr: r.addr},
			"wrong_address": {hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: memAddr("adrx")},
		} {
			out, err := e.adrAccept(t, c, r.id, call)
			if err != nil || out != (adrOut{outcome: "not_found"}) {
				t.Fatalf("%s: %+v %v", name, out, err)
			}
			adrWant(t, name+" (no continuation)", e.adrSnapOf(t, w, r.id, g, inv, hash), before)
		}
		// The guarded-status assertion (no invitation object) is the B1 facade's; the database holds no continuation.
	})

	t.Run("step5e3_runtime_cannot_write_the_continuation", func(t *testing.T) {
		r := e.adrNewcomer(t)
		hash := e.adrCred(t, w.org, r.id)
		// The unbound user's own credential written by the runtime itself through the runtime-granted INSERT columns, in
		// the IDENTITY shape the insert policy requires. It succeeds and carries no proof; the continuation column can then
		// be neither updated nor inserted by the runtime.
		self := make([]byte, 32)
		if _, err := rand.Read(self); err != nil {
			t.Fatal(err)
		}
		rlsTx(t, e.rlsRuntime(t), ptr(r.id.String()), ptr(""), ptr(""), nil, func(tx pgx.Tx) {
			ctx := context.Background()
			if _, err := tx.Exec(ctx, `INSERT INTO app.enrollment_sessions (id, user_id, organization_id, origin, credential_hash, csrf_token,
  provider_session_id, created_at, expires_at) VALUES (gen_random_uuid(), $1::text::uuid, $2::text::uuid, 'https://app.example.test',
  $3, $3, $4, now(), now() + interval '1 minute')`, r.id.String(), w.org.String(), self, fmt.Sprintf("adr-self-%d", itSeq.Add(1))); err != nil {
				t.Fatalf("runtime self-insert of the granted columns: %v (SQLSTATE %s)", err, pgState(err))
			}
			if st, n := rlsStmt(t, tx, `SELECT 1 FROM app.enrollment_sessions WHERE credential_hash = $1 AND user_id = $2::text::uuid
  AND admitted_at IS NULL AND admitted_binding_id IS NULL AND replay_invitation_id IS NULL`, self, r.id.String()); st != "" || n != 1 {
				t.Fatalf("the self-inserted credential must be visible and carry no proof: %q %d", st, n)
			}
			for _, cred := range [][]byte{self, hash} {
				if st, _ := rlsStmt(t, tx, `UPDATE app.enrollment_sessions SET replay_invitation_id = gen_random_uuid() WHERE credential_hash = $1`, cred); st != "42501" {
					t.Fatalf("runtime UPDATE of replay_invitation_id: %q", st)
				}
			}
			if st, _ := rlsStmt(t, tx, `INSERT INTO app.enrollment_sessions (id, user_id, organization_id, origin, credential_hash, csrf_token,
  provider_session_id, expires_at, replay_invitation_id) VALUES (gen_random_uuid(), $1::text::uuid, $2::text::uuid, 'x', $3, $3, 'x',
  now() + interval '1 minute', gen_random_uuid())`, r.id.String(), w.org.String(), hash); st != "42501" {
				t.Fatalf("runtime INSERT of replay_invitation_id: %q", st)
			}
		})
		if n := e.memCount(t, `SELECT count(*) FROM app.enrollment_sessions WHERE credential_hash = $1 AND replay_invitation_id IS NULL`, hash); n != 1 {
			t.Fatalf("a new credential must carry no continuation")
		}
	})

	t.Run("step5f_catalog_grants", func(t *testing.T) {
		rt := e.cfg.RuntimeRole()
		if n := e.memCount(t, `SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'app'::regnamespace
  AND p.proname IN ('invitation_accept_group_address', 'rls_invitation_intent', 'rls_invitation_recovery')
  AND has_function_privilege($1::text::name, p.oid, 'EXECUTE')`, rt); n != 3 {
			t.Fatalf("runtime EXECUTE on the 00027 functions: %d, want exactly the entry and the two readers", n)
		}
		// The claim writer is <database>_claim_writer (W1, 00027).
		if n := e.memCount(t, `SELECT count(*) FROM pg_attribute a WHERE a.attrelid = 'app.enrollment_sessions'::regclass AND a.attnum > 0
  AND NOT a.attisdropped AND has_column_privilege($1::text::name, a.attrelid, a.attnum, 'UPDATE')`, e.cfg.Database+"_claim_writer"); n != 3 {
			t.Fatalf("claim-writer UPDATE columns on enrollment_sessions: %d, want admitted_at, admitted_binding_id, replay_invitation_id", n)
		}
		if n := e.memCount(t, `SELECT (has_column_privilege($1::text::name, 'app.enrollment_sessions', 'replay_invitation_id', 'UPDATE')
  OR has_column_privilege($1::text::name, 'app.enrollment_sessions', 'replay_invitation_id', 'INSERT'))::int`, rt); n != 0 {
			t.Fatalf("the runtime holds a privilege on replay_invitation_id")
		}
	})

	// Step 6 (non-personnel half): an Organization member joins at group_member and a second link upgrades the binding.
	t.Run("step6_member_upgrade_to_group_admin", func(t *testing.T) {
		g := e.adrGroup(t, w)
		dave := adrMemberOf(w.dave)
		e.adrJoin(t, c, w, g, dave, "group_member")
		dave.addr = memAddr("adrm")
		e.adrJoin(t, c, w, g, dave, "group_admin")
		if n := e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_id = $2::text::uuid
  AND role = 'group_admin'`, w.dave.id.String(), g.String()); n != 1 {
			t.Fatalf("upgrade: %d admin bindings", n)
		}
	})

	// Step 7: serialization. A NOWAIT conflict or a lock_timeout is 55P03 with nothing written.
	t.Run("step7_c4_org_binding_delete_first_zero_write", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		e.adrJoin(t, c, w, g, r, "group_member")
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_admin", r.addr)
		hash := e.adrCred(t, w.org, r.id)
		ca := e.rlsRuntime(t)
		a := perHold(t, ca, w.carol, w.org)
		if _, err := a.tx.Exec(a.ctx, adrOrgDelete, r.id.String(), w.org.String()); err != nil {
			t.Fatalf("raw Organization binding DELETE: %v (SQLSTATE %s)", err, pgState(err))
		}
		before, full := e.adrSnapOf(t, w, r.id, g, inv, hash), e.adrFull(t, w.org, r.id)
		call := adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr}
		_, err := e.adrAccept(t, c, r.id, call)
		if pgState(err) != "55P03" {
			t.Fatalf("entry against a held Organization binding DELETE: %v (SQLSTATE %s), want 55P03", err, pgState(err))
		}
		adrWant(t, "after the 55P03", e.adrSnapOf(t, w, r.id, g, inv, hash), before)
		adrWantFull(t, "after the 55P03", e.adrFull(t, w.org, r.id), full)
		if err := a.tx.Commit(a.ctx); err != nil {
			t.Fatalf("the DELETE must complete without a deadlock: %v (SQLSTATE %s)", err, pgState(err))
		}
		_, _, err = e.adrRetry(t, c, r.id, call)
		adrWantErr(t, "retry after Agency removal", err, "P0001", "enrollment_restricted")
		if s := e.adrSnapOf(t, w, r.id, g, inv, hash); s.consumed != 0 || s.orgBindings != 0 {
			t.Fatalf("the invitation must stay pending: %+v", s)
		}
	})

	t.Run("step7_org_binding_delete_after_entry", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		e.adrJoin(t, c, w, g, r, "group_member")
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_admin", r.addr)
		hash := e.adrCred(t, w.org, r.id)
		h := invHoldIdentity(t, c, r.id)
		if out, err := e.adrAcceptIn(h, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr}); err != nil || out.outcome != "upgraded" {
			t.Fatalf("entry: %+v %v", out, err)
		}
		a := perHold(t, e.rlsRuntime(t), w.carol, w.org)
		done := make(chan error, 1)
		go func() {
			_, err := a.tx.Exec(a.ctx, adrOrgDelete, r.id.String(), w.org.String())
			done <- err
		}()
		time.Sleep(300 * time.Millisecond)
		if err := h.tx.Commit(h.ctx); err != nil {
			t.Fatalf("the entry must commit (never a deadlock victim): %v (SQLSTATE %s)", err, pgState(err))
		}
		if err := <-done; err != nil {
			t.Fatalf("the DELETE after the entry: %v (SQLSTATE %s)", err, pgState(err))
		}
		if err := a.tx.Commit(a.ctx); err != nil {
			t.Fatal(err)
		}
		if s := e.adrSnapOf(t, w, r.id, g, inv, hash); s.consumed != 1 || s.orgBindings != 0 || s.restrictions < 1 {
			t.Fatalf("after the serialized removal: %+v", s)
		}
	})

	t.Run("step7_write_phase_conflict_two_invitations_no_binding", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv1, tok1 := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		inv2, tok2 := e.adrMustIssue(t, w.bob, w.org, g, "group_admin", r.addr)
		hash1, hash2 := e.adrCred(t, w.org, r.id), e.adrCred(t, w.org, r.id)
		x := invHoldIdentity(t, c, r.id)
		if out, err := e.adrAcceptIn(x, adrCall{hash: hash1, org: w.org, inv: inv1, token: tok1, sub: r.sub, addr: r.addr}); err != nil || out.outcome != "joined" {
			t.Fatalf("first entry: %+v %v", out, err)
		}
		cy := e.rlsRuntime(t)
		call2 := adrCall{hash: hash2, org: w.org, inv: inv2, token: tok2, sub: r.sub, addr: r.addr}
		// The first entry is still uncommitted, so both snapshots see neither entry's writes; any difference is a write of
		// the second.
		before2, full := e.adrSnapOf(t, w, r.id, g, inv2, hash2), e.adrFull(t, w.org, r.id)
		_, err := e.adrAccept(t, cy, r.id, call2)
		if pgState(err) != "55P03" {
			t.Fatalf("second entry during the first's uncommitted insert: %v (SQLSTATE %s), want 55P03", err, pgState(err))
		}
		adrWant(t, "after the second entry's 55P03", e.adrSnapOf(t, w, r.id, g, inv2, hash2), before2)
		adrWantFull(t, "after the second entry's 55P03", e.adrFull(t, w.org, r.id), full)
		if err := x.tx.Commit(x.ctx); err != nil {
			t.Fatalf("the first entry must commit (never a deadlock victim): %v (SQLSTATE %s)", err, pgState(err))
		}
		out, _, err := e.adrRetry(t, cy, r.id, call2)
		if err != nil || out.outcome != "upgraded" || out.role != "group_admin" {
			t.Fatalf("retry: %+v %v", out, err)
		}
		s1, s2 := e.adrSnapOf(t, w, r.id, g, inv1, hash1), e.adrSnapOf(t, w, r.id, g, inv2, hash2)
		if s2.groupBindings != 1 || s2.groupAdmins != 1 || s1.consumed != 1 || s2.consumed != 1 || s2.orgBindings != 1 {
			t.Fatalf("two invitations must end in one binding at the higher role, both consumed: %+v %+v", s1, s2)
		}
	})

	// Port deviation: Beginify held dave's personnel row; the destination holds the recipient's credential row. 00027 keeps
	// Beginify 00057's order (bindings, then the invitation, then the credential at step 7 FOR UPDATE NOWAIT, then the
	// restrictions; every lock NOWAIT under lock_timeout 500ms), so the held credential row answers 55P03 at step 7.
	t.Run("step7_retry_exhaustion_acceptance_busy", func(t *testing.T) {
		g := e.adrGroup(t, w)
		dave := adrMemberOf(w.dave)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", dave.addr)
		hash := e.adrCred(t, w.org, dave.id)
		ctx := context.Background()
		hold, err := e.setupDB.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = hold.Rollback(ctx) }()
		if _, err := hold.Exec(ctx, `SELECT 1 FROM app.enrollment_sessions WHERE credential_hash = $1 FOR UPDATE`, hash); err != nil {
			t.Fatal(err)
		}
		before := e.adrSnapOf(t, w, dave.id, g, inv, hash)
		out, attempts, err := e.adrRetry(t, c, dave.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: dave.sub, addr: dave.addr})
		if err != nil || out.outcome != "acceptance_busy" || attempts != 4 {
			t.Fatalf("exhaustion: %+v %v after %d attempts", out, err, attempts)
		}
		adrWant(t, "after acceptance_busy", e.adrSnapOf(t, w, dave.id, g, inv, hash), before)
	})

	t.Run("step7_issuer_demotion", func(t *testing.T) {
		g := e.adrGroup(t, w)
		e.grantGroup(t, w.org, g, w.frank, tenancy.GroupAdmin)
		r := e.adrNewcomer(t)
		inv, tok := e.adrMustIssue(t, w.frank, w.org, g, "group_member", r.addr)
		e.invRaw(t, w.carol, w.org, `UPDATE app.role_bindings SET role = 'group_member' WHERE subject_user_id = $1::text::uuid
  AND scope_type = 'group' AND scope_id = $2::text::uuid`, w.frank.id.String(), g.String())
		hash := e.adrCred(t, w.org, r.id)
		before := e.adrSnapOf(t, w, r.id, g, inv, hash)
		_, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
		adrWantErr(t, "issuer demoted", err, "23000", "issuer_authority_lost")
		adrWant(t, "after issuer demotion", e.adrSnapOf(t, w, r.id, g, inv, hash), before)
	})

	t.Run("step7_revocation", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		a := perHold(t, e.rlsRuntime(t), w.bob, w.org)
		if _, err := a.tx.Exec(a.ctx, `UPDATE app.invitations SET revoked_at = now() WHERE id = $1::text::uuid`, inv); err != nil {
			t.Fatalf("revoke: %v (SQLSTATE %s)", err, pgState(err))
		}
		if err := a.tx.Commit(a.ctx); err != nil {
			t.Fatal(err)
		}
		hash := e.adrCred(t, w.org, r.id)
		before := e.adrSnapOf(t, w, r.id, g, inv, hash)
		out, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
		if err != nil || out != (adrOut{outcome: "not_found"}) {
			t.Fatalf("revoked: %+v %v", out, err)
		}
		adrWant(t, "after the revoked refusal", e.adrSnapOf(t, w, r.id, g, inv, hash), before)
	})

	// Recovery, the link's own deadline and the status continuation.
	t.Run("replay_before_deadline_sets_continuation", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := e.adrNewcomer(t)
		inv, tok := e.adrJoin(t, c, w, g, r, "group_member")
		if rec, cur := e.adrRecovery(t, c, r.id, inv, w.org); !rec || !cur {
			t.Fatalf("recovery before the deadline: %v %v", rec, cur)
		}
		hash := e.adrCred(t, w.org, r.id)
		out, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
		if err != nil || out.outcome != "replay_current" {
			t.Fatalf("replay: %+v %v", out, err)
		}
		if s := e.adrSnapOf(t, w, r.id, g, inv, hash); s.continued != 1 || s.admitted != 0 || s.groupBindings != 1 {
			t.Fatalf("after replay: %+v", s)
		}
		if rec, cur := e.adrRecovery(t, c, w.alice.id, inv, w.org); rec || cur {
			t.Fatalf("another mapped user reads recovery: %v %v", rec, cur)
		}
	})

	for _, mode := range []string{"open", "request_access", "invite_only"} {
		t.Run("replay_after_deadline_refused_no_continuation/"+mode, func(t *testing.T) {
			e.adrMode(t, w.org, mode)
			g := e.adrGroup(t, w)
			r := e.adrNewcomer(t)
			inv, tok := e.adrJoin(t, c, w, g, r, "group_member")
			e.adrExpire(t, inv)
			hash := e.adrCred(t, w.org, r.id)
			before := e.adrSnapOf(t, w, r.id, g, inv, hash)
			out, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr})
			if err != nil || out != (adrOut{outcome: "enrollment_expired"}) {
				t.Fatalf("after the deadline: %+v %v", out, err)
			}
			adrWant(t, "after the deadline", e.adrSnapOf(t, w, r.id, g, inv, hash), before)
			if rec, _ := e.adrRecovery(t, c, r.id, inv, w.org); rec {
				t.Fatalf("recoverable after the deadline")
			}
		})
	}
	e.adrMode(t, w.org, "invite_only")

	t.Run("replay_expires_between_t1_and_t2_refused_no_continuation", func(t *testing.T) {
		// recoverableReplay is a consumed link of a new recipient that T1 finds recoverable, with a fresh credential.
		recoverableReplay := func(t *testing.T) (tenancy.GroupID, adrRecipient, string, []byte, adrCall) {
			t.Helper()
			g := e.adrGroup(t, w)
			r := e.adrNewcomer(t)
			inv, tok := e.adrJoin(t, c, w, g, r, "group_member")
			if rec, _ := e.adrRecovery(t, c, r.id, inv, w.org); !rec {
				t.Fatalf("T1 must find the link recoverable")
			}
			hash := e.adrCred(t, w.org, r.id)
			return g, r, inv, hash, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr}
		}

		t.Run("expired_before_t2", func(t *testing.T) {
			g, r, inv, hash, call := recoverableReplay(t)
			e.adrExpire(t, inv)
			before, full := e.adrSnapOf(t, w, r.id, g, inv, hash), e.adrFull(t, w.org, r.id)
			out, err := e.adrAccept(t, c, r.id, call)
			if err != nil || out != (adrOut{outcome: "enrollment_expired"}) {
				t.Fatalf("T2 after the deadline: %+v %v", out, err)
			}
			adrWant(t, "T2 after the deadline", e.adrSnapOf(t, w, r.id, g, inv, hash), before)
			adrWantFull(t, "T2 after the deadline", e.adrFull(t, w.org, r.id), full)
		})

		// A lock held across the link's deadline: the entry's NOWAIT meets the held credential lock (55P03, zero write);
		// the deadline then passes in database time; the next attempt refuses enrollment_expired with zero write.
		t.Run("lock_held_across_deadline", func(t *testing.T) {
			g, r, inv, hash, call := recoverableReplay(t)
			e.adrTrusted(t, `UPDATE app.invitations SET expires_at = now() + interval '1 second' WHERE id = $1::text::uuid`, inv)
			before, full := e.adrSnapOf(t, w, r.id, g, inv, hash), e.adrFull(t, w.org, r.id)
			ctx := context.Background()
			hold, err := e.setupDB.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = hold.Rollback(ctx) }()
			if _, err := hold.Exec(ctx, `SELECT 1 FROM app.enrollment_sessions WHERE credential_hash = $1 FOR UPDATE`, hash); err != nil {
				t.Fatalf("hold the credential lock: %v", err)
			}
			if _, err := e.adrAccept(t, c, r.id, call); pgState(err) != "55P03" {
				t.Fatalf("entry against the held credential: %v (SQLSTATE %s), want 55P03", err, pgState(err))
			}
			adrWantFull(t, "after the held-lock 55P03", e.adrFull(t, w.org, r.id), full)
			e.adrWaitPast(t, inv)
			if err := hold.Rollback(ctx); err != nil {
				t.Fatal(err)
			}
			out, err := e.adrAccept(t, c, r.id, call)
			if err != nil || out != (adrOut{outcome: "enrollment_expired"}) {
				t.Fatalf("the attempt after the deadline: %+v %v (SQLSTATE %s)", out, err, pgState(err))
			}
			adrWant(t, "after the deadline", e.adrSnapOf(t, w, r.id, g, inv, hash), before)
			adrWantFull(t, "after the deadline", e.adrFull(t, w.org, r.id), full)
		})

		// Within T2: the dispatch read sees the live replay link; the deadline then reaches database wall-clock time
		// before the entry locks the row; the entry refuses enrollment_expired and, even committed, writes nothing.
		t.Run("deadline_reached_within_t2", func(t *testing.T) {
			g, r, inv, hash, call := recoverableReplay(t)
			before := e.adrSnapOf(t, w, r.id, g, inv, hash)
			h := invHoldIdentity(t, c, r.id)
			defer func() { _ = h.tx.Rollback(h.ctx) }()
			var kind string
			var pending bool
			if err := h.tx.QueryRow(h.ctx, adrIntentStmt, inv, w.org.String()).Scan(&kind, &pending); err != nil || kind != "group_address" || pending {
				t.Fatalf("T2 dispatch read: %q pending %v %v", kind, pending, err)
			}
			e.adrTrusted(t, `UPDATE app.invitations SET created_at = least(created_at, clock_timestamp() - interval '1 hour'),
  expires_at = clock_timestamp() + interval '300 milliseconds' WHERE id = $1::text::uuid`, inv)
			e.adrWaitPast(t, inv)
			full := e.adrFull(t, w.org, r.id) // after the fixture's deadline move: any later difference is the entry's
			out, err := e.adrAcceptIn(h, call)
			if err != nil || out != (adrOut{outcome: "enrollment_expired"}) {
				t.Fatalf("the entry after the deadline within T2: %+v %v (SQLSTATE %s)", out, err, pgState(err))
			}
			if err := h.tx.Commit(h.ctx); err != nil {
				t.Fatalf("commit the refused T2: %v", err)
			}
			adrWant(t, "within T2", e.adrSnapOf(t, w, r.id, g, inv, hash), before)
			adrWantFull(t, "within T2", e.adrFull(t, w.org, r.id), full)
		})
	})

	for _, current := range []bool{true, false} {
		name := "authorized_status_survives_deadline_current"
		if !current {
			name = "authorized_status_survives_deadline_not_current"
		}
		t.Run(name, func(t *testing.T) {
			g := e.adrGroup(t, w)
			r := e.adrNewcomer(t)
			inv, tok := e.adrJoin(t, c, w, g, r, "group_member")
			if !current {
				e.invRaw(t, w.carol, w.org, `DELETE FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'group'`, r.id.String())
			}
			hash := e.adrCred(t, w.org, r.id)
			if _, err := e.adrAccept(t, c, r.id, adrCall{hash: hash, org: w.org, inv: inv, token: tok, sub: r.sub, addr: r.addr}); err != nil {
				t.Fatalf("replay before the deadline: %v", err)
			}
			e.adrExpire(t, inv)
			if s := e.adrSnapOf(t, w, r.id, g, inv, hash); s.continued != 1 {
				t.Fatalf("the continuation must survive the deadline: %+v", s)
			}
			rec, cur := e.adrRecovery(t, c, r.id, inv, w.org)
			if rec || cur != current {
				t.Fatalf("recovery after the deadline: recoverable %v current %v, want false %v", rec, cur, current)
			}
		})
	}
}
