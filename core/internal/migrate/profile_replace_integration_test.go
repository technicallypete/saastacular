//go:build integration

// OS005 Plan r5 §7.1/§8 (00029_group_business_profile_replace.sql): TestGroupBusinessProfileReplaceMigration is the
// focused migration proof of the in-place Business Profile replace of a completed Workspace. It runs on the private
// version-29 template copy (no reset), takes the real Down to 28 (00029's Down), seeds a populated predecessor there
// through the version-28 runtime insert path, proves the predecessor refuses the replace and its audit operations,
// applies the Up and checks every claim. Children:
//
//	CT-RPL-1  the exact version-29 pins: touched bodies, the 90-operation constraint, the four association policies, the
//	          association ACL (UPDATE (business_profile_id) only), triggers and constraints; the version-28 pins before.
//	CT-RPL-2  the upgrade from the actual predecessor: seeded associations unchanged (id, created_at, profile); the manager
//	          path and the override path replace; the three override rows and the new access.denied operations append.
//	CT-RPL-3  the Down: a drifted body, a replace-operation audit row and a replaced association of a still-attached
//	          Workspace each refuse at the unchanged version 29; the clean Down restores version 28 exactly; the Up refuses
//	          a drifted version-28 body and the Up again restores the version-29 catalog.
//
// Digests are cited from 00029's own pre- and postconditions. Values that 00029 itself marks for re-derivation keep the
// marker here; the coordinator re-derives them on the stated version before the pins are accepted.
package migrate

