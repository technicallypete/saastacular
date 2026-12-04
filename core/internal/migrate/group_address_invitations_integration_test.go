//go:build integration

// OS009 (00027_group_address_invitations.sql), ported from Beginify G120 without the personnel elements. The test starts
// from a reset database migrated to 26. Children (check address-invitations-catalog):
//
//	upgrade_from_populated_26             seeded at 26 (an Organization with its owner and member, a Group with the
//	                                      owner's group_admin binding and a picker invitation for the member), the Up
//	                                      moves 26 -> 27 and every seeded row is unchanged; the version-27 metadata holds
//	                                      (97 relations) and the new column is NULL on existing rows.
//	catalog_acl                           the three claim-writer definers and the policy reader's roster: owner, definer,
//	                                      volatility, configuration and EXECUTE for the runtime and owner, none for
//	                                      PUBLIC; the replay column: UPDATE for the claim writer only, nothing for the
//	                                      runtime.
//	check_guard_scope                     the widened scope constraint refuses an Organization address invitation and a
//	                                      Group invitation with neither an intended user nor an address (23514).
//	check_guard_role                      a Group address invitation with group_owner or an Organization role is refused
//	                                      (23514); group_admin is admitted.
//	operation_catalog                     membership.roster is admitted; an unknown operation is refused (23514).
//	down_refused_address_invitation_only  a Group address invitation alone refuses the Down (P0001); version stays 27.
//	down_refused_roster_audit_only        a roster audit row alone refuses the Down (P0001) although FORCE RLS binds the
//	                                      owner (the Down lifts FORCE for the read and restores it).
//	down_empty_restores_26                the Down restores the exact version-26 catalog; the Up again restores 27.
package migrate

import (
	"bytes"
	"context"
	"strings"
	"testing"
)

// The populated version-26 fixture. Roles follow 00015: a Group invitation carries group_admin or group_member, and
// 00027 keeps that role set for the address shape.
const (
	aicOrg     = "0b000000-0000-4000-8000-000000000027"
	aicGroup   = "0c000000-0000-4000-8000-000000000027"
	aicOwner   = "0d000000-0000-4000-8000-000000000027"
	aicMember  = "0e000000-0000-4000-8000-000000000027"
	aicPicker  = "0f000000-0000-4000-8000-000000000027"
	aicAddress = "0a000000-0000-4000-8000-000000000027"
)

// aicInvitation is a Group-scope invitation of the fixture Group issued by the fixture owner; the digest is 32 bytes of
// the given hex byte (00015 invitations_token_digest_length) and the lifetime one day (invitations_lifetime).
func aicInvitation(id, scope, role, user, address, digestByte string) string {
	return "INSERT INTO app.invitations (id, organization_id, scope_type, scope_id, group_id, role, issuer_user_id, " +
		"intended_user_id, intended_address, token_digest, expires_at) VALUES ('" + id + "', '" + aicOrg + "', '" + scope +
		"', '" + aicGroup + "', '" + aicGroup + "', '" + role + "', '" + aicOwner + "', " + user + ", " + address +
		", decode(repeat('" + digestByte + "', 32), 'hex'), now() + interval '1 day')"
}

