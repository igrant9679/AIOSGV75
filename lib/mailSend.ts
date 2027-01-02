import type { Senders } from "./senderRules";

/** Rule 391: the mailboxes an email can go from, for a page or a card; nothing when they can't be read now: that isn't "none". */
export const senders = (): Promise<Senders | undefined> => import("./mailAgent").then((m) => m.senders()).catch(() => undefined);

/**
 * Sending an email from one of the owner's own connected accounts (the email agent, rule 141). The accounts live on
 * the agents' home, which is also where the website watcher runs, so this is called there.
 */
export async function sendMail(m: { to: string; subject: string; text: string; why: string; account?: string }): Promise<{ from: string }> {
  return (await import("./mailAgent")).sendAsOwner({ to: m.to, subject: m.subject, text: m.text, account: m.account });
}
