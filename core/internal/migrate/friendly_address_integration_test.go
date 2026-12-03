//go:build integration

// OS008 (00025_friendly_address.sql), ported from Beginify G123. Both tests start from a reset database migrated to 24.
//
// TestFriendlyAddressCatalog pins the exact version-25 delta over the unchanged version-24 catalog. Children:
//
//	CT-FA-1  the namesCatalog delta is exactly faWantDelta and the version-25 metadata holds.
//	CT-FA-2  the four version-25 bodies (slug guard, capture, reader, attribution) are the reviewed migration text and
//	         carry the reviewed md5 pins; the reader is the auth reader's STABLE SECURITY DEFINER with the pinned
//	         search_path and the capture is an owner-owned SECURITY INVOKER.
//	CT-FA-3  grants: the column is UPDATE for the runtime and SELECT for the auth reader only; the reader is EXECUTE for
//	         the runtime only; the column is NOT NULL DEFAULT false.
//
// TestFriendlyAddressMigration is the feasibility proof of the migration and its namespace invariant. It seeds
// Organizations holding every pre-rule label shape at 24 with the setup superuser, applies the Up and checks every claim
// under the real roles, then walks the Down/Up ladder. Children:
//
//	A1-SHAPE   the SQL expression of 00025 answers every hostname.GeneratedLabelShapeVectors entry exactly as
//	           hostname.GeneratedLabelShape does, and the reader body and the deparsed policy carry the pattern once.
//	A1-READER  as the runtime: flag on and eligible answers the Organization's own label (pre-rule labels included);
//	           flag off, a slug in G, a slug equal to another Organization's label (which app.hostname_state still routes
//	           to that other Organization), a changed slug, a NULL slug and a NULL label answer no row.
//	A1-POLICY  the existing rows survive the Up unchanged with the flag off; the provision writer is refused 42501 for a
//	           label outside G and creates the Organization for a label in G; setup-side inserts outside G succeed.
//	A1-LADDER  a retained friendly address audit row refuses the Down at version 25; the clean Down restores the
//	           version-24 catalog, the version-21 policy text and the 00011 slug guard; the Up again restores version 25.
package migrate

import (
	"bytes"
	"context"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"core/internal/hostname"
)

const (
	fauUser    = "0f008000-0000-4000-8000-0000000000a1" // the signing-up owner of A1-POLICY
	fauSignup  = "0f008000-0000-4000-8000-0000000000b1" // its pending signup row
	fauHex     = "0f008000-0000-4000-8000-0000000000c1" // 40-hex backfill label, flag on: eligible
	fauBase32  = "0f008000-0000-4000-8000-0000000000c2" // 26-character base32 label, flag on: eligible
	fauOrgA    = "0f008000-0000-4000-8000-0000000000c3" // org-a style fixed label, flag off
	fauVictim  = "0f008000-0000-4000-8000-0000000000c4" // holds the pre-rule label fau-shadow
	fauShadow  = "0f008000-0000-4000-8000-0000000000c5" // slug fau-shadow, flag on: another Organization's label
	fauInG     = "0f008000-0000-4000-8000-0000000000c6" // slug in G, flag on
	fauNoLabel = "0f008000-0000-4000-8000-0000000000c7" // NULL label, flag on
	fauRoot    = "https://localhost:543"
	fauAudit   = "0f008000-0000-4000-8000-0000000000e1" // the planted audit row of A1-LADDER

	fauGuard24 = "da36efd5c7636bd0ea41cdc87a075285" // the 00011 slug guard
	fauGuard25 = "c39a1c8e8a854f16ff51ada29d59b9b3"
	fauCapture = "c6f557fbd6f6d9d71c73c0630dd2c053"
	fauReader  = "3af66f48fc4698d559f95171e388131d"
	fauAttr25  = "18b71bdefeedc7b473a0e721567d2d64"
)

var (
	fauHexLabel    = "fa55" + strings.Repeat("0", 35) + "1" // 40 hex characters (the 00021 backfill shape)
	fauBase32Label = "fa55" + strings.Repeat("a", 21) + "2" // 26 lowercase base32 characters
	fauAllOrgs     = []string{fauHex, fauBase32, fauOrgA, fauVictim, fauShadow, fauInG, fauNoLabel}
)

