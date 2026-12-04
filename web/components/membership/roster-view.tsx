import { MemberAvatar } from "@/components/account/profile-section";
import { StatusMessage } from "@/components/account/status-message";
import { ScrollRegion } from "@/components/controls/scroll-region";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Heading, Text, TextLink } from "@/components/vestive/typography";
import type { RosterPage } from "@/lib/group-roster-client";
import { ROLE_LABELS, type MembershipResult } from "@/lib/membership-client";

import { memberName } from "./member-table";

// OS009 (Plan r3 §4.2, S10, S17; binding r1 E1): the read-only roster a current Group member who does not administer its
// members sees on the existing Group members page, in place of the old "Only the administrators" sentence: each member's
// name (or the member table's non-disclosing fallback), the role label from the closed ROLE_LABELS map (never the raw
// code) and "(you)" on the caller's own row. No profile link, row control, invite form, pending list, role control or
// removal: the rows are the member table's name and role cells without its actions. Any refusal or malformed answer
// shows the member list's existing unavailable sentence and no partial rows. Paging follows the members page: core's
// cursor in ?after= behind one "Next members" link. Server-rendered; no client code; never imports the request context.

export function RosterView({ result, path }: { result: MembershipResult<RosterPage>; path: `/${string}` }) {
  return (
    <div data-testid="roster-directory">
      <Heading level={2} id="roster-list-title" className="mt-12">
        Members
      </Heading>
      {!result.ok ? (
        <StatusMessage message="The member list cannot be shown right now." className="mt-8" />
      ) : result.value.members.length === 0 ? (
        <Text className="mt-8">No members to show.</Text>
      ) : (
        <ScrollRegion label="Members" className="mt-8">
          <Table data-testid="roster-table" aria-labelledby="roster-list-title">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Name</TableHead>
                <TableHead scope="col">Role</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.value.members.map((m) => (
                <TableRow key={m.userId} data-testid="roster-row">
                  <TableCell className="whitespace-normal [overflow-wrap:anywhere]">
                    <div className="flex min-w-0 items-center gap-3">
                      {/* The roster carries no avatar version, so the thumbnail is the initials (no image request). */}
                      <MemberAvatar userId={m.userId} name={m.displayName} version={null} />
                      <div className="min-w-0">
                        <span className="font-sans text-sm" data-testid="roster-name">
                          {memberName(m)}
                        </span>
                        {m.self ? (
                          <span className="text-muted-foreground" data-testid="roster-self">
                            {" "}
                            (you)
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal" data-testid="roster-role">
                    {ROLE_LABELS[m.role]}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ScrollRegion>
      )}
      {result.ok && result.value.next !== null ? (
        <div className="mt-6" data-testid="roster-paging">
          <TextLink href={`${path}?after=${result.value.next}`}>Next members</TextLink>
        </div>
      ) : null}
    </div>
  );
}