import (
	"bytes"
	"context"
	"io"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

const (
	rpmOwner  = "0e290000-0000-4000-8000-0000000000a1"
	rpmAdmin  = "0e290000-0000-4000-8000-0000000000a2"
	rpmMgr    = "0e290000-0000-4000-8000-0000000000a3" // group_owner of the target and of the qualifying Workspace
	rpmOrg    = "0e290000-0000-4000-8000-0000000000c1" // Group-management override on
	rpmTarget = "0e290000-0000-4000-8000-0000000000d1" // completed with rpmP1
	rpmQual   = "0e290000-0000-4000-8000-0000000000d2" // completed with rpmP2 (the manager's qualifying path)
	rpmP1     = "0e290000-0000-4000-8000-0000000000e1"
	rpmP2     = "0e290000-0000-4000-8000-0000000000e2"
	rpmPlant  = "0e290000-0000-4000-8000-0000000000f1"
)

// The reviewed body and constraint digests at each version (00029's Up preconditions and Down postconditions for 28,
// its pin_* constants for 29).
const (
	rpmImm28  = "b8986f17857b6ad9a0216b4775a0b05b" // keys_immutable() body; P1a′ re-derive on v27
	rpmImm29  = "b25afcb19c9e5a396945e4f861cb92ba" // P1b′ re-derive on v28/v29
	rpmCap28  = "57adad683961a1e335525c75f88f6d32" // capture_group_business_profiles() body; P1a′ re-derive on v27
	rpmCap29  = "16aa9c7fbf54bbbb2259935ae3902f6f" // P1b′ re-derive on v28/v29
	rpmAttr28 = "18b71bdefeedc7b473a0e721567d2d64" // events_attribute() body (00029 precondition, unmarked there)
	rpmAttr29 = "06d7a9d6acac1cd4ba9b95b3b7aae409" // P1b′ derived from the attested v27 body
	rpmOps28  = "9f93b0cb0ff9e9e024b717764d91b287" // events_operation_valid definition; P1a′ attested on v27
	rpmOps29  = "66e14396e384aa4b53e675ed96a954e5" // P1b′ derived from the attested v27 deparse
	// P1a′ re-derive on v27 (insert, policy_reader and select digests).
	rpmPolicies28 = "group_business_profiles_insert:a:72e50c2af0b4c815cc66ec91474b0110;group_business_profiles_policy_reader:r:e953fe0b64f0ff0ed79d1dda04b42db5;group_business_profiles_select:r:f7a350940fa1662dec4ddfde9b719361"
	// P1b′ re-derive on v28/v29 (the update policy digest).
	rpmPolicies29 = rpmPolicies28 + ";group_business_profiles_update:w:ef1aa7487a15c63a4ef96c307341b94b"
	// P1a′ re-derive on v27.
	rpmACL28 = "group_business_profiles:rt:SELECT;group_business_profiles.business_profile_id:pr:SELECT;group_business_profiles.business_profile_id:rt:INSERT;group_business_profiles.group_id:pr:SELECT;group_business_profiles.group_id:rt:INSERT;group_business_profiles.organization_id:pr:SELECT;group_business_profiles.organization_id:rt:INSERT"
	rpmACL29 = "group_business_profiles:rt:SELECT;group_business_profiles.business_profile_id:pr:SELECT;group_business_profiles.business_profile_id:rt:INSERT,UPDATE;group_business_profiles.group_id:pr:SELECT;group_business_profiles.group_id:rt:INSERT;group_business_profiles.organization_id:pr:SELECT;group_business_profiles.organization_id:rt:INSERT"
	// P1a′ re-derive on v27.
	rpmTriggers28 = "audit_capture_delete:9;audit_capture_insert:5;group_business_profiles_keys_immutable:19"
	rpmTriggers29 = "audit_capture_delete:9;audit_capture_insert:5;audit_capture_update:17;group_business_profiles_keys_immutable:19"
)

func TestGroupBusinessProfileReplaceMigration(t *testing.T) {
	cfg := itConfig(t)
	ctx := context.Background()
	setup := rlsSetupConn(t, cfg)
	rt := rlsRuntimeConn(t, cfg)
	r := runnerFor(t, cfg, subsetFS(t, 29))
	rtRole, prRole := cfg.RuntimeRole(), cfg.Database+"_policy_reader"

	val := func(t *testing.T, sql string, args ...any) string {
		t.Helper()
		var s *string
		if err := setup.QueryRow(ctx, sql, args...).Scan(&s); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
		if s == nil {
			return ""
		}
		return *s
	}
	exec := func(t *testing.T, sql string, args ...any) {
		t.Helper()
		if _, err := setup.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("fixture %s: %v (SQLSTATE %s)", sql, err, sqlstateOf(err))
		}
	}
	// replica runs fixed setup statements with triggers suspended (fixture repair only, never an assertion).
	replica := func(t *testing.T, sql string) {
		t.Helper()
		if _, err := setup.Exec(ctx, `SET session_replication_role = replica; `+sql+`; SET session_replication_role = origin`); err != nil {
			t.Fatalf("replica %s: %v", sql, err)
		}
	}
	version := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT max(version_id)::text FROM app.goose_db_version`)
	}
	// runtime runs f as the attested runtime login in the user's Organization context (no selected Workspace); the
	// transaction commits only when commit is set.
	runtime := func(t *testing.T, user string, commit bool, f func(tx pgx.Tx)) {
		t.Helper()
		tx, err := rt.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		rlsContext(t, tx, user, rpmOrg, "", "")
		f(tx)
		if commit {
			if err := tx.Commit(ctx); err != nil {
				t.Fatalf("commit: %v", err)
			}
		}
	}
	// stmt runs one statement in a savepoint and reports its SQLSTATE ("" = success) and affected rows.
	stmt := func(t *testing.T, tx pgx.Tx, sql string, args ...any) (string, int64) {
		t.Helper()
		sp, err := tx.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		tag, err := sp.Exec(ctx, sql, args...)
		if err != nil {
			_ = sp.Rollback(ctx)
			return sqlstateOf(err), 0
		}
		if err := sp.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		return "", tag.RowsAffected()
	}
	const replace = `UPDATE app.group_business_profiles SET business_profile_id = $1::uuid
WHERE organization_id = $2::uuid AND group_id = $3::uuid AND business_profile_id = $4::uuid`
	appendEv := func(t *testing.T, tx pgx.Tx, action, outcome, reason, op, rtype, rid string) (string, int64) {
		t.Helper()
		var rs any
		if reason != "" {
			rs = reason
		}
		return stmt(t, tx, `INSERT INTO audit.events (action, outcome, reason, operation, resource_type, resource_id, organization_id, group_id)
VALUES ($1, $2, $3, $4, $5, $6::uuid, $7::uuid, $8::uuid)`, action, outcome, rs, op, rtype, rid, rpmOrg, rpmTarget)
	}
	type ev struct{ what, op, rtype, rid string }
	three := []ev{
		{"group/replace_existing", "group.business_profile.replace_existing", "group", rpmTarget},
		{"group/replace_new", "group.business_profile.replace_new", "group", rpmTarget},
		{"business_profile/replace_existing", "group.business_profile.replace_existing", "business_profile", rpmP2},
	}
	control := ev{"group/complete_existing (control)", "group.onboarding.complete_existing", "group", rpmTarget}

	pins := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT concat_ws('|',
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.group_business_profiles_keys_immutable()'::regprocedure),
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.capture_group_business_profiles()'::regprocedure),
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.events_attribute()'::regprocedure),
  (SELECT md5(pg_get_constraintdef(c.oid)) FROM pg_constraint c WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid'),
  (SELECT ((length(d) - length(replace(d, '::text', ''))) / length('::text'))::text FROM (SELECT pg_get_constraintdef(c.oid) AS d
     FROM pg_constraint c WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid') x))`)
	}
	// catalogPins reads the deparsed policies (under the migration's fixed search_path), the association ACL and triggers.
	catalogPins := func(t *testing.T) (policies, acl, triggers string) {
		t.Helper()
		tx, err := setup.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if _, err := tx.Exec(ctx, `SET LOCAL search_path = pg_catalog`); err != nil {
			t.Fatal(err)
		}
		one := func(sql string, args ...any) string {
			var s *string
			if err := tx.QueryRow(ctx, sql, args...).Scan(&s); err != nil {
				t.Fatalf("catalog %s: %v", sql, err)
			}
			if s == nil {
				return ""
			}
			return *s
		}
		policies = one(`SELECT string_agg(p.polname || ':' || p.polcmd::text || ':' || md5(coalesce(pg_get_expr(p.polqual, p.polrelid), '-') || '|'
  || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-')), ';' ORDER BY p.polname) FROM pg_policy p
 WHERE p.polrelid = 'app.group_business_profiles'::regclass`)
		acl = one(`SELECT string_agg(t.k || ':' || t.g || ':' || t.privs, ';' ORDER BY t.k COLLATE "C", t.g COLLATE "C") FROM (
  SELECT c.relname::text AS k, CASE a.grantee WHEN 0 THEN 'public' ELSE CASE a.grantee::regrole::text
           WHEN $1 THEN 'rt' WHEN $2 THEN 'pr' ELSE a.grantee::regrole::text END END AS g,
         string_agg(a.privilege_type, ',' ORDER BY a.privilege_type) AS privs
    FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
   WHERE c.oid = 'app.group_business_profiles'::regclass AND a.grantee <> c.relowner GROUP BY c.relname, a.grantee
  UNION ALL
  SELECT c.relname || '.' || at.attname, CASE a.grantee WHEN 0 THEN 'public' ELSE CASE a.grantee::regrole::text
           WHEN $1 THEN 'rt' WHEN $2 THEN 'pr' ELSE a.grantee::regrole::text END END,
         string_agg(a.privilege_type, ',' ORDER BY a.privilege_type)
    FROM pg_class c JOIN pg_attribute at ON at.attrelid = c.oid AND at.attnum > 0 AND NOT at.attisdropped
    CROSS JOIN LATERAL aclexplode(at.attacl) a
   WHERE c.oid = 'app.group_business_profiles'::regclass GROUP BY c.relname, at.attname, a.grantee) t`, rtRole, prRole)
		triggers = one(`SELECT string_agg(tgname || ':' || tgtype, ';' ORDER BY tgname) FROM pg_trigger
 WHERE tgrelid = 'app.group_business_profiles'::regclass AND NOT tgisinternal`)
		return policies, acl, triggers
	}
	assoc := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT string_agg(to_jsonb(a)::text, ',' ORDER BY a.group_id) FROM app.group_business_profiles a WHERE a.organization_id = $1::uuid`, rpmOrg)
	}
	linkRows := func(t *testing.T, group string) string {
		t.Helper()
		return val(t, `SELECT string_agg(action || ':' || coalesce(operation, '-') || ':' || resource_id::text, ',' ORDER BY action, resource_id::text)