// faWantDelta is the exact set of namesCatalog keys version 25 adds or changes over version 24.
var faWantDelta = []string{
	"acl:app.organizations.friendly_address", "col:app.organizations.friendly_address", "con:audit.events.events_reason_valid",
	"fn:app.friendly_address_target(text)", "fn:app.organizations_slug_guard()", "fn:audit.capture_organization_friendly_address()",
	"fn:audit.events_attribute()", "pol:app.organizations.organizations_provision_insert",
	"trg:app.organizations.audit_capture_friendly_address",
}

func TestFriendlyAddressCatalog(t *testing.T) {
	cfg := itConfig(t)
	ctx := context.Background()
	reset(t, cfg)
	objRunUp(t, runnerFor(t, cfg, subsetFS(t, 24)), "current_version\t24\n")
	cat := catalogConn(t, cfg)
	n24 := namesCatalog(t, cat)
	r := runnerFor(t, cfg, subsetFS(t, 25))
	objRunUp(t, r, "applied\t00025_friendly_address.sql\ncurrent_version\t25\n")
	n25 := namesCatalog(t, cat)
	o, rt, ar := cfg.OwnerRole(), cfg.RuntimeRole(), cfg.Database+"_auth_reader"
	one := func(t *testing.T, sql string, args ...any) string {
		t.Helper()
		var s *string
		if err := cat.QueryRow(ctx, sql, args...).Scan(&s); err != nil {
			t.Fatalf("catalog %s: %v", sql, err)
		}
		if s == nil {
			return ""
		}
		return *s
	}

	t.Run("CT-FA-1 the exact version-25 delta on the unchanged version-24 catalog", func(t *testing.T) {
		if got := namesDelta(n24, n25); !slices.Equal(got, faWantDelta) {
			t.Errorf("version-24 -> 25 delta:\n got %v\nwant %v", got, faWantDelta)
		}
		metadataThroughVersion25(t, cfg, r)
	})

	t.Run("CT-FA-2 the reviewed bodies and their definers", func(t *testing.T) {
		for _, c := range []struct{ proc, marker, md5 string }{
			{"app.organizations_slug_guard()", "CREATE OR REPLACE FUNCTION app.organizations_slug_guard()", fauGuard25},
			{"audit.capture_organization_friendly_address()", "CREATE FUNCTION audit.capture_organization_friendly_address()", fauCapture},
			{"app.friendly_address_target(text)", "CREATE FUNCTION app.friendly_address_target(", fauReader},
			{"audit.events_attribute()", "CREATE OR REPLACE FUNCTION audit.events_attribute()", fauAttr25},
		} {
			if got := one(t, `SELECT md5(prosrc) FROM pg_proc WHERE oid = $1::regprocedure`, c.proc); got != c.md5 {
				t.Errorf("%s md5 %s, want %s", c.proc, got, c.md5)
			}
			if got := md5hex(migBody(t, "00025_friendly_address.sql", c.marker)); got != c.md5 {
				t.Errorf("%s migration text md5 %s, want %s", c.proc, got, c.md5)
			}
		}
		if got := one(t, `SELECT format('%s|%s|%s|%s|%s', p.proowner = $1::regrole, p.prosecdef, p.provolatile, p.proconfig::text,
  pg_get_function_result(p.oid)) FROM pg_proc p WHERE p.oid = 'app.friendly_address_target(text)'::regprocedure`, ar); got !=
			`t|t|s|{"search_path=pg_catalog, pg_temp"}|TABLE(platform_label text)` {
			t.Errorf("reader definition %s", got)
		}
		if got := one(t, `SELECT format('%s|%s|%s', p.proowner = $1::regrole, p.prosecdef, p.proconfig::text) FROM pg_proc p
 WHERE p.oid = 'audit.capture_organization_friendly_address()'::regprocedure`, o); got != `t|f|{"search_path=pg_catalog, pg_temp"}` {
			t.Errorf("capture definition %s", got)
		}
	})

	t.Run("CT-FA-3 grants and the column", func(t *testing.T) {
		if got := one(t, `SELECT string_agg(CASE a.grantee WHEN $1::regrole THEN 'rt' WHEN $2::regrole THEN 'ar' ELSE a.grantee::regrole::text END
  || ':' || a.privilege_type, ';' ORDER BY a.privilege_type) FROM pg_attribute at CROSS JOIN LATERAL aclexplode(at.attacl) a
 WHERE at.attrelid = 'app.organizations'::regclass AND at.attname = 'friendly_address'`, rt, ar); got != "ar:SELECT;rt:UPDATE" {
			t.Errorf("friendly_address column grants %q, want ar:SELECT;rt:UPDATE", got)
		}
		if got := one(t, `SELECT string_agg(CASE a.grantee WHEN 0 THEN 'public' WHEN $1::regrole THEN 'rt' ELSE a.grantee::regrole::text END
  || ':' || a.privilege_type, ';' ORDER BY a.grantee, a.privilege_type) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
 WHERE p.oid = 'app.friendly_address_target(text)'::regprocedure AND a.grantee <> p.proowner`, rt); got != "rt:EXECUTE" {
			t.Errorf("reader EXECUTE grants %q, want rt:EXECUTE only", got)
		}
		for _, role := range []string{o, cfg.MigratorRole(), cfg.RetentionRole(), cfg.Database + "_policy_reader", cfg.Database + "_claim_writer",
			cfg.Database + "_provision_writer"} {
			if got := one(t, `SELECT has_function_privilege($1, 'app.friendly_address_target(text)', 'EXECUTE')::text`, role); got != "false" {
				t.Errorf("%s EXECUTE on the reader = %s, want false", role, got)
			}
		}
		if got := one(t, `SELECT format('%s|%s|%s', format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid))
  FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
 WHERE a.attrelid = 'app.organizations'::regclass AND a.attname = 'friendly_address'`); got != "boolean|t|false" {
			t.Errorf("friendly_address column %q, want boolean|t|false", got)
		}
	})
}

