import type { InvitationRequest } from "../../api/invitations";

/** Same limit as the server. */
export const MAX_INVITATIONS = 20;
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

/** Splits what was typed or pasted ("Jane <jane@a.fr>, bob@b.fr") into addresses to add and what is not one. */
export function parseEmails(text: string): { emails: string[]; rest: string[] } {
  const emails = new Set<string>();
  const rest: string[] = [];
  for (const part of text.split(/[,;\n]+/).map((item) => item.trim()).filter(Boolean)) {
    const named = /<([^<>]+)>$/.exec(part)?.[1].trim();
    // Without a name, spaces separate addresses too.
    for (const item of named ? [named] : part.split(/\s+/)) {
      if (EMAIL.test(item)) emails.add(item.toLowerCase());
      else rest.push(item);
    }
  }
  return { emails: [...emails], rest };
}

/** Adds addresses to the list, once each; the ones already there keep their access. */
export function addEmails(list: InvitationRequest[], emails: string[], access: Pick<InvitationRequest, "role" | "groupId">): InvitationRequest[] {
  const known = new Set(list.map((item) => item.email));
  return [...list, ...emails.filter((email) => !known.has(email)).map((email) => ({ email, ...access }))].slice(0, MAX_INVITATIONS);
}