FROM audit.events WHERE group_id = $1::uuid AND action IN ('business_profile.linked', 'business_profile.unlinked')`, group)
	}
	// refusesDrift changes the key trigger's body in place, expects the step to refuse it at the unchanged version, then
	// restores the exact body.
	refusesDrift := func(t *testing.T, step func(context.Context, io.Writer) error, want string) {
		t.Helper()
		at := version(t)
		def := val(t, `SELECT pg_get_functiondef('app.group_business_profiles_keys_immutable()'::regprocedure)`)
		drifted := strings.Replace(def, "'group_business_profiles key columns are immutable'", "'group_business_profiles key columns are immutable (drift)'", 1)
		if drifted == def {
			t.Fatal("the drift marker is absent from the key trigger body")
		}
		exec(t, drifted)
		err := step(ctx, &bytes.Buffer{})
		exec(t, def)
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Fatalf("drifted key trigger at %s: %v, want %q", at, err, want)
		}
		if got := version(t); got != at {
			t.Fatalf("the refused step moved the version from %s to %s", at, got)
		}
	}
	down := func(t *testing.T) (string, error) {
		t.Helper()
		var b bytes.Buffer
		err := r.Down(ctx, &b)
		return b.String(), err
	}

	// The private version-29 template copy; the real Down to 28.
	if v := version(t); v != "29" {
		t.Fatalf("starting version %s, want the version-29 template copy", v)
	}
	s29 := snapshot(t, r)
	if out := run(t, "down", func(ctx context.Context, b *bytes.Buffer) error { return r.Down(ctx, b) }); out !=
		"rolled_back\t00029_group_business_profile_replace.sql\ncurrent_version\t28\n" {
		t.Fatalf("the real Down to 28: %q", out)
	}
	s28 := snapshot(t, r)
	pins28 := pins(t)
	pol28, acl28, trg28 := catalogPins(t)

	// Seeding at 28 through the setup superuser, then the two associations through the version-28 runtime insert path
	// (the Organization admin with the override on).
	t.Cleanup(func() {
		_, _ = setup.Exec(context.Background(), `SET session_replication_role = replica;
