import { StatusMessage } from "@/components/account/status-message";
import { DomainsForm } from "@/components/domains/domains-form";
import { SETTINGS_PAGE_COLUMN, TITLE_BLOCK_END_14 } from "@/components/layout/surfaces";
import { asOnboardingError } from "@/components/membership/members-view";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { D31_NOTE, D31_TITLE } from "@/components/settings/draft-face";
import { SettingsBackLink } from "@/components/settings/settings-back-link";
import { runtimeConfig } from "@/lib/config";
import {
  DOMAINS_EXPLANATION,
  DOMAINS_PATH,
  FRIENDLY_UNAVAILABLE,
  friendlyAvailable,
  friendlyPageError,
  friendlyStatusMessage,
  organizationFriendlyAddress,
  selectedChoice,
} from "@/lib/friendly-address-client";
import { ROLES, selfMembership } from "@/lib/membership-client";
import { readNav } from "@/lib/settings-model";

// OS008 (Plan r3 §5.1, S10; ports G123): the Organization's Domains page — the generated address and the friendly
// address. Core's read gives both hosts, the stored flag and the short name's eligibility; the caller's own Organization
// role chooses the view: an owner or admin gets the form (core still decides the write: organization.manage_domains),
// anyone else the fixed 404 (the page is Organization administration, not member content). Tenant hosts only;
// server-rendered and never cached.
export const dynamic = "force-dynamic";

const DOMAINS_TITLE = "Domains";

export default async function DomainsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  // The Settings return hint, validated once; it only chooses the Back link's closed destination, never authority.
  const nav = readNav(sp, ["organization-general"], "organization-general");
  const r = await onboardingRequest({ config: runtimeConfig(), area: "members", kicker: "Domains", nav: [{ href: "#domains", label: "Domains" }] });
  if (!r.ready) return r.page;
  const [address, self] = await Promise.all([
    organizationFriendlyAddress(r.lookup(), r.credential, r.origin),
    selfMembership(r.lookup(), r.credential, r.origin, { kind: "organization" }),
  ]);
  if (!self.ok) return r.refused(asOnboardingError(self.error));
  if (self.value.role !== ROLES.organization.owner && self.value.role !== ROLES.organization.admin) return r.refused("not_found");
  if (!address.ok) return r.refused(friendlyPageError(address.error));
  const notice = friendlyStatusMessage(param(sp.status));
  // A Settings page on the shared Settings column: the Back link, the title, the explanation ending the title block,
  // the closed status notice, then the address choice. Same form, action, fields and test ids.
  return r.frame(
    <section id="domains" aria-labelledby="domains-title" className={SETTINGS_PAGE_COLUMN}>
      <div className="flex">
        <SettingsBackLink nav={nav} />
      </div>
      <h1 id="domains-title" className={D31_TITLE}>
        {DOMAINS_TITLE}
      </h1>
      <p className={`${D31_NOTE} ${TITLE_BLOCK_END_14}`} data-testid="domains-explanation">
        {DOMAINS_EXPLANATION}
      </p>
      <StatusMessage message={notice} />
      <DomainsForm
        action={`${DOMAINS_PATH}/action`}
        csrfToken={r.csrfToken}
        selected={selectedChoice(address.value)}
        friendlyAvailable={friendlyAvailable(address.value)}
        generatedHost={address.value.generatedHost}
        friendlyHost={address.value.friendlyHost}
        unavailableText={FRIENDLY_UNAVAILABLE}
      />
    </section>,
  );
}
