//go:build integration

package access

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"core/internal/tenancy"
)

// OS009-T1 D1 issue rows (Plan AC1; Beginify G120 D1 TestAddressIssue and TestAddressIssueIndistinguishable): the
// Group address invitation issue through the access facade and the raw RLS-permitted INSERT. It reuses the D1 helper
// block (invitations_address_d1_integration_test.go) and the P0 feasibility helpers
// (invitations_address_integration_test.go). Representative scale: one Organization per test and Groups of three
// members or fewer.

// TestAddressIssue (AC1): sponsorByAddress through the facade and through the raw INSERT under RLS. Allowed: bob
// (Group owner and Organization member) and dave (group_admin and Organization member). Refused: alice (group_member),
// frank (org_admin, override on, no Group role), mgr (group_admin of another Group) and dave in a selected-other-Group
// context. Six cases, each with a facade and an insert subtest (12 subtests).
func TestAddressIssue(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	g, other := e.adrGroup(t, w), e.adrGroup(t, w)
	mgr := e.newUser(t)
	e.grantOrg(t, w.org, mgr, tenancy.OrgMember)
	e.grantGroup(t, w.org, g, w.dave, tenancy.GroupAdmin)
	e.grantGroup(t, w.org, g, w.alice, tenancy.GroupMember)
	e.grantGroup(t, w.org, other, mgr, tenancy.GroupAdmin)
	e.grantGroup(t, w.org, other, w.dave, tenancy.GroupMember)
	for _, u := range []*itUser{w.bob, w.dave, w.alice, w.frank, mgr} {
		e.bind(t, u, w.org)
	}
	sel := other
	for _, c := range []struct {
		name     string
		u        *itUser
		sel      *tenancy.GroupID
		override bool
		allowed  bool
		code     Code
		field    string
	}{
		{"bob_group_owner_organization_member", w.bob, nil, false, true, "", ""},
		{"group_admin_organization_member", w.dave, nil, false, true, "", ""},
		{"alice_ordinary_group_member", w.alice, nil, false, false, CodeForbidden, ""},
		{"frank_override_only", w.frank, nil, true, false, CodeForbidden, ""},
		// Beginify observed (D1 run d1a): a manager of another Group cannot see this Group, so the facade answers
		// not_found; the decision reason (role_not_permitted) is recorded in the access decision, not on the error.
		{"manager_of_another_group", mgr, nil, false, false, CodeNotFound, ""},
		// UNVERIFIED: a target outside the selected Group context is not_found (the split's not_found side).
		{"selected_other_group_context", w.dave, &sel, false, false, CodeNotFound, ""},
	} {
		t.Run("facade/"+c.name, func(t *testing.T) {
			if c.override {
				off := e.withOverride(t, w.carol, w.org)
				defer off()
			}
			before := e.d1Pending(t, g)
			iss, err := e.d1Issue(t, c.u, w.org, c.sel, g, "group_member", memAddr("d1i"))
			if !c.allowed {
				memWantCode(t, c.name, err, c.code, c.field)
				if n := e.d1Pending(t, g); n != before {
					t.Fatalf("%s: pending %d, want %d (nothing written)", c.name, n, before)
				}
				return
			}
			if err != nil || iss.Token == "" || iss.Invitation.RecipientKind != tenancy.RecipientAddress || iss.Invitation.IntendedAddress != nil ||
				iss.Invitation.IntendedUserID != nil || iss.Invitation.ConsumedBy != nil || iss.Invitation.Status != "pending" {
				t.Fatalf("%s: %+v %v", c.name, iss.Invitation, err)
			}
			if n := e.d1Pending(t, g); n != before+1 {
				t.Fatalf("%s: pending %d, want %d", c.name, n, before+1)
			}
		})
		t.Run("insert/"+c.name, func(t *testing.T) {
			if c.override {
				off := e.withOverride(t, w.carol, w.org)
				defer off()
			}
			before := e.d1Pending(t, g)
			err := e.d1Insert(t, c.u, w.org, c.sel, g, "group_member", memAddr("d1r"))
			if !c.allowed {
				if pgState(err) != "42501" {
					t.Fatalf("%s: %v (SQLSTATE %s), want 42501", c.name, err, pgState(err))
				}
				if n := e.d1Pending(t, g); n != before {
					t.Fatalf("%s: pending %d, want %d", c.name, n, before)
				}
				return
			}
			if err != nil {
				t.Fatalf("%s: %v (SQLSTATE %s)", c.name, err, pgState(err))
			}
			if n := e.d1Pending(t, g); n != before+1 {
				t.Fatalf("%s: pending %d, want %d", c.name, n, before+1)
			}
		})
	}
}

