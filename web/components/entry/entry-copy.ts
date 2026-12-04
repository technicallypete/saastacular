// The authored entry copy, written once. Truthful generic copy only: no billing, own-domain, phone-approval,
// questionnaire, automatic-approval or email promise, and no product name (the configured name comes from the page
// through props). Visible "Organization" and "Workspace" are display nouns; the canonical Organization/Group payloads,
// roles, routes and status codes are unchanged.

import { NO_GROUP_COPY } from "@/lib/no-group-model";

// The platform root landing.
export const PLATFORM_LANDING = {
  kicker: "For teams and organizations",
  // The heading's one emphasised phrase sits between the two halves.
  headingStart: "Give every team ",
  headingEmphasis: "one place",
  headingEnd: " to work together.",
  lead: "Your Organization gets its own address. Each Workspace is a shared space for the people who work in it.",
  bullets: [
    "Your brand at your Organization's own address.",
    "Separate Workspaces, each with its own members.",
    "Create your Organization first. Workspaces and people can follow when you are ready.",
  ],
  signUp: "Sign Up",
  // Plain text, never a link, picker or directory.
  signInElsewhere: "Already part of an Organization? Sign in at your Organization's own address.",
} as const;

// The platform signup card (no email line, no address preview).
export const PLATFORM_SIGNUP = {
  kicker: "Sign up",
  createTitle: "Create your Organization",
  readyTitle: "Your Organization is ready",
  progressLabel: "Sign-up progress",
  // The result of successful provisioning (the creator becomes the Organization's owner).
  owner: "You'll be the Organization's owner.",
} as const;

// The No-Workspace body's authored copy. The eyebrow is the tenant display name the shell already shows (brand label,
// else the configured product name), passed in by the page; no example Workspace name is shipped. Links are the
// existing authorized destinations: Create Workspace (the create page), Invite Organization members (the Organization
// Members page, which offers Invite to its administrators) and Organization settings (the Organization branding page);
// every target page asks core again.
export const NO_WORKSPACE_COPY = {
  heading: "Create your first Workspace",
  lead: "A Workspace is a shared space for the people who work together.",
  create: { title: "Create Workspace", description: "Name it for the team or work it serves." },
  invite: { title: "Invite Organization members", description: "Bring people into the Organization before adding them to Workspaces." },
  settings: { title: "Organization settings", description: NO_GROUP_COPY.settings.description },
  adminBadge: NO_GROUP_COPY.adminBadge,
  // The one shared admin footnote wording (lib/no-group-model.ts).
  footnote: NO_GROUP_COPY.footnote,
  memberFootnote: NO_GROUP_COPY.memberFootnote,
} as const;

export const NO_WORKSPACE_LINKS = {
  create: "/groups/new",
  invite: "/organization/members",
  settings: "/organization/branding",
} as const;

// The stage indicator's screen-reader state words.
export const STAGE_STATE_TEXT = { complete: "completed", current: "current step", upcoming: "not started" } as const;