DELETE FROM audit.events WHERE organization_id = '`+rpmOrg+`';
DELETE FROM app.group_business_profiles WHERE organization_id = '`+rpmOrg+`';
DELETE FROM app.role_bindings WHERE organization_id = '`+rpmOrg+`';
DELETE FROM app.groups WHERE organization_id = '`+rpmOrg+`';
DELETE FROM app.business_profiles WHERE organization_id = '`+rpmOrg+`';
DELETE FROM app.organizations WHERE id = '`+rpmOrg+`';
DELETE FROM app.users WHERE id IN ('`+rpmOwner+`', '`+rpmAdmin+`', '`+rpmMgr+`');
SET session_replication_role = origin`)
	})
	exec(t, `INSERT INTO app.users (id, display_name) VALUES ($1, 'Rpm Owner'), ($2, 'Rpm Admin'), ($3, 'Rpm Manager')`, rpmOwner, rpmAdmin, rpmMgr)
	exec(t, `INSERT INTO app.organizations (id, name, slug, group_management_override) VALUES ($1, 'Rpm Org', 'rpmorg', true)`, rpmOrg)
	exec(t, `INSERT INTO app.groups (id, organization_id, name, slug) VALUES ($1, $3, 'Rpm Target', 'rpm-target'), ($2, $3, 'Rpm Qualifying', 'rpm-qual')`,
		rpmTarget, rpmQual, rpmOrg)
	exec(t, `INSERT INTO app.role_bindings (organization_id, subject_user_id, scope_type, scope_id, group_id, role, source) VALUES
  ($1, $2, 'organization', $1, NULL, 'org_owner', 'membership'),
  ($1, $3, 'organization', $1, NULL, 'org_admin', 'membership'),
  ($1, $4, 'organization', $1, NULL, 'org_member', 'membership'),
  ($1, $4, 'group', $5, $5, 'group_owner', 'membership'),
  ($1, $4, 'group', $6, $6, 'group_owner', 'membership')`, rpmOrg, rpmOwner, rpmAdmin, rpmMgr, rpmTarget, rpmQual)
	exec(t, `INSERT INTO app.business_profiles (id, organization_id, display_name) VALUES ($1, $3, 'Rpm One'), ($2, $3, 'Rpm Two')`, rpmP1, rpmP2, rpmOrg)
	runtime(t, rpmAdmin, true, func(tx pgx.Tx) {
		for _, a := range [][2]string{{rpmTarget, rpmP1}, {rpmQual, rpmP2}} {
			if st, n := stmt(t, tx, `INSERT INTO app.group_business_profiles (organization_id, group_id, business_profile_id) VALUES ($1::uuid, $2::uuid, $3::uuid)`,
				rpmOrg, a[0], a[1]); st != "" || n != 1 {
				t.Fatalf("version-28 runtime completion %s -> %s: SQLSTATE %q rows %d", a[0], a[1], st, n)
			}
		}
	})
	assoc28 := assoc(t)
	link28 := linkRows(t, rpmTarget)
	if link28 != "business_profile.linked:-:"+rpmP1 {
		t.Fatalf("the version-28 completion audit: %q", link28)
	}

	// The predecessor refuses the replace and the replace audit operations, all rolled back.
	at28 := map[string]string{}
	for _, u := range []string{rpmAdmin, rpmMgr} {
		runtime(t, u, false, func(tx pgx.Tx) {
			st, n := stmt(t, tx, replace, rpmP2, rpmOrg, rpmTarget, rpmP1)
			t.Logf("at 28: %s replace: SQLSTATE %q rows %d", u, st, n)
			if st != "42501" {
				t.Errorf("at 28: %s replace: SQLSTATE %q rows %d, want 42501 (no UPDATE grant)", u, st, n)
			}
		})
	}
	runtime(t, rpmAdmin, false, func(tx pgx.Tx) {
		for _, x := range three {
			st, n := appendEv(t, tx, "access.override_used", "success", "", x.op, x.rtype, x.rid)
			at28[x.what] = st
			t.Logf("at 28: admin override on %s: SQLSTATE %q rows %d", x.what, st, n)
			if st == "" {
				t.Errorf("at 28: %s appended at the predecessor (rows %d), want refused", x.what, n)
			}
		}
		if st, n := appendEv(t, tx, "access.override_used", "success", "", control.op, control.rtype, control.rid); st != "" || n != 1 {
			t.Errorf("at 28: %s: SQLSTATE %q rows %d, want appended", control.what, st, n)
		}
		for _, op := range []string{"group.business_profile.replace_existing", "group.business_profile.replace_new"} {
			st, n := appendEv(t, tx, "access.denied", "denied", "no_linked_path", op, "group", rpmTarget)
			t.Logf("at 28: access.denied %s: SQLSTATE %q rows %d", op, st, n)
			if st != "23514" {
				t.Errorf("at 28: access.denied %s: SQLSTATE %q rows %d, want 23514 (the 88-operation constraint)", op, st, n)
			}
		}
	})

	if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r.Up(ctx, b) }); out !=
		"applied\t00029_group_business_profile_replace.sql\ncurrent_version\t29\n" {
		t.Fatalf("Up 28 -> 29: %q", out)
	}

	t.Run("CT-RPL-1", func(t *testing.T) {
		if want := strings.Join([]string{rpmImm28, rpmCap28, rpmAttr28, rpmOps28, "88"}, "|"); pins28 != want {
			t.Errorf("version-28 bodies/constraint: %s, want %s", pins28, want)
		}
		if pol28 != rpmPolicies28 || acl28 != rpmACL28 || trg28 != rpmTriggers28 {
			t.Errorf("version-28 catalog:\npolicies %s\nacl %s\ntriggers %s", pol28, acl28, trg28)
		}
		if got, want := pins(t), strings.Join([]string{rpmImm29, rpmCap29, rpmAttr29, rpmOps29, "90"}, "|"); got != want {
			t.Errorf("version-29 bodies/constraint: %s, want %s", got, want)
		}
		pol, acl, trg := catalogPins(t)
		if pol != rpmPolicies29 {
			t.Errorf("version-29 association policies: %s, want %s", pol, rpmPolicies29)
		}
		if acl != rpmACL29 {
			t.Errorf("version-29 association ACL: %s, want %s", acl, rpmACL29)
		}
		if trg != rpmTriggers29 {
			t.Errorf("version-29 association triggers: %s, want %s", trg, rpmTriggers29)
		}
		if got := val(t, `SELECT concat_ws(',', has_table_privilege($1::name, 'app.group_business_profiles', 'DELETE'),
  has_column_privilege($1::name, 'app.group_business_profiles', 'id', 'UPDATE'),
  has_column_privilege($1::name, 'app.group_business_profiles', 'organization_id', 'UPDATE'),
  has_column_privilege($1::name, 'app.group_business_profiles', 'group_id', 'UPDATE'),
  has_column_privilege($1::name, 'app.group_business_profiles', 'business_profile_id', 'UPDATE'),
  (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'audit.capture_group_business_profiles()'::regprocedure),
  (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'audit.events_attribute()'::regprocedure),
  (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'app.group_business_profiles'::regclass))`, rtRole); got != "f,f,f,f,t,f,f,t" {
			t.Errorf("version-29 runtime privileges/definer/FORCE: %s", got)
		}
		if got := snapshot(t, r); got != s29 {
			t.Errorf("the object snapshot after the Up differs from the template's version 29")
		}
	})

	t.Run("CT-RPL-2", func(t *testing.T) {
		if got := assoc(t); got != assoc28 {
			t.Errorf("the Up changed a seeded association:\n%s\nwant\n%s", got, assoc28)
		}
		if got := linkRows(t, rpmTarget); got != link28 {
			t.Errorf("the Up changed the completion audit: %q, want %q", got, link28)
		}
		for _, u := range []string{rpmMgr, rpmAdmin, rpmOwner} {
			runtime(t, u, false, func(tx pgx.Tx) {
				if st, n := stmt(t, tx, replace, rpmP2, rpmOrg, rpmTarget, rpmP1); st != "" || n != 1 {
					t.Errorf("at 29: %s replace P1 -> P2: SQLSTATE %q rows %d, want one row", u, st, n)
				}
				if st, n := stmt(t, tx, replace, rpmP1, rpmOrg, rpmTarget, rpmP1); st != "" || n != 0 {
					t.Errorf("at 29: %s stale expected after the replace: SQLSTATE %q rows %d, want zero rows", u, st, n)
				}
			})
		}
		runtime(t, rpmAdmin, false, func(tx pgx.Tx) {
			for _, x := range three {
				st, n := appendEv(t, tx, "access.override_used", "success", "", x.op, x.rtype, x.rid)
				t.Logf("at 29: admin override on %s: SQLSTATE %q rows %d (at 28: %q)", x.what, st, n, at28[x.what])
				if st != "" || n != 1 {
					t.Errorf("at 29: %s: SQLSTATE %q rows %d, want appended", x.what, st, n)
				}
			}
			for _, op := range []string{"group.business_profile.replace_existing", "group.business_profile.replace_new"} {
				if st, n := appendEv(t, tx, "access.denied", "denied", "no_linked_path", op, "group", rpmTarget); st != "" || n != 1 {
					t.Errorf("at 29: access.denied %s: SQLSTATE %q rows %d, want appended", op, st, n)
				}
			}
		})
		if got := linkRows(t, rpmTarget); got != link28 {
			t.Errorf("rolled-back replaces left audit rows: %q, want %q", got, link28)
		}
	})

	t.Run("CT-RPL-3", func(t *testing.T) {
		refusesDrift(t, r.Down, "version-29 precondition: keys_immutable is not the reviewed version-29 body")

		// Refusal 1: a replace-operation audit row (planted with triggers suspended, then removed).
		replica(t, `INSERT INTO audit.events (id, action, outcome, actor_kind, operation) VALUES ('`+rpmPlant+`', 'access.denied', 'denied', 'system',
  'group.business_profile.replace_existing')`)
		if out, err := down(t); err == nil || !strings.Contains(err.Error(), "refusing to roll back 00029: audit.events holds Business Profile replace history (history is never discarded)") {
			t.Errorf("down with a replace operation row: %q %v", out, err)
		}
		replica(t, `DELETE FROM audit.events WHERE id = '`+rpmPlant+`'`)
		if v := version(t); v != "29" {
			t.Fatalf("refusal 1 moved the version to %s", v)
		}

		// Refusal 2: a committed manager replace of a still-attached Workspace (its real capture rows), then restored.
		runtime(t, rpmMgr, true, func(tx pgx.Tx) {
			if st, n := stmt(t, tx, replace, rpmP2, rpmOrg, rpmTarget, rpmP1); st != "" || n != 1 {
				t.Fatalf("committed manager replace: SQLSTATE %q rows %d", st, n)
			}
		})
		want := "business_profile.linked:-:" + rpmP1 + ",business_profile.linked:-:" + rpmP2 + ",business_profile.unlinked:-:" + rpmP1
		if got := linkRows(t, rpmTarget); got != want {
			t.Errorf("committed replace audit: %q, want %q", got, want)
		}
		if out, err := down(t); err == nil || !strings.Contains(err.Error(), "refusing to roll back 00029: a still-attached Group has a replaced Business Profile association") {
			t.Errorf("down with a replaced association: %q %v", out, err)
		}
		replica(t, `UPDATE app.group_business_profiles SET business_profile_id = '`+rpmP1+`' WHERE group_id = '`+rpmTarget+`';