func TestGroupAddressInvitationsMigration(t *testing.T) {
	cfg := itConfig(t)
	ctx := context.Background()
	reset(t, cfg)
	objRunUp(t, runnerFor(t, cfg, subsetFS(t, 26)), "current_version\t26\n")
	setup := rlsSetupConn(t, cfg)
	r := runnerFor(t, cfg, subsetFS(t, 27))
	cw, pr, rt, ow := cfg.Database+"_claim_writer", cfg.Database+"_policy_reader", cfg.RuntimeRole(), cfg.OwnerRole()

	val := func(t *testing.T, sql string, args ...any) string {
		t.Helper()
		var s *string
		if err := setup.QueryRow(ctx, sql, args...).Scan(&s); err != nil {
			t.Fatalf("%s: %v (SQLSTATE %s)", sql, err, sqlstateOf(err))
		}
		if s == nil {
			return ""
		}
		return *s
	}
	// replica runs one statement through the setup superuser with triggers and foreign keys off; rollback discards it.
	replica := func(t *testing.T, sql string, rollback bool) error {
		t.Helper()
		tx, err := setup.Begin(ctx)
		if err != nil {
			t.Fatalf("begin: %v", err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if _, err := tx.Exec(ctx, "SET LOCAL session_replication_role = replica"); err != nil {
			t.Fatalf("replica: %v", err)
		}
		if _, err := tx.Exec(ctx, sql); err != nil {
			return err
		}
		if rollback {
			return nil
		}
		return tx.Commit(ctx)
	}
	seed := func(t *testing.T, sql string) {
		t.Helper()
		if err := replica(t, sql, false); err != nil {
			t.Fatalf("fixture %s: %v (SQLSTATE %s)", sql, err, sqlstateOf(err))
		}
	}
	rows := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT concat_ws(E'\n',
  (SELECT string_agg(x::text, ',' ORDER BY x::text COLLATE "C") FROM app.organizations x WHERE x.id = $1::uuid),
  (SELECT string_agg(x::text, ',' ORDER BY x::text COLLATE "C") FROM app.users x WHERE x.id IN ($2::uuid, $3::uuid)),
  (SELECT string_agg(x::text, ',' ORDER BY x::text COLLATE "C") FROM app.groups x WHERE x.organization_id = $1::uuid),
  (SELECT string_agg(x::text, ',' ORDER BY x::text COLLATE "C") FROM app.role_bindings x WHERE x.organization_id = $1::uuid),
  (SELECT string_agg(x::text, ',' ORDER BY x::text COLLATE "C") FROM app.invitations x WHERE x.organization_id = $1::uuid))`,
			aicOrg, aicOwner, aicMember)
	}
	refusedDown := func(t *testing.T, want string) {
		t.Helper()
		var b bytes.Buffer
		err := r.Down(ctx, &b)
		if err == nil || sqlstateOf(err) != "P0001" || !strings.Contains(err.Error(), want) {
			t.Fatalf("Down = %v (SQLSTATE %s), want P0001 %q", err, sqlstateOf(err), want)
		}
		if v := val(t, "SELECT max(version_id)::text FROM app.goose_db_version WHERE is_applied"); v != "27" {
			t.Fatalf("version after the refused Down = %s, want 27", v)
		}
	}

	// The version-26 fixture (00003/00015 shapes, as in the onboarding and enrollment fixtures).
	seed(t, `INSERT INTO app.users (id, display_name) VALUES ('`+aicOwner+`', 'Aic Owner'), ('`+aicMember+`', 'Aic Member')`)
	seed(t, `INSERT INTO app.organizations (id, name, slug) VALUES ('`+aicOrg+`', 'Aic Org', 'aic-org')`)
	seed(t, `INSERT INTO app.groups (id, organization_id, name, slug) VALUES ('`+aicGroup+`', '`+aicOrg+`', 'Aic Group', 'aic-group')`)
	seed(t, `INSERT INTO app.role_bindings (organization_id, subject_user_id, scope_type, scope_id, group_id, role, source) VALUES
  ('`+aicOrg+`', '`+aicOwner+`', 'organization', '`+aicOrg+`', NULL, 'org_owner', 'membership'),
  ('`+aicOrg+`', '`+aicMember+`', 'organization', '`+aicOrg+`', NULL, 'org_member', 'membership'),
  ('`+aicOrg+`', '`+aicOwner+`', 'group', '`+aicGroup+`', '`+aicGroup+`', 'group_admin', 'membership')`)
	seed(t, aicInvitation(aicPicker, "group", "group_member", "'"+aicMember+"'", "NULL", "0f"))
	rows26 := rows(t)

	s26 := snapshot(t, r)
	if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r.Up(ctx, b) }); out !=
		"applied\t00027_group_address_invitations.sql\ncurrent_version\t27\n" {
		t.Fatalf("Up 26 -> 27: %q", out)
	}
	s27 := snapshot(t, r)

	t.Run("upgrade_from_populated_26", func(t *testing.T) {
		if got := rows(t); got != rows26 {
			t.Errorf("seeded rows changed by the Up:\n%s\nwant\n%s", got, rows26)
		}
		if got := val(t, `SELECT count(*) FILTER (WHERE replay_invitation_id IS NOT NULL)::text FROM app.enrollment_sessions`); got != "0" {
			t.Errorf("enrollment sessions with a replay invitation after the Up = %s, want 0", got)
		}
		metadataThroughVersion27(t, cfg, r)
	})

	t.Run("catalog_acl", func(t *testing.T) {
		for _, c := range []struct{ fn, owner, vol, cfg string }{
			{"app.invitation_accept_group_address(bytea, uuid, uuid, bytea, text, text, text)", cw, "v", "search_path=pg_catalog, pg_temp,lock_timeout=500ms"},
			{"app.rls_invitation_intent(uuid, uuid)", cw, "s", "search_path=pg_catalog, pg_temp"},
			{"app.rls_invitation_recovery(uuid, uuid)", cw, "s", "search_path=pg_catalog, pg_temp"},
			{"app.rls_group_roster(uuid, uuid, integer)", pr, "s", "search_path=pg_catalog, pg_temp"},
		} {
			got := val(t, `SELECT format('%s|%s|%s|%s|%s|%s|%s', p.proowner::regrole, p.prosecdef, p.provolatile,
  array_to_string(p.proconfig, ','), has_function_privilege($2, p.oid, 'EXECUTE'), has_function_privilege($3, p.oid, 'EXECUTE'),
  (SELECT count(*) FROM aclexplode(p.proacl) a WHERE a.grantee = 0)) FROM pg_proc p WHERE p.oid = $1::regprocedure`, c.fn, rt, ow)
			if want := strings.Join([]string{c.owner, "t", c.vol, c.cfg, "t", "t", "0"}, "|"); got != want {
				t.Errorf("%s = %s, want %s", c.fn, got, want)
			}
		}
		got := val(t, `SELECT format('%s|%s|%s', has_column_privilege($1, 'app.enrollment_sessions', 'replay_invitation_id', 'UPDATE'),
  has_column_privilege($2, 'app.enrollment_sessions', 'replay_invitation_id', 'UPDATE'),
  has_column_privilege($2, 'app.enrollment_sessions', 'replay_invitation_id', 'INSERT'))`, cw, rt)
		if got != "t|f|f" {
			t.Errorf("replay column privileges (claim writer UPDATE, runtime UPDATE, runtime INSERT) = %s, want t|f|f", got)
		}
	})

	t.Run("check_guard_scope", func(t *testing.T) {
		for _, c := range []struct{ scope, role, address string }{
			{"organization", "org_member", "'a@example.test'"}, {"group", "group_member", "NULL"},
		} {
			if err := replica(t, aicInvitation(aicAddress, c.scope, c.role, "NULL", c.address, "27"), true); sqlstateOf(err) != "23514" ||
				!strings.Contains(err.Error(), "invitations_scope_consistent") {
				t.Errorf("%s invitation without a user, address %s: %v, want 23514 invitations_scope_consistent", c.scope, c.address, err)
			}
		}
	})

	t.Run("check_guard_role", func(t *testing.T) {
		for _, role := range []string{"group_owner", "org_admin", "org_member"} {
			if err := replica(t, aicInvitation(aicAddress, "group", role, "NULL", "'a@example.test'", "27"), true); sqlstateOf(err) != "23514" ||
				!strings.Contains(err.Error(), "invitations_scope_consistent") {
				t.Errorf("Group address invitation as %s: %v, want 23514 invitations_scope_consistent", role, err)
			}
		}
		if err := replica(t, aicInvitation(aicAddress, "group", "group_admin", "NULL", "'a@example.test'", "27"), true); err != nil {
			t.Errorf("Group address invitation as group_admin: %v (SQLSTATE %s), want admitted", err, sqlstateOf(err))
		}
	})

	t.Run("operation_catalog", func(t *testing.T) {
		ins := "INSERT INTO audit.events (action, outcome, actor_kind, operation) VALUES ('access.denied', 'denied', 'system', '%s')"
		if err := replica(t, strings.Replace(ins, "%s", "membership.unknown_op", 1), true); sqlstateOf(err) != "23514" {
			t.Errorf("unknown operation: %v, want 23514", err)
		}
		if err := replica(t, strings.Replace(ins, "%s", "membership.roster", 1), true); err != nil {
			t.Errorf("membership.roster: %v (SQLSTATE %s)", err, sqlstateOf(err))
		}
	})

	t.Run("down_refused_address_invitation_only", func(t *testing.T) {
		seed(t, aicInvitation(aicAddress, "group", "group_member", "NULL", "'a@example.test'", "27"))
		refusedDown(t, "address_invitations_present")
		seed(t, "DELETE FROM app.invitations WHERE id = '"+aicAddress+"'")
	})

	t.Run("down_refused_roster_audit_only", func(t *testing.T) {
		seed(t, "INSERT INTO audit.events (action, outcome, actor_kind, operation) VALUES "+
			"('access.denied', 'denied', 'system', 'membership.roster')")
		refusedDown(t, "Group roster history")
		if got := val(t, `SELECT relforcerowsecurity::text FROM pg_class WHERE oid = 'audit.events'::regclass`); got != "true" {
			t.Errorf("FORCE on audit.events after the refused Down = %s, want true", got)
		}
		seed(t, "DELETE FROM audit.events WHERE operation = 'membership.roster'")
	})

	t.Run("down_empty_restores_26", func(t *testing.T) {
		if out := run(t, "down", func(ctx context.Context, b *bytes.Buffer) error { return r.Down(ctx, b) }); out !=
			"rolled_back\t00027_group_address_invitations.sql\ncurrent_version\t26\n" {
			t.Fatalf("Down 27 -> 26: %q", out)
		}
		if got := snapshot(t, r); got != s26 {
			t.Errorf("the catalog after the Down differs from version 26:\n%s\n---\n%s", got, s26)
		}
		if got := rows(t); got != rows26 {
			t.Errorf("seeded rows changed by the Down:\n%s\nwant\n%s", got, rows26)
		}
		metadataThroughVersion26(t, cfg, r)
		if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r.Up(ctx, b) }); out !=
			"applied\t00027_group_address_invitations.sql\ncurrent_version\t27\n" {
			t.Fatalf("Up 26 -> 27 again: %q", out)
		}
		if got := snapshot(t, r); got != s27 {
			t.Errorf("the catalog after the Up again differs from version 27:\n%s\n---\n%s", got, s27)
		}
	})
}
