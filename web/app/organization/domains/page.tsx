import { StatusMessage } from "@/components/account/status-message";
import { DomainsForm } from "@/components/domains/domains-form";
import { asOnboardingError } from "@/components/membership/members-view";
import { onboardingRequest, param, type SearchParams } from "@/components/onboarding/onboarding-frame";
import { Section } from "@/components/vestive/layout";
import { Heading, Kicker, Text, TextLink } from "@/components/vestive/typography";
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

// OS008 (Plan r3 §5.1, S10; ports G123): the Organization's Domains page — the generated address and the friendly
// address. Core's read gives both hosts, the stored flag and the short name's eligibility; the caller's own Organization
// role chooses the view: an owner or admin gets the form (core still decides the write: organization.manage_domains),
// anyone else the fixed 404 (the page is Organization administration, not member content). Tenant hosts only;
// server-rendered and never cached.
export const dynamic = "force-dynamic";

export default async function DomainsPage({ searchParams }: { searchParams: SearchParams }) {
  const r = await onboardingRequest({ config: runtimeConfig(), area: "members", kicker: "Domains", nav: [{ href: "#domains", label: "Domains" }] });
  if (!r.ready) return r.page;
  const [address, self] = await Promise.all([
    organizationFriendlyAddress(r.lookup(), r.credential, r.origin),
    selfMembership(r.lookup(), r.credential, r.origin, { kind: "organization" }),
  ]);
  if (!self.ok) return r.refused(asOnboardingError(self.error));
  if (self.value.role !== ROLES.organization.owner && self.value.role !== ROLES.organization.admin) return r.refused("not_found");
  if (!address.ok) return r.refused(friendlyPageError(address.error));
  const notice = friendlyStatusMessage(param((await searchParams).status));
  return r.frame(
    <Section id="domains" aria-labelledby="domains-title">
      <Kicker>Domains</Kicker>
      <Heading level={1} id="domains-title" className="mt-6">
        Domains
      </Heading>
      <Text className="mt-10" data-testid="domains-explanation">
        {DOMAINS_EXPLANATION}
      </Text>
      <StatusMessage message={notice} className="mt-10" />
      <DomainsForm
        action={`${DOMAINS_PATH}/action`}
        csrfToken={r.csrfToken}
        selected={selectedChoice(address.value)}
        friendlyAvailable={friendlyAvailable(address.value)}
        generatedHost={address.value.generatedHost}
        friendlyHost={address.value.friendlyHost}
        unavailableText={FRIENDLY_UNAVAILABLE}
      />
      <div className="mt-12 flex flex-wrap gap-x-9 gap-y-3">
        <TextLink href="/account">Account</TextLink>
        <TextLink href="/organization/members">Members</TextLink>
      </div>
    </Section>,
  );
}