func TestFriendlyAddressMigration(t *testing.T) {
	cfg := itConfig(t)
	ctx := context.Background()
	reset(t, cfg)
	objRunUp(t, runnerFor(t, cfg, subsetFS(t, 24)), "current_version\t24\n")
	setup := rlsSetupConn(t, cfg)
	rt := rlsRuntimeConn(t, cfg)
	own := rlsOwnerConn(t, cfg)
	r := runnerFor(t, cfg, subsetFS(t, 25))
	pw := cfg.Database + "_provision_writer"
	ar := cfg.Database + "_auth_reader"
	pattern := "'" + hostname.GeneratedLabelPattern + "'"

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
	// replica runs fixture writes with triggers suspended (fixture setup only, never an assertion).
	replica := func(t *testing.T, sql string, args ...any) {
		t.Helper()
		tx, err := setup.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if _, err := tx.Exec(ctx, `SET LOCAL session_replication_role = replica`); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("fixture %s: %v (SQLSTATE %s)", sql, err, sqlstateOf(err))
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
	}
	version := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT max(version_id)::text FROM app.goose_db_version`)
	}
	policy := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT pg_get_expr(polwithcheck, polrelid) FROM pg_policy
 WHERE polrelid = 'app.organizations'::regclass AND polname = 'organizations_provision_insert'`)
	}
	guard := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.organizations_slug_guard()'::regprocedure`)
	}
	rows := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT string_agg(format('%s=%s|%s|%s', id, name, coalesce(slug, '-'), coalesce(platform_label, '-')), ',' ORDER BY id)
  FROM app.organizations WHERE id = ANY ($1::uuid[])`, fauAllOrgs)
	}
	// target calls the reader as the runtime (its only grantee); every answered label, comma-joined.
	target := func(t *testing.T, slug any) string {
		t.Helper()
		var s string
		if err := rt.QueryRow(ctx, `SELECT coalesce(string_agg(platform_label, ','), '') FROM app.friendly_address_target($1::text)`, slug).Scan(&s); err != nil {
			t.Fatalf("runtime app.friendly_address_target(%v): %v (SQLSTATE %s)", slug, err, sqlstateOf(err))
		}
		return s
	}

	s24, pol24, guard24 := snapshot(t, r), policy(t), guard(t)
	if guard24 != fauGuard24 {
		t.Fatalf("slug guard at 24 = %s, want the 00011 body %s", guard24, fauGuard24)
	}

	// Seeding at 24 through the setup superuser: every pre-rule label shape, the shadow pair, a NULL label and the
	// provisioning user with one pending signup row.
	replica(t, `INSERT INTO app.organizations (id, name, slug, platform_label) VALUES
  ($1, 'Fau Hex', 'fau-agency', $8), ($2, 'Fau Base32', 'fau-base', $9), ($3, 'Fau Org A', 'fau-orga', 'fau-org-a'),
  ($4, 'Fau Victim', 'fau-victim', 'fau-shadow'), ($5, 'Fau Shadow', 'fau-shadow', 'fa55-shadow-label'),
  ($6, 'Fau In G', 'calm-heron-5501', 'fa55-in-g-label'), ($7, 'Fau No Label', 'fau-nolabel', NULL)`,
		fauHex, fauBase32, fauOrgA, fauVictim, fauShadow, fauInG, fauNoLabel, fauHexLabel, fauBase32Label)
	replica(t, `INSERT INTO app.users (id, display_name, status, disabled_at) VALUES ($1, 'Fau Owner', 'active', NULL)`, fauUser)
	replica(t, `INSERT INTO app.signup_sessions (id, user_id, origin, credential_hash, csrf_token, provider_session_id, expires_at)