// TestAddressIssueIndistinguishable (§6): an existing member's address, a known non-member's address and an unknown
// address, each issued and then issued again, answer identically: status, view keys, error, pending delta and the exact
// statement list the facade ran. The list rows carry the address kind and no address, user or consumer. Five subtests:
// one per address class, all_six_issues_equal and list_rows_redacted.
func TestAddressIssueIndistinguishable(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	g := e.adrGroup(t, w)
	e.bind(t, w.bob, w.org)
	member, known := adrMemberOf(w.alice), e.adrNewcomer(t)
	// UNVERIFIED: attestation makes each address known to identity; issue never reads it as a lookup key.
	e.memAttest(t, member.sub, member.addr)
	e.memAttest(t, known.sub, known.addr)
	type shot struct {
		key   string
		err   error
		delta int
		stmts []string
	}
	shots := map[string][]shot{}
	var ids []tenancy.InvitationID
	gid := g
	scope := Scope{Kind: tenancy.ScopeGroup, Group: &gid}
	names := []string{"member", "known_non_member", "unknown_address"}
	addrs := map[string]string{"member": member.addr, "known_non_member": known.addr, "unknown_address": memAddr("d1u")}
	want := fmt.Sprintf("scope=%v/%s role=group_member", tenancy.ScopeGroup, g.String())
	for _, name := range names {
		t.Run(name, func(t *testing.T) {
			addr := addrs[name]
			// UNVERIFIED: a second pending invitation to the same address, Group and role is accepted (no uniqueness rule).
			for attempt := 0; attempt < 2; attempt++ {
				ctx, tc := e.as(t, w.bob, w.org)
				before := e.d1Pending(t, g)
				e.enrCapture()
				iss, err := e.svc.IssueInvitation(ctx, tc, scope, "group_member", Recipient{Address: &addr}, 0)
				var stmts []string
				for _, s := range e.hook.capturedStmts() {
					stmts = append(stmts, s.sql)
				}
				e.hook.mu.Lock()
				e.hook.capture = false
				e.hook.mu.Unlock()
				if err != nil || iss.Token == "" {
					t.Fatalf("%s attempt %d: %v", name, attempt, err)
				}
				key := d1ViewKey(iss.Invitation)
				if !strings.HasPrefix(key, want) || !strings.HasSuffix(key, "user=false address=false consumed=false status=pending kind=address") {
					t.Fatalf("%s attempt %d: view %s", name, attempt, key)
				}
				ids = append(ids, iss.Invitation.ID)
				shots[name] = append(shots[name], shot{key: key, err: err, delta: e.d1Pending(t, g) - before, stmts: stmts})
			}
		})
	}
	t.Run("all_six_issues_equal", func(t *testing.T) {
		ref := shots["member"][0]
		if len(ref.stmts) == 0 {
			t.Fatalf("no statements captured for the reference issue")
		}
		for _, name := range names {
			if len(shots[name]) != 2 {
				t.Fatalf("%s: %d issues, want 2", name, len(shots[name]))
			}
			for i, s := range shots[name] {
				if s.key != ref.key || s.err != nil || s.delta != 1 || !slices.Equal(s.stmts, ref.stmts) {
					t.Fatalf("%s issue %d differs: key %s delta %d err %v statements %d\nreference key %s statements %d",
						name, i, s.key, s.delta, s.err, len(s.stmts), ref.key, len(ref.stmts))
				}
			}
		}
	})
	t.Run("list_rows_redacted", func(t *testing.T) {
		ctx, tc := e.as(t, w.bob, w.org)
		page, err := e.svc.ListInvitations(ctx, tc, scope, "", 0)
		if err != nil {
			t.Fatal(err)
		}
		seen := 0
		for _, v := range page.Invitations {
			if !slices.Contains(ids, v.ID) {
				continue
			}
			seen++
			if v.RecipientKind != tenancy.RecipientAddress || v.IntendedAddress != nil || v.IntendedUserID != nil || v.ConsumedBy != nil {
				t.Fatalf("list row %s: %s", v.ID, d1ViewKey(v))
			}
		}
		if seen != 6 {
			t.Fatalf("list rows: %d of the six issued, want 6", seen)
		}
	})
}
