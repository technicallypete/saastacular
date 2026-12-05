//go:build integration

// OS005 Plan r5 §7.1/§8 (00028_new_organization_open_enrollment.sql): TestNewOrganizationOpenEnrollmentMigration is the
// focused proof that a new Organization created through real provisioning (app.signup_provision_organization) starts
// with enrollment open. It runs on the private template copy (no reset), takes the real Down to 27, seeds pre-existing
// Organizations there, applies the Up again and checks every claim inside rolled-back transactions of the setup
// superuser (SET LOCAL ROLE to the provision writer and the runtime role, so the reviewed bodies, grants and RLS apply).
// Exactly four children:
//
//	NAO-EXISTING   the Up 27 -> 28 leaves every existing Organization's saved policy and history facts unchanged, the
//	               column default stays invite_only, and the provision writer holds INSERT (enrollment_mode) only.
//	NAO-PROVISION  a newly provisioned Organization is open (created_after_ledger, resolved) with zero Workspaces and only
//	               the creator's org_owner binding.
//	NAO-ADMISSION  an open admission grants the Organization membership (org_member, organization scope) only, joins no
//	               Workspace, and the member then creates their own Workspace (group_owner bootstrap); invite_only and
//	               request_access Organizations still refuse the open kind with enrollment_closed.
//	NAO-DOWN-UP    the Down restores the 00021 body (a provision is invite_only again) and revokes the column grant; the
//	               Up again restores the open form. Each direction first refuses a drifted body, changing nothing.
//
// The clean Up and Down steps here pass only when 00028's own body pins hold: the version-27 body
// b92e32a8936f2b04b5b649a5a60613d9 (P1a′ re-derive on v27) and the version-28 body 781dd51b5fe381141dcf01ea82dc6c00
// (P1b′ derived from the exact 00028 Up literal). This file pins no further digest.
package migrate

import (
	"bytes"
	"context"
	"io"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"core/internal/tenancy"
)

const (
	noeUser       = "0e280000-0000-4000-8000-0000000000a1" // the signing-up Organization owner
	noeMember     = "0e280000-0000-4000-8000-0000000000a2" // the signed-in enrolling member
	noeRowSignup  = "0e280000-0000-4000-8000-0000000000b1"
	noeOrgInvite  = "0e280000-0000-4000-8000-0000000000c1" // existing, invite_only (the 00016 default)
	noeOrgRequest = "0e280000-0000-4000-8000-0000000000c2" // existing, request_access
	noeOrgOpen    = "0e280000-0000-4000-8000-0000000000c3" // existing, open (resolved)
	noeGroupPriv  = "0e280000-0000-4000-8000-0000000000d1" // an existing private Workspace of the open Organization
	noeRoot       = "https://signup.localhost:543"
)

const noeMemberGroup = "0e280000-0000-4000-8000-0000000000d2" // the Workspace the admitted member creates

