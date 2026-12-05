import type { GroupCard, GroupCards } from "@/lib/group-profile-client";

// OS005 L4k (Plan r5 §3.4, profile row; the Draft 3.1 A-Profile identity card): the pure model of the profile page's
// identity card, copied from the Beginify source without its personnel-summary slot (this platform's profile answer
// carries no personnel summary, so the card has no Agency row). Pure: no JSX, no server import, no read. It only selects
// facts the page's existing authorized card answer already holds:
//   - the Workspace row is bound to the subject's card for the explicitly selected Group (?context=, which core accepted
//     by answering the card read): the card whose groupId equals that selector, never the first card, never a Group
//     inferred from the viewer's role; no selector, no accepted card read, a narrowed answer, an invalid-context outcome
//     or no such card => no identity card at all (the page keeps its previous layout);
//   - the row shows the card's descriptive label only when core supplied one (no Group permission role is part of the
//     card answer, so none is shown);
//   - "Edit label" is offered only on core's per-card can_edit hint for this viewer (display only; core re-decides).

export type IdentityCard = Readonly<{
  groupId: string;
  workspaceName: string;
  label: string | null;
  canEdit: boolean;
  subjectName: string | null;
}>;

export const IDENTITY_NO_LABEL = "No label given";

export function identityLabelNote(subjectName: string | null): string {
  return `The descriptive label grants no permissions. ${subjectName ?? "This person"} or a Workspace manager can edit it.`;
}

export function identityCard(
  input: Readonly<{
    cards: GroupCards | undefined;
    contextGroup: string | undefined;
    status: string | string[] | undefined;
    subjectName: string | null;
  }>,
): IdentityCard | undefined {
  const { cards, contextGroup } = input;
  if (contextGroup === undefined || cards === undefined || cards.narrowRequired || input.status === "invalid_context") return undefined;
  const card: GroupCard | undefined = cards.cards.find((c) => c.groupId === contextGroup);
  if (card === undefined) return undefined;
  return {
    groupId: card.groupId,
    workspaceName: card.groupName,
    label: card.roleLabel,
    canEdit: card.canEdit,
    subjectName: input.subjectName,
  };
}
