//go:build integration

// OS008 (Plan r3 §4.1, §6.1; migration 00025), the port of Beginify G123: TestFriendlyAddress drives the Organization
// address shortcut through the real guarded facade under the attested runtime role at version 25. Children:
//
//	FA-ROLES       owner and admin may set (the admin's flag write passes the widened slug guard); a member and a Group
//	               owner may read but not set (forbidden, zero effect).
//	FA-ELIGIBILITY an enable without a slug or label, or for a slug some Organization holds as its platform label, is the
//	               one generic conflict friendly_address_unavailable with nothing stored; a flag left on for a name that
//	               became ineligible reads back not routable and the database reader answers no row.
//	FA-AUDIT       exactly one organization.policy_changed row per effective change with the matching reason; an
//	               idempotent repeat writes none.
//	FA-DECISION    the decision records carry organization.get_policy (organization.read) and organization.set_policy
//	               (organization.manage_domains) and never the slug or the label.
package access

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"core/internal/hostname"
	"core/internal/tenancy"
)

func TestFriendlyAddress(t *testing.T) {
	e := setupIT(t)
	ctx := context.Background()
	w := e.domWorld(t)
	cfg := hostname.Config{BaseDomain: "localhost", Port: "543", CNAMETarget: "edge.localhost"}
	octx, otc := e.as(t, w.owner, w.org)
	actx, atc := e.as(t, w.admin, w.org)

	// audit counts the Organization's friendly address audit rows by reason (attested superuser read).
	audit := func(t *testing.T) string {
		t.Helper()
		var s string
		if err := e.setup.QueryRow(ctx, `SELECT format('enabled=%s disabled=%s', count(*) FILTER (WHERE reason = 'friendly_address_enabled'),
  count(*) FILTER (WHERE reason = 'friendly_address_disabled')) FROM audit.events
 WHERE action = 'organization.policy_changed' AND outcome = 'success' AND organization_id = $1::text::uuid
   AND resource_type = 'organization' AND resource_id = $1::text::uuid AND reason LIKE 'friendly\_address\_%'`, w.org.String()).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	// shadow sets org's platform label to l as the attested superuser with triggers suspended for this statement (fixture
	// only: it lets another Organization hold this Organization's slug as its label, the shape of a pre-rule label).
	shadow := func(t *testing.T, org tenancy.OrganizationID, l string) {
		t.Helper()
		tx, err := e.setup.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if _, err := tx.Exec(ctx, `SET LOCAL session_replication_role = replica`); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, `UPDATE app.organizations SET platform_label = $1 WHERE id = $2::text::uuid`, l, org.String()); err != nil {
			t.Fatalf("platform label %s: %v", l, err)
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
	}
	// decision returns the one access.decision record written since the log offset mark.
	decision := func(t *testing.T, mark int) map[string]any {
		t.Helper()
		var out []map[string]any
		for _, r := range e.recordsSince(t, mark) {
			if r["event"] == "access.decision" {
				out = append(out, r)
			}
		}
		if len(out) != 1 {
			t.Fatalf("%d access.decision records since the mark, want 1", len(out))
		}
		return out[0]
	}
	// reader answers the database reader for slug under the runtime role.
	reader := func(t *testing.T, slug string) string {
		t.Helper()
		var s string
		if err := e.pool.QueryRow(ctx, `SELECT coalesce(string_agg(platform_label, ','), '') FROM app.friendly_address_target($1)`, slug).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}

	t.Run("FA-ELIGIBILITY without a slug or label", func(t *testing.T) {
		before := e.part(t, "organizations", w.org)
		_, err := e.svc.SetFriendlyAddress(octx, otc, cfg, true)
		wantCode(t, "enable without a slug or label", err, CodeConflict)
		wantUnavailable(t, "enable without a slug or label", err)
		if e.part(t, "organizations", w.org) != before || audit(t) != "enabled=0 disabled=0" {
			t.Error("a refused enable changed the Organization or wrote an audit row")
		}
	})

	slug := fmt.Sprintf("fa-org-%d", itSeq.Add(1))
	label := fmt.Sprintf("fa-label-%d", itSeq.Add(1))
	if got, err := e.svc.SetOrganizationSlug(octx, otc, slug); err != nil || got != slug {
		t.Fatalf("set slug: %q %v", got, err)
	}
	e.setPlatformLabel(t, w.org, label)

	t.Run("FA-ROLES", func(t *testing.T) {
		for _, d := range []struct {
			name string
			u    *itUser
		}{{"member", w.member}, {"group owner", w.gowner}} {
			dctx, dtc := e.as(t, d.u, w.org)
			v, err := e.svc.GetFriendlyAddress(dctx, dtc, cfg)
			if err != nil || v != (FriendlyAddressView{Label: label, Slug: slug, Enabled: false, Routable: true}) {
				t.Errorf("%s read: %+v %v", d.name, v, err)
			}
			before := e.part(t, "organizations", w.org)
			mark := len(e.logs.String())
			_, err = e.svc.SetFriendlyAddress(dctx, dtc, cfg, true)
			wantCode(t, d.name+" set", err, CodeForbidden)
			if rec := decision(t, mark); rec["operation"] != opSetOrganizationPolicy || rec["outcome"] != outcomeDeny {
				t.Errorf("%s set decision: %v", d.name, rec)
			}
			if e.part(t, "organizations", w.org) != before {
				t.Errorf("a denied %s set changed the Organization", d.name)
			}
		}
		if audit(t) != "enabled=0 disabled=0" {
			t.Error("a denied set wrote an audit row")
		}
		// The admin enables (the widened slug guard admits the flag), the owner disables.
		if v, err := e.svc.SetFriendlyAddress(actx, atc, cfg, true); err != nil || !v.Enabled || !v.Routable {
			t.Fatalf("admin enable: %+v %v", v, err)
		}
		if got := reader(t, slug); got != label {
			t.Errorf("reader after the admin enable: %q, want %s", got, label)
		}
		if v, err := e.svc.SetFriendlyAddress(octx, otc, cfg, false); err != nil || v.Enabled {
			t.Fatalf("owner disable: %+v %v", v, err)
		}
		if got := reader(t, slug); got != "" {
			t.Errorf("reader after the owner disable: %q, want none", got)
		}
	})

	t.Run("FA-AUDIT", func(t *testing.T) {
		if got := audit(t); got != "enabled=1 disabled=1" {
			t.Fatalf("after one enable and one disable: %s", got)
		}
		for _, step := range []struct {
			u    string
			on   bool
			want string
		}{
			{"owner", true, "enabled=2 disabled=1"},
			{"owner", true, "enabled=2 disabled=1"}, // idempotent: no row
			{"admin", true, "enabled=2 disabled=1"}, // idempotent: no row
			{"admin", false, "enabled=2 disabled=2"},
			{"owner", false, "enabled=2 disabled=2"}, // idempotent: no row
		} {
			c, tc := octx, otc
			if step.u == "admin" {
				c, tc = actx, atc
			}
			if v, err := e.svc.SetFriendlyAddress(c, tc, cfg, step.on); err != nil || v.Enabled != step.on {
				t.Fatalf("%s set %v: %+v %v", step.u, step.on, v, err)
			}
			if got := audit(t); got != step.want {
				t.Errorf("%s set %v: audit %s, want %s", step.u, step.on, got, step.want)
			}
		}
	})

	t.Run("FA-ELIGIBILITY a name held as another Organization's label", func(t *testing.T) {
		otherLabel := fmt.Sprintf("fa-other-%d", itSeq.Add(1))
		shadow(t, w.other, slug)
		defer shadow(t, w.other, otherLabel)
		before, rows := e.part(t, "organizations", w.org), audit(t)
		_, err := e.svc.SetFriendlyAddress(octx, otc, cfg, true)
		wantCode(t, "enable for a shadowed name", err, CodeConflict)
		wantUnavailable(t, "enable for a shadowed name", err)
		if e.part(t, "organizations", w.org) != before || audit(t) != rows {
			t.Error("a refused enable changed the Organization or wrote an audit row")
		}
		// A flag left on while the name becomes ineligible reads back not routable and never redirects.
		shadow(t, w.other, otherLabel)
		if _, err := e.svc.SetFriendlyAddress(octx, otc, cfg, true); err != nil {
			t.Fatalf("enable once eligible again: %v", err)
		}
		shadow(t, w.other, slug)
		if v, err := e.svc.GetFriendlyAddress(octx, otc, cfg); err != nil || !v.Enabled || v.Routable {
			t.Errorf("flag on, name shadowed: %+v %v, want enabled and not routable", v, err)
		}
		if got := reader(t, slug); got != "" {
			t.Errorf("reader for a shadowed name: %q, want none", got)
		}
		// Disable is always allowed.
		if v, err := e.svc.SetFriendlyAddress(octx, otc, cfg, false); err != nil || v.Enabled {
			t.Errorf("disable while ineligible: %+v %v", v, err)
		}
	})

	t.Run("FA-DECISION", func(t *testing.T) {
		mark := len(e.logs.String())
		if _, err := e.svc.GetFriendlyAddress(octx, otc, cfg); err != nil {
			t.Fatal(err)
		}
		rec := decision(t, mark)
		if rec["operation"] != opGetOrganizationPolicy || rec["capability"] != string(capOrganizationRead) || rec["outcome"] != outcomeAllow {
			t.Errorf("get decision: %v", rec)
		}
		checkClean := func(what string, rec map[string]any) {
			s := fmt.Sprint(rec)
			if strings.Contains(s, slug) || strings.Contains(s, label) {
				t.Errorf("%s decision names the slug or the label: %v", what, rec)
			}
		}
		checkClean("get", rec)
		mark = len(e.logs.String())
		if _, err := e.svc.SetFriendlyAddress(octx, otc, cfg, false); err != nil {
			t.Fatal(err)
		}
		rec = decision(t, mark)
		if rec["operation"] != opSetOrganizationPolicy || rec["capability"] != string(capOrganizationManageDomains) || rec["outcome"] != outcomeAllow {
			t.Errorf("set decision: %v", rec)
		}
		checkClean("set", rec)
	})
}

// wantUnavailable checks that err is the one generic friendly address refusal field.
func wantUnavailable(t *testing.T, what string, err error) {
	t.Helper()
	var ae *Error
	if !errors.As(err, &ae) || ae.Field != fieldFriendlyAddressUnavailable {
		t.Errorf("%s: %v, want field %s", what, err, fieldFriendlyAddressUnavailable)
	}
}
