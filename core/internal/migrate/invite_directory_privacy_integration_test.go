//go:build integration

// OS009 (00026_invite_directory_privacy.sql), ported from Beginify G124. The test starts from a reset database migrated
// to 25. Children (check invite-privacy-catalog):
//
//	up_from_25              the Up moves 25 -> 26; the namesCatalog delta is exactly the candidate reader and the
//	                        invitations insert policy; the reader carries the narrowed admission and keeps its definer,
//	                        owner, configuration and ACL; the insert policy's Group branch requires MGR AND (GMGR OR OVR);
//	                        the version-26 metadata holds (97 relations).
//	down_empty_restores_25  the Down restores the exact version-25 catalog, the 00023 reader body (md5) and the 00017
//	                        policy text; the Up again restores the exact version-26 catalog.
package migrate

import (
	"bytes"
	"context"
	"strings"
	"testing"
)

// ipcCandidates25 is md5(prosrc) of the 00023 candidate reader (pinned by the 00023 postcondition inventory).
const ipcCandidates25 = "71d009452af524e1c92b78c7cb79ca9e"

func TestInviteDirectoryPrivacyMigration(t *testing.T) {
	cfg := itConfig(t)
	ctx := context.Background()
	reset(t, cfg)
	objRunUp(t, runnerFor(t, cfg, subsetFS(t, 25)), "current_version\t25\n")
	cat := catalogConn(t, cfg)
	setup := rlsSetupConn(t, cfg)
	r := runnerFor(t, cfg, subsetFS(t, 26))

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
	reader := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT format('%s|%s|%s|%s|%s|%s', md5(p.prosrc), p.proowner::regrole, p.prosecdef, p.provolatile,
  array_to_string(p.proconfig, ','), p.proacl) FROM pg_proc p WHERE p.oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure`)
	}
	insertPolicy := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT pg_get_expr(polwithcheck, polrelid) FROM pg_policy
 WHERE polrelid = 'app.invitations'::regclass AND polname = 'invitations_insert'`)
	}
	otherPolicies := func(t *testing.T) string {
		t.Helper()
		return val(t, `SELECT string_agg(polname || ':' || coalesce(pg_get_expr(polqual, polrelid), '-') || ':' ||
  coalesce(pg_get_expr(polwithcheck, polrelid), '-'), ';' ORDER BY polname COLLATE "C")
  FROM pg_policy WHERE polrelid = 'app.invitations'::regclass AND polname <> 'invitations_insert'`)
	}

	n25, s25, reader25, pol25, others25 := namesCatalog(t, cat), snapshot(t, r), reader(t), insertPolicy(t), otherPolicies(t)
	if !strings.HasPrefix(reader25, ipcCandidates25+"|") {
		t.Fatalf("candidate reader at 25 = %s, want the 00023 body %s", reader25, ipcCandidates25)
	}
	if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r.Up(ctx, b) }); out !=
		"applied\t00026_invite_directory_privacy.sql\ncurrent_version\t26\n" {
		t.Fatalf("Up 25 -> 26: %q", out)
	}
	n26, s26, reader26, pol26 := namesCatalog(t, cat), snapshot(t, r), reader(t), insertPolicy(t)

	t.Run("up_from_25", func(t *testing.T) {
		delta := namesDelta(n25, n26)
		if len(delta) != 2 || !strings.HasPrefix(delta[0], "fn:app.rls_group_invitation_candidates(") ||
			delta[1] != "pol:app.invitations.invitations_insert" {
			t.Errorf("version-25 -> 26 delta = %v, want the candidate reader and invitations_insert only", delta)
		}
		_, rest25, _ := strings.Cut(reader25, "|")
		md5_26, rest26, _ := strings.Cut(reader26, "|")
		if md5_26 == ipcCandidates25 || rest26 != rest25 {
			t.Errorf("candidate reader at 26 = %s; want a new body with the version-25 owner, definer, volatility, configuration and ACL %s", reader26, rest25)
		}
		body := val(t, `SELECT prosrc FROM pg_proc WHERE oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure`)
		if !strings.Contains(body, "OR NOT coalesce(r IN ('org_owner', 'org_admin')\n                     AND (app.rls_group_role(p_group) IN ('group_owner', 'group_admin')") ||
			strings.Contains(body, "G060: the Organization path only with the override") ||
			!strings.Contains(body, "LIMIT least(p_limit, 101)") {
			t.Errorf("candidate reader at 26 does not carry exactly the narrowed admission:\n%s", body)
		}
		// The Group branch: MGR, then (GMGR OR OVR); version 25 had (GMGR OR (MGR AND OVR)).
		// pg_get_expr deparses an IN list as "= ANY (ARRAY[...])".
		if pol26 == pol25 || strings.Count(pol26, "rls_org_role()") != 2 ||
			!strings.Contains(pol26, "= ANY (ARRAY['group_owner'::text, 'group_admin'::text])) OR COALESCE(") {
			t.Errorf("invitations_insert at 26:\n%s\n(version 25:\n%s)", pol26, pol25)
		}
		if got := otherPolicies(t); got != others25 {
			t.Errorf("the other invitations policies changed:\n%s\nwant\n%s", got, others25)
		}
		metadataThroughVersion26(t, cfg, r)
	})

	t.Run("down_empty_restores_25", func(t *testing.T) {
		if out := run(t, "down", func(ctx context.Context, b *bytes.Buffer) error { return r.Down(ctx, b) }); out !=
			"rolled_back\t00026_invite_directory_privacy.sql\ncurrent_version\t25\n" {
			t.Fatalf("Down 26 -> 25: %q", out)
		}
		if got := reader(t); got != reader25 {
			t.Errorf("candidate reader after the Down = %s, want %s", got, reader25)
		}
		if got := insertPolicy(t); got != pol25 {
			t.Errorf("invitations_insert after the Down:\n%s\nwant the 00017 text\n%s", got, pol25)
		}
		if got := snapshot(t, r); got != s25 {
			t.Errorf("the catalog after the Down differs from version 25:\n%s\n---\n%s", got, s25)
		}
		if out := run(t, "up", func(ctx context.Context, b *bytes.Buffer) error { return r.Up(ctx, b) }); out !=
			"applied\t00026_invite_directory_privacy.sql\ncurrent_version\t26\n" {
			t.Fatalf("Up 25 -> 26 again: %q", out)
		}
		if got := snapshot(t, r); got != s26 {
			t.Errorf("the catalog after the Up again differs from version 26:\n%s\n---\n%s", got, s26)
		}
		if got := reader(t); got != reader26 {
			t.Errorf("candidate reader after the Up again = %s, want %s", got, reader26)
		}
	})
}