VALUES ($1, $2, $3, $4, $5, 'fau-sid', now() + interval '25 minutes')`, fauSignup, fauUser, fauRoot, plbDigest("fau-cred"), plbDigest("fau-csrf"))
	rows24 := rows(t)

	if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r.Up(ctx, b) }); out !=
		"applied\t00025_friendly_address.sql\ncurrent_version\t25\n" {
		t.Fatalf("Up 24 -> 25: %q", out)
	}
	s25, pol25 := snapshot(t, r), policy(t)

	t.Run("A1-SHAPE", func(t *testing.T) {
		if hostname.GeneratedLabelPattern != `^[a-z]+-[a-z]+-[0-9]{4}$` {
			t.Fatalf("hostname.GeneratedLabelPattern = %q", hostname.GeneratedLabelPattern)
		}
		for _, v := range hostname.GeneratedLabelShapeVectors {
			sqlGot := val(t, `SELECT (($1::text COLLATE "C") ~ '^[a-z]+-[a-z]+-[0-9]{4}$')::text`, v.Label)
			if goGot := hostname.GeneratedLabelShape(v.Label); sqlGot != map[bool]string{true: "true", false: "false"}[goGot] || goGot != v.InShape {
				t.Errorf("%q: SQL %s, Go %v, table %v", v.Label, sqlGot, goGot, v.InShape)
			}
		}
		if src := val(t, `SELECT prosrc FROM pg_proc WHERE oid = 'app.friendly_address_target(text)'::regprocedure`); strings.Count(src, pattern) != 1 {
			t.Errorf("the reader body carries the pattern %d times, want 1:\n%s", strings.Count(src, pattern), src)
		}
		if strings.Count(pol25, pattern+"::text") != 1 {
			t.Errorf("the provisioning policy carries the pattern %d times, want 1: %s", strings.Count(pol25, pattern+"::text"), pol25)
		}
	})

	t.Run("A1-READER", func(t *testing.T) {
		replica(t, `UPDATE app.organizations SET friendly_address = true WHERE id IN ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)`,
			fauHex, fauBase32, fauShadow, fauInG, fauNoLabel)
		for _, c := range []struct {
			what string
			slug any
			want string
		}{
			{"flag on, 40-hex label", "fau-agency", fauHexLabel},
			{"flag on, base32 label", "fau-base", fauBase32Label},
			{"flag off", "fau-orga", ""},
			{"slug in G with the flag on", "calm-heron-5501", ""},
			{"slug equal to another Organization's pre-rule label", "fau-shadow", ""},
			{"NULL label with the flag on", "fau-nolabel", ""},
			{"NULL slug", nil, ""},
			{"unknown slug", "fau-unknown", ""},
			{"a label is not a slug", fauHexLabel, ""},
		} {
			if got := target(t, c.slug); got != c.want {
				t.Errorf("%s: app.friendly_address_target(%v) = %q, want %q", c.what, c.slug, got, c.want)
			}
		}
		// The shadowed slug still routes, by the exact label, to the Organization that holds it.
		if got := val(t, `SELECT string_agg(organization_id::text, ',') FROM app.hostname_state('platform', 'fau-shadow')`); got != fauVictim {
			t.Errorf("app.hostname_state('platform', 'fau-shadow') = %q, want the label holder %s", got, fauVictim)
		}
		// A changed slug: the old slug answers nothing, the new one the same label.
		replica(t, `UPDATE app.organizations SET slug = 'fau-agency-renamed' WHERE id = $1::uuid`, fauHex)
		if got, now := target(t, "fau-agency"), target(t, "fau-agency-renamed"); got != "" || now != fauHexLabel {
			t.Errorf("after a slug change: old slug %q, new slug %q; want none and %s", got, now, fauHexLabel)
		}
		replica(t, `UPDATE app.organizations SET slug = 'fau-agency' WHERE id = $1::uuid`, fauHex)
		replica(t, `UPDATE app.organizations SET friendly_address = false WHERE id = ANY ($1::uuid[])`, fauAllOrgs)
	})

	t.Run("A1-POLICY", func(t *testing.T) {
		if got := rows(t); got != rows24 {
			t.Errorf("the Up changed existing Organizations:\n%s\nwant\n%s", got, rows24)
		}
		if got := val(t, `SELECT count(*)::text FROM app.organizations WHERE id = ANY ($1::uuid[]) AND friendly_address`, fauAllOrgs); got != "0" {
			t.Errorf("%s existing Organizations have the flag on after the Up, want 0", got)
		}
		// I1 deparse: the version-21 text plus the shape term (the exact deparsed literal is first observed here).
		if want := strings.TrimSuffix(pol24, ")") + " AND (platform_label ~ " + pattern + "::text))"; pol25 != want {
			t.Errorf("provisioning policy at 25:\n%s\nwant the version-21 text plus the shape term:\n%s", pol25, want)
		}
		if got := val(t, `SELECT polroles::regrole[]::text FROM pg_policy WHERE polrelid = 'app.organizations'::regclass
  AND polname = 'organizations_provision_insert'`); got != "{"+pw+"}" {
			t.Errorf("provisioning policy roles %s, want the provision writer only", got)
		}
		// provision runs the unchanged eight-argument body as the provision writer (owner session, SET LOCAL ROLE) in the
		// creator's IDENTITY context and returns its SQLSTATE ("" on success) and outcome. A refusal rolls back to the
		// savepoint; a success releases it so the created row stays visible to the read-back (the outer transaction still
		// rolls back).
		provision := func(t *testing.T, tx pgx.Tx, slug, label string) (string, string) {
			t.Helper()
			plbSetRole(t, tx, pw)
			rlsContext(t, tx, fauUser, "", "", "")
			sp, err := tx.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = sp.Rollback(ctx) }()
			var outcome string
			err = sp.QueryRow(ctx, `SELECT outcome FROM app.signup_provision_organization($1, 'Fau Org', $2, $3, $4, $5, $6, now())`,
				plbDigest("fau-cred"), slug, label, plbDigest("fau-intent"), plbDigest("fau-ref"), "https://"+label+".localhost:543").Scan(&outcome)
			if err == nil {
				if cerr := sp.Commit(ctx); cerr != nil {
					t.Fatalf("release the provision savepoint: %v", cerr)
				}
			}
			return sqlstateOf(err), outcome
		}
		for _, c := range []struct {
			label, state, outcome string
		}{
			{"fau-plain-label", "42501", ""},
			{"fa55" + strings.Repeat("b", 36), "42501", ""},
			{"brave-otter-55", "42501", ""},
			{"brave-otter-5501", "", "created"},
		} {
			tx, err := own.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			state, outcome := provision(t, tx, "fau-new", c.label)
			if state != c.state || outcome != c.outcome {
				t.Errorf("provision with label %q: SQLSTATE %q outcome %q, want %q %q", c.label, state, outcome, c.state, c.outcome)
			}
			if c.state == "" {
				// Read back as the auth reader (SELECT on slug, platform_label and friendly_address), as the 00021 test
				// does: RESET ROLE would return to the migrator login, which has no USAGE on schema app.
				plbSetRole(t, tx, ar)
				var got string
				if err := tx.QueryRow(ctx, `SELECT format('%s|%s', platform_label, friendly_address::text) FROM app.organizations WHERE slug = 'fau-new'`).Scan(&got); err != nil ||
					got != c.label+"|false" {
					t.Errorf("provisioned Organization %q (%v), want %s|false", got, err, c.label)
				}
			}
			_ = tx.Rollback(ctx)
		}
		// Setup-side (superuser, migration and seed) writes are not subject to the writer-only policy.
		tx, err := setup.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if st := plbAttempt(t, tx, `INSERT INTO app.organizations (id, name, slug, platform_label) VALUES (gen_random_uuid(), 'Fau Seed', 'fau-seed', 'fau-seed-label')`); st != "" {
			t.Errorf("setup-side insert of a label outside G: SQLSTATE %s, want success", st)
		}
		_ = tx.Rollback(ctx)
	})

	t.Run("A1-LADDER", func(t *testing.T) {
		down := func() (string, error) {
			var b bytes.Buffer
			err := r.Down(ctx, &b)
			return b.String(), err
		}
		// Mixed history: a retained friendly address audit row (planted with triggers suspended) refuses the Down.
		for _, reason := range []string{"friendly_address_enabled", "friendly_address_disabled"} {
			replica(t, `INSERT INTO audit.events (id, action, outcome, actor_kind, reason, organization_id, resource_type, resource_id)