DELETE FROM audit.events WHERE group_id = '`+rpmTarget+`' AND (action = 'business_profile.unlinked'
  OR (action = 'business_profile.linked' AND resource_id = '`+rpmP2+`'))`)
		if got := assoc(t); got != assoc28 {
			t.Fatalf("fixture restore: %s, want %s", got, assoc28)
		}
		if got := snapshot(t, r); got != s29 {
			t.Errorf("a refused down changed the version-29 catalog")
		}

		// The clean Down: exactly version 28, the seeded rows untouched, the replace refused again.
		if out, err := down(t); err != nil || out != "rolled_back\t00029_group_business_profile_replace.sql\ncurrent_version\t28\n" {
			t.Fatalf("clean Down 29 -> 28: %q %v", out, err)
		}
		if got := snapshot(t, r); got != s28 {
			t.Errorf("the object snapshot after the clean Down differs from the version-28 state")
		}
		if got := pins(t); got != pins28 {
			t.Errorf("version-28 bodies after the Down: %s, want %s", got, pins28)
		}
		if pol, acl, trg := catalogPins(t); pol != pol28 || acl != acl28 || trg != trg28 {
			t.Errorf("version-28 catalog after the Down:\npolicies %s\nacl %s\ntriggers %s", pol, acl, trg)
		}
		if got := assoc(t); got != assoc28 {
			t.Errorf("the Down changed a seeded association: %s", got)
		}
		runtime(t, rpmAdmin, false, func(tx pgx.Tx) {
			if st, n := stmt(t, tx, replace, rpmP2, rpmOrg, rpmTarget, rpmP1); st != "42501" {
				t.Errorf("replace after the Down: SQLSTATE %q rows %d, want 42501", st, n)
			}
		})

		refusesDrift(t, r.Up, "version-28 precondition: a touched function body is not the reviewed version-28 body")
		if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r.Up(ctx, b) }); out !=
			"applied\t00029_group_business_profile_replace.sql\ncurrent_version\t29\n" {
			t.Fatalf("Up 28 -> 29 again: %q", out)
		}
		if got := snapshot(t, r); got != s29 {
			t.Errorf("the object snapshot after the Up again differs from the template's version 29")
		}
	})
}