func TestNewOrganizationOpenEnrollmentMigration(t *testing.T) {
	cfg := itConfig(t)
	ctx := context.Background()
	setup := rlsSetupConn(t, cfg)
	r := runnerFor(t, cfg, subsetFS(t, 28))
	rtRole := cfg.RuntimeRole()
	pw := cfg.Database + "_provision_writer"

	val := func(t *testing.T, q pgx.Tx, sql string, args ...any) string {
		t.Helper()
		var s string
		if err := q.QueryRow(ctx, sql, args...).Scan(&s); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
		return s
	}
	exec := func(t *testing.T, sql string, args ...any) {
		t.Helper()
		if _, err := setup.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("fixture %s: %v", sql, err)
		}
	}
	// rolledBack runs f in a setup-superuser transaction that is always rolled back.
	rolledBack := func(t *testing.T, f func(tx pgx.Tx)) {
		t.Helper()
		tx, err := setup.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		f(tx)
	}
	setRole := func(t *testing.T, tx pgx.Tx, role string) {
		t.Helper()
		if _, err := tx.Exec(ctx, `SET LOCAL ROLE `+quote(role)); err != nil {
			t.Fatalf("SET LOCAL ROLE %s: %v", role, err)
		}
	}
	resetRole := func(t *testing.T, tx pgx.Tx) {
		t.Helper()
		if _, err := tx.Exec(ctx, `RESET ROLE`); err != nil {
			t.Fatalf("RESET ROLE: %v", err)
		}
	}
	// provision runs the real eight-argument provisioning body as the provision writer in the creator's IDENTITY context.
	// Each slug provisions with a generated-shape platform label: since 00025 the provisioning INSERT policy admits only
	// platform_label ~ '^[a-z]+-[a-z]+-[0-9]{4}$' (hostname.GeneratedLabelPattern).
	labels := map[string]string{"noe-at27": "noe-before-2701", "noe-new": "noe-new-2801", "noe-adm": "noe-adm-2802",
		"noe-down": "noe-down-2702", "noe-again": "noe-again-2803"}
	provision := func(t *testing.T, tx pgx.Tx, slug string) (string, string) {
		t.Helper()
		label, ok := labels[slug]
		if !ok {
			t.Fatalf("provision %s: no generated-shape label", slug)
		}
		setRole(t, tx, pw)
		rlsContext(t, tx, noeUser, "", "", "")
		var outcome, org string
		if err := tx.QueryRow(ctx, `SELECT outcome, coalesce(organization_id::text, '') FROM app.signup_provision_organization($1, $2, $3, $4,
  $5, $6, $7, now())`, plbDigest("noe-cred"), "Noe Organization", slug, label, plbDigest("noe-intent"), plbDigest("noe-ref"),
			"https://"+label+".localhost:543").Scan(&outcome, &org); err != nil {
			t.Fatalf("provision %s: %v", slug, err)
		}
		resetRole(t, tx)
		rlsContext(t, tx, "", "", "", "")
		return outcome, org
	}
	policy := func(t *testing.T, tx pgx.Tx, org string) string {
		t.Helper()
		return val(t, tx, `SELECT format('%s|%s|%s', enrollment_mode, coalesce(enrollment_history_basis, '-'),
  (enrollment_history_resolved_at IS NULL)::text) FROM app.organizations WHERE id = $1::uuid`, org)
	}
	existing := func(t *testing.T, tx pgx.Tx) string {
		t.Helper()
		return val(t, tx, `SELECT string_agg(format('%s=%s|%s|%s', id, enrollment_mode, coalesce(enrollment_history_basis, '-'),
  coalesce(enrollment_history_resolved_at::text, '-')), ',' ORDER BY id) FROM app.organizations WHERE id IN ($1::uuid, $2::uuid, $3::uuid)`,
			noeOrgInvite, noeOrgRequest, noeOrgOpen)
	}
	// admitOpen seeds the member's enrollment session for org and runs the real open admission as the runtime role.
	admitOpen := func(t *testing.T, tx pgx.Tx, org string) string {
		t.Helper()
		cred := plbDigest("noe-enroll/" + org)
		if _, err := tx.Exec(ctx, `INSERT INTO app.enrollment_sessions (id, user_id, organization_id, origin, credential_hash, csrf_token,
  provider_session_id, expires_at) VALUES (gen_random_uuid(), $1, $2::uuid, 'https://l.example.test', $3, $4, $5, now() + interval '10 minutes')`,
			noeMember, org, cred, bytes.Repeat([]byte{0xd5}, 32), "noe-"+org); err != nil {
			t.Fatalf("fixture enrollment session: %v", err)
		}
		setRole(t, tx, rtRole)
		rlsContext(t, tx, noeMember, "", "", "")
		out := val(t, tx, `SELECT outcome FROM app.enrollment_admit($1, $2::uuid, 'open', NULL)`, cred, org)
		resetRole(t, tx)
		rlsContext(t, tx, "", "", "", "")
		return out
	}
	version := func(t *testing.T) string {
		t.Helper()
		var s string
		if err := setup.QueryRow(ctx, `SELECT max(version_id)::text FROM app.goose_db_version`).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	// provisioning reads the exact provisioning catalog beside the object snapshot: the provisioning function's owner,
	// definer flag, ACL, config and body digest; the enrollment_mode default; every app.organizations column grant
	// (grantee, privilege, grant option); and the provision writer's enrollment_mode INSERT/UPDATE/SELECT and schema CREATE.
	provisioning := func(t *testing.T) string {
		t.Helper()
		var s string
		rolledBack(t, func(tx pgx.Tx) {
			s = val(t, tx, `SELECT concat_ws('|',
  coalesce((SELECT format('%s:%s:%s:%s:%s', p.proowner::regrole::text, p.prosecdef, coalesce(p.proacl::text, '-'),
     coalesce(array_to_string(p.proconfig, ','), '-'), md5(p.prosrc)) FROM pg_proc p
    WHERE p.oid = 'app.signup_provision_organization(bytea, text, text, text, bytea, bytea, text, timestamptz)'::regprocedure), '-'),
  coalesce((SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
    WHERE d.adrelid = 'app.organizations'::regclass AND a.attname = 'enrollment_mode'), '-'),
  (SELECT coalesce(string_agg(x.k, ';' ORDER BY x.k COLLATE "C"), '-') FROM (
     SELECT a.attname || ':' || CASE e.grantee WHEN 0 THEN 'public' ELSE e.grantee::regrole::text END || ':' || e.privilege_type
              || ':' || e.is_grantable::text AS k
       FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) e
      WHERE a.attrelid = 'app.organizations'::regclass AND a.attnum > 0 AND NOT a.attisdropped) x),
  format('%s:%s:%s:%s', has_column_privilege($1::name, 'app.organizations', 'enrollment_mode', 'INSERT'),
    has_column_privilege($1::name, 'app.organizations', 'enrollment_mode', 'UPDATE'),
    has_column_privilege($1::name, 'app.organizations', 'enrollment_mode', 'SELECT'), has_schema_privilege($1::name, 'app', 'CREATE')))`, pw)
		})
		return s
	}

	// The template tip is 29, so 00029 (whose Down refuses only on Business Profile replace history, absent from the
	// template copy) steps down first through a version-29 runner, and is applied again at the very end (registered
	// first, so it runs last).
	if v := version(t); v == "29" {
		r29 := runnerFor(t, cfg, subsetFS(t, 29))
		if out := run(t, "down", func(ctx context.Context, b *bytes.Buffer) error { return r29.Down(ctx, b) }); out !=
			"rolled_back\t00029_group_business_profile_replace.sql\ncurrent_version\t28\n" {
			t.Fatalf("the real Down to 28: %q", out)
		}
		t.Cleanup(func() {
			if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r29.Up(ctx, b) }); out !=
				"applied\t00029_group_business_profile_replace.sql\ncurrent_version\t29\n" {
				t.Errorf("the Up back to 29: %q", out)
			}
		})
	}
	if v := version(t); v != "28" {
		t.Fatalf("starting version %s, want the version-28 state", v)
	}
	s28 := snapshot(t, r)
	prov28 := provisioning(t)
	if out := run(t, "down", func(ctx context.Context, b *bytes.Buffer) error { return r.Down(ctx, b) }); out !=
		"rolled_back\t00028_new_organization_open_enrollment.sql\ncurrent_version\t27\n" {
		t.Fatalf("the real Down to 27: %q", out)
	}
	prov27 := provisioning(t)
	if prov27 == prov28 {
		t.Fatalf("the provisioning catalog did not change across the Down to 27: %s", prov27)
	}

	// Seeding at 27 through the setup superuser: the two users, one pending signup row, three pre-existing Organizations
	// (one per saved mode) and a private Workspace of the open one.
	exec(t, `INSERT INTO app.users (id, display_name, status, disabled_at) VALUES ($1, 'Noe Owner', 'active', NULL), ($2, 'Noe Member', 'active', NULL)`,
		noeUser, noeMember)
	exec(t, `INSERT INTO app.signup_sessions (id, user_id, origin, credential_hash, csrf_token, provider_session_id, expires_at)
VALUES ($1, $2, $3, $4, $5, 'noe-sid', now() + interval '25 minutes')`, noeRowSignup, noeUser, noeRoot, plbDigest("noe-cred"), plbDigest("noe-csrf"))
	exec(t, `INSERT INTO app.organizations (id, name, slug, platform_label, enrollment_mode) VALUES
  ($1, 'Noe Invite', 'noe-invite', 'noe-invite-label', 'invite_only'),
  ($2, 'Noe Request', 'noe-request', 'noe-request-label', 'request_access'),
  ($3, 'Noe Open', 'noe-open', 'noe-open-label', 'open')`, noeOrgInvite, noeOrgRequest, noeOrgOpen)
	exec(t, `INSERT INTO app.groups (id, organization_id, name, slug) VALUES ($1, $2, 'Private Workspace', 'private')`, noeGroupPriv, noeOrgOpen)
	t.Cleanup(func() {
		for _, sql := range []string{
			`DELETE FROM app.signup_sessions WHERE user_id = '` + noeUser + `'`,
			`DELETE FROM app.enrollment_sessions WHERE user_id = '` + noeMember + `'`,
			`DELETE FROM app.groups WHERE organization_id IN ('` + noeOrgInvite + `', '` + noeOrgRequest + `', '` + noeOrgOpen + `')`,
			`DELETE FROM app.organizations WHERE id IN ('` + noeOrgInvite + `', '` + noeOrgRequest + `', '` + noeOrgOpen + `')`,
		} {
			_, _ = setup.Exec(context.Background(), sql)
		}
	})
	var at27 string
	rolledBack(t, func(tx pgx.Tx) { at27 = existing(t, tx) })
	// At 27 a provision is still the 00021 closed form.
	rolledBack(t, func(tx pgx.Tx) {
		if outcome, org := provision(t, tx, "noe-at27"); outcome != "created" || policy(t, tx, org) != "invite_only|created_after_ledger|false" {
			t.Fatalf("version-27 provision: %s %s, want created and invite_only", outcome, policy(t, tx, org))
		}
	})
	if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r.Up(ctx, b) }); out !=
		"applied\t00028_new_organization_open_enrollment.sql\ncurrent_version\t28\n" {
		t.Fatalf("Up 27 -> 28: %q", out)
	}

	t.Run("NAO-EXISTING", func(t *testing.T) {
		rolledBack(t, func(tx pgx.Tx) {
			if got := existing(t, tx); got != at27 {
				t.Errorf("the Up changed an existing Organization's saved policy:\n%s\nwant\n%s", got, at27)
			}
			if got := val(t, tx, `SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid
  AND a.attnum = d.adnum WHERE d.adrelid = 'app.organizations'::regclass AND a.attname = 'enrollment_mode'`); got != "'invite_only'::text" {
				t.Errorf("enrollment_mode default %q, want 'invite_only'::text", got)
			}
			if got := val(t, tx, `SELECT format('%s|%s|%s', has_column_privilege($1::name, 'app.organizations', 'enrollment_mode', 'INSERT')::text,
  has_column_privilege($1::name, 'app.organizations', 'enrollment_mode', 'UPDATE')::text,
  has_column_privilege($1::name, 'app.organizations', 'enrollment_mode', 'SELECT')::text)`,
				pw); got != "true|false|false" {
				t.Errorf("provision writer enrollment_mode INSERT|UPDATE|SELECT %s, want true|false|false", got)
			}
		})
		if got := provisioning(t); got != prov28 {
			t.Errorf("the provisioning catalog after the Up 27 -> 28 differs from the version-28 state:\n%s\n---\n%s", got, prov28)
		}
	})

	t.Run("NAO-PROVISION", func(t *testing.T) {
		rolledBack(t, func(tx pgx.Tx) {
			outcome, org := provision(t, tx, "noe-new")
			if outcome != "created" || org == "" {
				t.Fatalf("provision: %s %s, want created", outcome, org)
			}
			if got := policy(t, tx, org); got != "open|created_after_ledger|false" {
				t.Errorf("new Organization policy %s, want open|created_after_ledger|false", got)
			}
			if got := val(t, tx, `SELECT format('%s|%s', (SELECT count(*) FROM app.groups WHERE organization_id = $1::uuid),
  (SELECT string_agg(format('%s:%s:%s', subject_user_id, scope_type, role), ',') FROM app.role_bindings WHERE organization_id = $1::uuid))`, org); got !=
				"0|"+noeUser+":organization:org_owner" {
				t.Errorf("new Organization Workspaces|bindings %s, want zero Workspaces and only the creator's org_owner", got)
			}
		})
	})

	t.Run("NAO-ADMISSION", func(t *testing.T) {
		rolledBack(t, func(tx pgx.Tx) {
			_, org := provision(t, tx, "noe-adm")
			if got := admitOpen(t, tx, org); got != "admitted" {
				t.Fatalf("open admission to the new Organization: %s, want admitted", got)
			}
			if got := val(t, tx, `SELECT coalesce(string_agg(format('%s:%s:%s', scope_type, coalesce(group_id::text, '-'), role), ','), '')
  FROM app.role_bindings WHERE organization_id = $1::uuid AND subject_user_id = $2::uuid`, org, noeMember); got != "organization:-:org_member" {
				t.Errorf("member bindings after open admission %q, want the Organization membership only", got)
			}
			// The member creates their own Workspace through the runtime create path (keyed INSERT without RETURNING, then
			// the creator's own read; the group_owner bootstrap). RETURNING is refused before that binding exists.
			orgID, err := tenancy.ParseOrganizationID(org)
			if err != nil {
				t.Fatal(err)
			}
			gid := noeMemberGroup
			groupID, err := tenancy.ParseGroupID(gid)
			if err != nil {
				t.Fatal(err)
			}
			setRole(t, tx, rtRole)
			rlsContext(t, tx, noeMember, org, "", "")
			if _, err := tenancy.CreateGroupTx(ctx, tx, orgID, groupID, "Member Workspace", "member"); err != nil {
				t.Fatalf("the admitted member creates their own Workspace: %v", err)
			}
			resetRole(t, tx)
			rlsContext(t, tx, "", "", "", "")
			if got := val(t, tx, `SELECT coalesce(string_agg(format('%s:%s', scope_type, role), ',' ORDER BY scope_type), '')
  FROM app.role_bindings WHERE organization_id = $1::uuid AND subject_user_id = $2::uuid AND (group_id IS NULL OR group_id = $3::uuid)`,
				org, noeMember, gid); got != "group:group_owner,organization:org_member" {
				t.Errorf("member bindings after creating a Workspace %q, want group_owner of it and org_member", got)
			}
		})
		// Open admission to an existing open Organization binds no existing private Workspace.
		rolledBack(t, func(tx pgx.Tx) {
			if got := admitOpen(t, tx, noeOrgOpen); got != "admitted" {
				t.Fatalf("open admission to the existing open Organization: %s, want admitted", got)
			}
			if got := val(t, tx, `SELECT count(*)::text FROM app.role_bindings WHERE subject_user_id = $1::uuid AND group_id = $2::uuid`,
				noeMember, noeGroupPriv); got != "0" {
				t.Errorf("open admission bound the member to an existing private Workspace (%s rows)", got)
			}
		})
		// invite_only and request_access are unchanged: the open kind is closed, nothing is written.
		for _, org := range []string{noeOrgInvite, noeOrgRequest} {
			rolledBack(t, func(tx pgx.Tx) {
				if got := admitOpen(t, tx, org); got != "enrollment_closed" {
					t.Errorf("open admission to %s: %s, want enrollment_closed", org, got)
				}
				if got := val(t, tx, `SELECT count(*)::text FROM app.role_bindings WHERE organization_id = $1::uuid AND subject_user_id = $2::uuid`,
					org, noeMember); got != "0" {
					t.Errorf("a refused admission to %s wrote %s bindings", org, got)
				}
			})
		}
	})

	t.Run("NAO-DOWN-UP", func(t *testing.T) {
		// refusesDrift changes the provisioning body in place, expects the migration step to refuse it at the unchanged
		// version, then restores the exact body.
		refusesDrift := func(step func(context.Context, io.Writer) error, want string) {
			t.Helper()
			at := version(t)
			var def string
			if err := setup.QueryRow(ctx, `SELECT pg_get_functiondef($1::regprocedure)`,
				`app.signup_provision_organization(bytea, text, text, text, bytea, bytea, text, timestamptz)`).Scan(&def); err != nil {
				t.Fatal(err)
			}
			drifted := strings.Replace(def, "'signup context refused'", "'signup context refused (drift)'", 1)
			if drifted == def {
				t.Fatal("the drift marker is absent from the provisioning body")
			}
			exec(t, drifted)
			err := step(ctx, &bytes.Buffer{})
			exec(t, def)
			if err == nil || !strings.Contains(err.Error(), want) {
				t.Fatalf("drifted body at %s: %v, want %q", at, err, want)
			}
			if got := version(t); got != at {
				t.Fatalf("the refused step moved the version from %s to %s", at, got)
			}
		}
		refusesDrift(r.Down, "version-28 precondition: the provisioning body is not the reviewed open form")
		if got := provisioning(t); got != prov28 {
			t.Errorf("the provisioning catalog after the refused Down differs from the version-28 state:\n%s\n---\n%s", got, prov28)
		}
		if out := run(t, "down", func(ctx context.Context, b *bytes.Buffer) error { return r.Down(ctx, b) }); out !=
			"rolled_back\t00028_new_organization_open_enrollment.sql\ncurrent_version\t27\n" {
			t.Fatalf("Down 28 -> 27: %q", out)
		}
		if got := provisioning(t); got != prov27 {
			t.Errorf("the provisioning catalog after the Down differs from the version-27 state:\n%s\n---\n%s", got, prov27)
		}
		rolledBack(t, func(tx pgx.Tx) {
			if _, org := provision(t, tx, "noe-down"); policy(t, tx, org) != "invite_only|created_after_ledger|false" {
				t.Errorf("provision after the Down: %s, want invite_only", policy(t, tx, org))
			}
			if got := val(t, tx, `SELECT has_column_privilege($1::name, 'app.organizations', 'enrollment_mode', 'INSERT')::text`, pw); got != "false" {
				t.Errorf("provision writer INSERT (enrollment_mode) after the Down: %s, want false", got)
			}
			if got := existing(t, tx); got != at27 {
				t.Errorf("the Down changed an existing Organization's saved policy:\n%s\nwant\n%s", got, at27)
			}
		})
		refusesDrift(r.Up, "version-27 precondition: the provisioning body or the provision writer's enrollment_mode privileges differ")
		if got := provisioning(t); got != prov27 {
			t.Errorf("the provisioning catalog after the refused Up differs from the version-27 state:\n%s\n---\n%s", got, prov27)
		}
		if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r.Up(ctx, b) }); out !=
			"applied\t00028_new_organization_open_enrollment.sql\ncurrent_version\t28\n" {
			t.Fatalf("Up 27 -> 28 again: %q", out)
		}
		if got := snapshot(t, r); got != s28 {
			t.Errorf("the object snapshot after the Up again differs from the version-28 state:\n%s\n---\n%s", got, s28)
		}
		if got := provisioning(t); got != prov28 {
			t.Errorf("the provisioning catalog after the Up again differs from the version-28 state:\n%s\n---\n%s", got, prov28)
		}
		rolledBack(t, func(tx pgx.Tx) {
			if _, org := provision(t, tx, "noe-again"); policy(t, tx, org) != "open|created_after_ledger|false" {
				t.Errorf("provision after the Up again: %s, want open", policy(t, tx, org))
			}
		})
	})
}