VALUES ($1, 'organization.policy_changed', 'success', 'system', $2, $3, 'organization', $3)`, fauAudit, reason, fauHex)
			if out, err := down(); err == nil ||
				!strings.Contains(err.Error(), "refusing to roll back 00025: 1 friendly address audit rows (their history is never discarded)") {
				t.Errorf("down with a %s row: %q %v, want the history refusal", reason, out, err)
			}
			if v := version(t); v != "25" {
				t.Fatalf("the refused Down moved the version to %s", v)
			}
			if got := val(t, `SELECT count(*)::text FROM audit.events WHERE id = $1`, fauAudit); got != "1" {
				t.Errorf("the refused Down left %s copies of the %s row, want 1 (never deleted)", got, reason)
			}
			replica(t, `DELETE FROM audit.events WHERE id = $1`, fauAudit)
			if got := snapshot(t, r); got != s25 {
				t.Errorf("a refused Down changed the version-25 catalog")
			}
		}

		if out := run(t, "down", func(ctx context.Context, b *bytes.Buffer) error { return r.Down(ctx, b) }); out !=
			"rolled_back\t00025_friendly_address.sql\ncurrent_version\t24\n" {
			t.Fatalf("Down 25 -> 24: %q", out)
		}
		if got := policy(t); got != pol24 {
			t.Errorf("the Down did not restore the version-21 policy text:\n%s\nwant\n%s", got, pol24)
		}
		if got := guard(t); got != guard24 {
			t.Errorf("slug guard after the Down = %s, want the 00011 body %s", got, guard24)
		}
		if got := snapshot(t, r); got != s24 {
			t.Errorf("the catalog after the Down differs from version 24:\n%s\n---\n%s", got, s24)
		}
		if got := rows(t); got != rows24 {
			t.Errorf("the Down changed existing Organizations:\n%s\nwant\n%s", got, rows24)
		}
		if got := val(t, `SELECT (to_regprocedure('app.friendly_address_target(text)') IS NULL
  AND to_regprocedure('audit.capture_organization_friendly_address()') IS NULL
  AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'app.organizations'::regclass AND attname = 'friendly_address' AND NOT attisdropped))::text`); got != "true" {
			t.Errorf("a version-25 object survives the Down")
		}

		if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r.Up(ctx, b) }); out !=
			"applied\t00025_friendly_address.sql\ncurrent_version\t25\n" {
			t.Fatalf("Up 24 -> 25 again: %q", out)
		}
		if got := snapshot(t, r); got != s25 {
			t.Errorf("the catalog after the Up again differs from version 25:\n%s\n---\n%s", got, s25)
		}
		if got := policy(t); got != pol25 {
			t.Errorf("provisioning policy after the Up again:\n%s\nwant\n%s", got, pol25)
		}
	})
}
