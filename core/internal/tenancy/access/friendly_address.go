package access

import (
	"context"

	"core/internal/domains/db"
	"core/internal/hostname"
)

// OS008 Organization address shortcut (Plan r3 §3, §4.1; migration 00025), the port of Beginify G123. An Organization
// owner or admin may let the Organization's short name (its slug) under the platform domain redirect to its generated
// address. The flag selects a redirect only; it never routes, grants or names anything. Eligibility (I2 and the exact
// check for labels issued before the generated-label shape) is re-checked at enable inside the guarded transaction and
// again by the database reader at every lookup, so a flag that is on for an ineligible name never redirects, whatever
// wrote it. The audit row of an effective change is written by the database (00025's
// audit.capture_organization_friendly_address, one organization.policy_changed with the closed reason
// friendly_address_enabled or friendly_address_disabled), never here.

// FriendlyAddressView is the active Organization's address shortcut state: its generated label, its slug ("" without
// one), the stored flag and whether the slug is eligible to redirect now under the active configuration.
type FriendlyAddressView struct {
	Label    string
	Slug     string
	Enabled  bool
	Routable bool
}

// fieldFriendlyAddressUnavailable is the one generic refusal of an enable for every cause (no slug, no label, a reserved
// name, the generated-label shape or a name some Organization holds as its label). It names no Organization, label or
// cause and nothing is stored.
const fieldFriendlyAddressUnavailable = "friendly_address_unavailable"

// The address shortcut ports' logged operations (Plan r3 S11): the existing closed access.decision operations
// organization.get_policy (organization.read) and organization.set_policy; no new operation or catalog entry. The
// record carries no slug, label or flag.
const (
	opGetFriendlyAddress = opGetOrganizationPolicy
	opSetFriendlyAddress = opSetOrganizationPolicy
)

// friendlyEligible reports whether slug may redirect as an address shortcut under cfg: a slug outside the
// generated-label shape whose <slug>.<base> classifies as a platform host with exactly that label, and that no
// Organization holds as its platform_label (the exact check, through app.hostname_state).
func friendlyEligible(ctx context.Context, tx *trackedTx, cfg hostname.Config, slug, label string) (bool, error) {
	if slug == "" || label == "" || hostname.GeneratedLabelShape(slug) {
		return false, nil
	}
	c := hostname.Classify(hostname.Host{Name: slug + "." + cfg.BaseDomain, Port: cfg.Port}, cfg)
	if c.Kind != hostname.KindPlatform || c.Slug != slug {
		return false, nil
	}
	held, err := db.New().PlatformLabelHeld(ctx, tx, slug)
	if err != nil {
		return false, err
	}
	return !held, nil
}

// readFriendlyAddress reads the Organization's state and its current eligibility on the caller's transaction.
func readFriendlyAddress(ctx context.Context, tx *trackedTx, cfg hostname.Config, f Facts) (FriendlyAddressView, *failure) {
	row, err := db.New().GetFriendlyAddress(ctx, tx, f.Organization.ID.String())
	if err != nil {
		return FriendlyAddressView{}, domainFailure(ctx, tx, err, CodeNotFound)
	}
	v := FriendlyAddressView{Enabled: row.Enabled}
	if row.Slug != nil {
		v.Slug = *row.Slug
	}
	if row.PlatformLabel != nil {
		v.Label = *row.PlatformLabel
	}
	ok, err := friendlyEligible(ctx, tx, cfg, v.Slug, v.Label)
	if err != nil {
		return FriendlyAddressView{}, writeFailure(ctx, tx, err)
	}
	v.Routable = ok
	return v, nil
}

// GetFriendlyAddress reads the active Organization's address shortcut state (organization.read: every current
// Organization member). cfg is the active hostname configuration.
func (s *Service) GetFriendlyAddress(ctx context.Context, tc *TenantContext, cfg hostname.Config) (FriendlyAddressView, error) {
	var out FriendlyAddressView
	err := s.guard(ctx, tc, opGetFriendlyAddress, capOrganizationRead, false, Target{Kind: kindOrganization}, organizationQuery, nil,
		func(tx *trackedTx, f Facts) *failure {
			v, fl := readFriendlyAddress(ctx, tx, cfg, f)
			if fl != nil {
				return fl
			}
			out = v
			return nil
		})
	if err != nil {
		return FriendlyAddressView{}, err
	}
	return out, nil
}

// SetFriendlyAddress turns the active Organization's address shortcut on or off (organization.manage_domains: owner or
// admin, the capability of the slug write; the organizations_update policy and the slug guard decide again in the
// database), with the Organization row locked up front (policyWriteQuery). Enable re-checks eligibility inside the
// guarded transaction and refuses every ineligible case with the one generic conflict friendly_address_unavailable;
// disable is always allowed. Writing the stored value again changes no row and writes no audit row (an idempotent retry
// answers the committed state).
func (s *Service) SetFriendlyAddress(ctx context.Context, tc *TenantContext, cfg hostname.Config, enabled bool) (FriendlyAddressView, error) {
	var out FriendlyAddressView
	err := s.guard(ctx, tc, opSetFriendlyAddress, capOrganizationManageDomains, true, Target{Kind: kindOrganization}, policyWriteQuery, nil,
		func(tx *trackedTx, f Facts) *failure {
			v, fl := readFriendlyAddress(ctx, tx, cfg, f)
			if fl != nil {
				return fl
			}
			if enabled && !v.Routable {
				return &failure{code: CodeConflict, field: fieldFriendlyAddressUnavailable, reason: reasonWriteConflict}
			}
			if _, err := db.New().SetFriendlyAddress(ctx, tx, db.SetFriendlyAddressParams{Enabled: enabled, ID: f.Organization.ID.String()}); err != nil {
				return writeFailure(ctx, tx, err)
			}
			v.Enabled = enabled
			out = v
			return nil
		})
	if err != nil {
		return FriendlyAddressView{}, err
	}
	return out, nil
}
