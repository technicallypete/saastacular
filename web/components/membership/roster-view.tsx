import { MemberAvatar } from "@/components/account/profile-section";
import { StatusMessage } from "@/components/account/status-message";
import { LIST_GROUP_ITEM, ListGroup } from "@/components/layout/list-group";
import { D31_H2 } from "@/components/settings/draft-face";
import { Text, TextLink } from "@/components/vestive/typography";
import type { RosterPage } from "@/lib/group-roster-client";
import { ROLE_LABELS, type MembershipResult } from "@/lib/membership-client";
import { cn } from "@/lib/utils";

import { DIRECTORY_ROW, MEMBER_AVATAR, memberName, ROLE_PILL } from "./member-table";

// OS009 (Plan r3 §4.2, S10, S17; binding r1 E1): the read-only roster a current Group member who does not administer its
// members sees on the existing Group members page, in place of the old "Only the administrators" sentence: each member's
// name (or the member table's non-disclosing fallback), the role label from the closed ROLE_LABELS map (never the raw
// code) and "(you)" on the caller's own row. No profile link, row control, invite form, pending list, role control or
// removal: the rows are the member rows' identity and role pill without their menu. Any refusal or malformed answer
// shows the member list's existing unavailable sentence and no partial rows. Paging follows the members page: core's
// cursor in ?after= behind one "Next members" link. Server-rendered; no client code; never imports the request context.
// OS005 L4i (Plan r5 §5.1 Roster, §5.2): presentation only. The rows are the shared ListGroup's rows (its own frame),
// labelled by the roster heading; every test id and fact above is unchanged.

// A roster row has no action column: identity left, role pill right.
const ROSTER_ROW = "grid-cols-[minmax(0,1fr)_auto]";

export function RosterView({ result, path }: { result: MembershipResult<RosterPage>; path: `/${string}` }) {
  return (
    <div data-testid="roster-directory" className="grid min-w-0 gap-3">
      <h2 id="roster-list-title" className={D31_H2}>
        Members
      </h2>
      {!result.ok ? (
        <StatusMessage message="The member list cannot be shown right now." />
      ) : result.value.members.length === 0 ? (
        <Text className="m-0">No members to show.</Text>
      ) : (
        <ListGroup labelledBy="roster-list-title" testId="roster-table">
          {result.value.members.map((m) => (
            <li key={m.userId} data-testid="roster-row" className={cn(LIST_GROUP_ITEM, DIRECTORY_ROW, ROSTER_ROW, "last:border-b-0")}>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <div className={MEMBER_AVATAR}>
                  {/* The roster carries no avatar version, so the thumbnail is the initials (no image request). */}
                  <MemberAvatar userId={m.userId} name={m.displayName} version={null} />
                  <div className="min-w-0">
                    <span className="font-sans text-[0.9375rem] font-medium text-foreground" data-testid="roster-name">
                      {memberName(m)}
                    </span>
                    {m.self ? (
                      <span className="font-sans text-[0.9375rem] font-medium text-foreground" data-testid="roster-self">
                        {" "}
                        (you)
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
              <span className={cn(ROLE_PILL, "justify-self-end")} data-testid="roster-role">
                {ROLE_LABELS[m.role]}
              </span>
            </li>
          ))}
        </ListGroup>
      )}
      {result.ok && result.value.next !== null ? (
        <div data-testid="roster-paging">
          <TextLink href={`${path}?after=${result.value.next}`}>Next members</TextLink>
        </div>
      ) : null}
    </div>
  );
}
