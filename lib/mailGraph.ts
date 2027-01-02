/**
 * Rule 141: Hotmail / Outlook.com and Office 365 mailboxes through Microsoft Graph. Microsoft refuses passwords from
 * apps, so the owner registers one free app in Microsoft Entra (public client, "personal and work accounts") and signs
 * in to each mailbox once on Microsoft's own page with a device code. Daedalus keeps the refresh token in data/ on the
 * agents' home only (never shared, logged or put in the vault) and never sees a password.
 */

const LOGIN = "https://login.microsoftonline.com/common/oauth2/v2.0";
const GRAPH = "https://graph.microsoft.com/v1.0";
// Calendars.Read: meeting prep (rule 144) reads the same mailboxes' calendars
// Calendars.ReadWrite (2026-12-20): answering a meeting invite marks it accepted in the mailbox's own calendar. Only
// mailboxes signed in since ask for it (`scopes: 2` on the account); older ones keep refreshing with what they
// consented to (asking a refresh for more than that fails), and answer invites by email instead.
export const GRAPH_SCOPES_V1 = "offline_access openid email User.Read Mail.ReadWrite Mail.Send Calendars.Read";
export const GRAPH_SCOPES = "offline_access openid email User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite";

export interface DeviceStart {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
  message: string;
}

export async function startDeviceSignIn(clientId: string): Promise<DeviceStart> {
  const r = await fetch(`${LOGIN}/devicecode`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId, scope: GRAPH_SCOPES }), signal: AbortSignal.timeout(20_000) });
  const j = (await r.json()) as DeviceStart & { error?: string; error_description?: string };
  if (!r.ok || j.error) throw new Error(explainMsError(j.error, j.error_description));
  return j;
}

export interface Tokens {
  access: string;
  refresh: string;
  expiresAt: number;
}

/** One poll: null while the owner hasn't finished on Microsoft's page. */
export async function pollDeviceSignIn(clientId: string, deviceCode: string): Promise<Tokens | null> {
  const r = await fetch(`${LOGIN}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: deviceCode }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await r.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (j.error === "authorization_pending" || j.error === "slow_down") return null;
  if (!r.ok || j.error || !j.access_token || !j.refresh_token) throw new Error(explainMsError(j.error, j.error_description));
  return { access: j.access_token, refresh: j.refresh_token, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 - 60_000 };
}

export async function refreshTokens(clientId: string, refresh: string, scope = GRAPH_SCOPES_V1): Promise<Tokens> {
  const r = await fetch(`${LOGIN}/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId, grant_type: "refresh_token", refresh_token: refresh, scope }), signal: AbortSignal.timeout(20_000) });
  const j = (await r.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!r.ok || j.error || !j.access_token) throw new Error(explainMsError(j.error, j.error_description));
  return { access: j.access_token, refresh: j.refresh_token || refresh, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 - 60_000 };
}

export function explainMsError(code?: string, desc?: string): string {
  const d = (desc ?? "").split("\r\n")[0].slice(0, 240);
  if (code === "invalid_client" || /AADSTS700016|AADSTS7000218/.test(d)) return `Microsoft doesn't know that app, or it doesn't allow this kind of sign-in: check the Application (client) ID and that "Allow public client flows" is on. (${d})`;
  if (code === "invalid_grant") return `The sign-in for this mailbox has expired or was withdrawn: sign in to it again. (${d})`;
  if (code === "expired_token") return "The sign-in code expired before it was used: start again.";
  if (code === "authorization_declined") return "The sign-in was declined on Microsoft's page.";
  if (/AADSTS65001|consent/i.test(d)) return `The mailbox's organisation must allow this app first (an administrator's consent). (${d})`;
  return d || code || "Microsoft refused the sign-in.";
}

/** How long to wait before asking again (429 "too many", 503 / 504 "not now"), as Microsoft says it, 30 s at most; null = don't. */
export function retryAfter(status: number, header: string | null, method: string, tried: number): number | null {
  if (tried >= 2) return null;
  // 429 and a 503 that names a time were not carried out; a bare 503 / 504 may have been, so only a read is asked again
  const again = status === 429 || (status === 503 && header) || ((status === 503 || status === 504) && method === "GET");
  if (!again) return null;
  const s = Number(header);
  if (header && Number.isFinite(s) && s > 30) return null;
  return header && Number.isFinite(s) ? Math.max(1, s) * 1000 : 2000 * (tried + 1);
}

async function g<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  for (let tried = 0; ; tried++) {
    const r = await fetch(path.startsWith("http") ? path : `${GRAPH}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) }, signal: AbortSignal.timeout(45_000) });
    if (r.status === 204 || r.status === 202) return undefined as T;
    const wait = r.ok ? null : retryAfter(r.status, r.headers.get("retry-after"), init.method ?? "GET", tried);
    if (wait !== null) {
      await new Promise((f) => setTimeout(f, wait));
      continue;
    }
    const j = (await r.json().catch(() => ({}))) as T & { error?: { code?: string; message?: string } };
    if (!r.ok) throw Object.assign(new Error(`Microsoft Graph ${r.status}: ${j.error?.message?.slice(0, 200) ?? j.error?.code ?? "error"}`), { graphStatus: r.status });
    return j;
  }
}

export async function me(token: string): Promise<{ mail: string; name: string }> {
  const j = await g<{ mail?: string; userPrincipalName?: string; displayName?: string }>(token, "/me?$select=mail,userPrincipalName,displayName");
  return { mail: j.mail || j.userPrincipalName || "", name: j.displayName || "" };
}

export interface GraphMessage {
  id: string;
  internetMessageId?: string;
  receivedDateTime: string;
  subject?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
  toRecipients?: { emailAddress?: { address?: string; name?: string } }[];
  ccRecipients?: { emailAddress?: { address?: string; name?: string } }[];
  bodyPreview?: string;
  /** the whole message as plain text, when asked for */
  body?: { content?: string };
  /** "#microsoft.graph.eventMessageRequest" for a meeting invite */
  "@odata.type"?: string;
  isRead?: boolean;
  internetMessageHeaders?: { name: string; value: string }[];
  parentFolderId?: string;
}

/**
 * Inbox messages received since a time, with their headers: the newest first, or the oldest first so a long gap is
 * caught up in order. `skip` leaves out the ones already read (they don't count for `max`); `more` = there are others.
 * `text` = the whole message too, as plain text (Outlook's own preview is 255 characters: rule 376).
 */
export async function inboxSince(token: string, since: number, o: { max: number; text?: boolean; oldest?: boolean; skip?: (id: string) => boolean }): Promise<{ list: GraphMessage[]; more: boolean }> {
  const { max, text } = o;
  const sel = `id,internetMessageId,receivedDateTime,subject,from,toRecipients,ccRecipients,bodyPreview,isRead,internetMessageHeaders,parentFolderId${text ? ",body" : ""}`;
  let url: string | undefined = `/me/mailFolders/inbox/messages?$select=${sel}&$filter=receivedDateTime ge ${new Date(since).toISOString()}&$orderby=receivedDateTime ${o.oldest ? "asc" : "desc"}&$top=${Math.min(50, max + 1)}`;
  const out: GraphMessage[] = [];
  let looked = 0;
  // one more than asked for: whether there is another is known then
  while (url && out.length <= max && looked < 10_000) {
    const j: { value?: GraphMessage[]; "@odata.nextLink"?: string } = await g(token, url, text ? { headers: { Prefer: 'outlook.body-content-type="text"' } } : {});
    looked += j.value?.length ?? 0;
    out.push(...(j.value ?? []).filter((m) => !o.skip?.(m.id)));
    url = j["@odata.nextLink"];
  }
  return { list: out.slice(0, max), more: out.length > max || !!url };
}

/** The ids of everything in the inbox since a time, or null when that is too much to be sure of. */
export async function inboxIds(token: string, since: number): Promise<Set<string> | null> {
  let url: string | undefined = `/me/mailFolders/inbox/messages?$select=id&$filter=receivedDateTime ge ${new Date(since).toISOString()}&$orderby=receivedDateTime desc&$top=500`;
  const out = new Set<string>();
  for (let page = 0; url; page++) {
    if (page >= 40) return null;
    const j: { value?: { id: string }[]; "@odata.nextLink"?: string } = await g(token, url);
    for (const m of j.value ?? []) out.add(m.id);
    url = j["@odata.nextLink"];
  }
  return out;
}

/** Where a message is in the inbox now (its id changes when it is moved out and back), or null when it isn't there. */
export async function inInbox(token: string, m: { id: string; messageId?: string }): Promise<string | null> {
  if (m.messageId) {
    const j = await g<{ value?: { id: string }[] }>(token, `/me/mailFolders/inbox/messages?$select=id&$filter=internetMessageId eq '${encodeURIComponent(m.messageId.replace(/'/g, "''"))}'&$top=5`);
    const ids = (j.value ?? []).map((x) => x.id);
    return ids.includes(m.id) ? m.id : ids[0] ?? null;
  }
  try {
    return (await g<{ id: string }>(token, `/me/messages/${encodeURIComponent(m.id)}?$select=id`)).id;
  } catch (e) {
    if ((e as { graphStatus?: number }).graphStatus === 404) return null;
    throw e;
  }
}

/** The clear-out's scan: sender, subject, date and headers of the inbox since a time (no body), newest first. */
export async function inboxHeaders(token: string, since: number, max = 3000): Promise<GraphMessage[]> {
  const sel = "id,receivedDateTime,subject,from,internetMessageHeaders";
  let url: string | undefined = `/me/mailFolders/inbox/messages?$select=${sel}&$filter=receivedDateTime ge ${new Date(since).toISOString()}&$orderby=receivedDateTime desc&$top=100`;
  const out: GraphMessage[] = [];
  while (url && out.length < max) {
    const j: { value?: GraphMessage[]; "@odata.nextLink"?: string } = await g(token, url);
    out.push(...(j.value ?? []));
    url = j["@odata.nextLink"];
  }
  return out.slice(0, max);
}

/** Ids of the messages from one address in a folder ("inbox" or a folder id), at most `max`. */
export async function messagesFrom(token: string, folder: string, address: string, max = 1000): Promise<string[]> {
  const a = address.replace(/'/g, "''");
  let url: string | undefined = `/me/mailFolders/${encodeURIComponent(folder)}/messages?$select=id&$filter=from/emailAddress/address eq '${encodeURIComponent(a)}'&$top=100`;
  const out: string[] = [];
  while (url && out.length < max) {
    const j: { value?: { id: string }[]; "@odata.nextLink"?: string } = await g(token, url);
    out.push(...(j.value ?? []).map((m) => m.id));
    url = j["@odata.nextLink"];
  }
  return out.slice(0, max);
}

/** The To / Cc lines of the owner's sent mail since a time (addresses only), for "people you have written to". */
export async function sentRecipients(token: string, since: number, max = 1000): Promise<string[]> {
  type R = { emailAddress?: { address?: string } }[];
  let url: string | undefined = `/me/mailFolders/sentitems/messages?$select=toRecipients,ccRecipients&$filter=sentDateTime ge ${new Date(since).toISOString()}&$orderby=sentDateTime desc&$top=100`;
  const out: string[] = [];
  let n = 0;
  while (url && n < max) {
    const j: { value?: { toRecipients?: R; ccRecipients?: R }[]; "@odata.nextLink"?: string } = await g(token, url);
    for (const m of j.value ?? []) out.push([...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])].map((r) => r.emailAddress?.address ?? "").join(", "));
    n += j.value?.length ?? 0;
    url = j["@odata.nextLink"];
  }
  return out;
}

/** Kept 10 minutes only: a folder the owner deletes goes to Deleted Items with its id, and mail would follow it there. */
const folderCache = new Map<string, { id: string; at: number }>();

/** The folders' ids of one mailbox are asked for again (one was deleted since). */
export function forgetFolders(account: string): void {
  for (const k of folderCache.keys()) if (k.startsWith(`${account}|`)) folderCache.delete(k);
}

interface GraphFolder {
  id: string;
  displayName: string;
  childFolderCount?: number;
}

/**
 * Every folder right below one (null: the top of the mailbox), page after page. Microsoft gives 200 at a time, and an
 * inbox can hold more: the 201st wasn't offered for a rule, and wasn't found when mail had to go there (rule 253).
 */
async function foldersBelow(token: string, parent: string | null): Promise<GraphFolder[]> {
  const out: GraphFolder[] = [];
  let url: string | undefined = `/me/mailFolders${parent ? `/${parent}/childFolders` : ""}?$top=200&$select=id,displayName,childFolderCount`;
  for (let page = 0; url && page < 50; page++) {
    const j: { value?: GraphFolder[]; "@odata.nextLink"?: string } = await g(token, url);
    out.push(...(j.value ?? []));
    url = j["@odata.nextLink"];
  }
  return out;
}

/** The id of a folder by path ("Daedalus/Receipts & Paid", "Inbox/Clients"), made where missing. */
export async function folderId(token: string, account: string, pathName: string): Promise<string> {
  const key = `${account}|${pathName.toLowerCase()}`;
  const hit = folderCache.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.id;
  const parts = pathName.split("/").filter(Boolean);
  // the inbox by Microsoft's own name for it: a mailbox in another language calls it something else
  let parent: string | null = parts.length > 1 && /^inbox$/i.test(parts[0]) ? (parts.shift(), "inbox") : null;
  for (const part of parts) {
    const found = (await foldersBelow(token, parent)).find((f) => f.displayName.toLowerCase() === part.toLowerCase());
    if (found) parent = found.id;
    else {
      const made: { id: string } = await g(token, parent ? `/me/mailFolders/${parent}/childFolders` : "/me/mailFolders", { method: "POST", body: JSON.stringify({ displayName: part }) });
      parent = made.id;
    }
  }
  if (!parent) throw new Error("bad folder");
  folderCache.set(key, { id: parent, at: Date.now() });
  return parent;
}

/** Moves a message; answers its NEW id (Microsoft gives a moved message a new one). */
export async function moveTo(token: string, id: string, destinationId: string): Promise<string | undefined> {
  const r = await g<{ id?: string } | undefined>(token, `/me/messages/${encodeURIComponent(id)}/move`, { method: "POST", body: JSON.stringify({ destinationId }) });
  return typeof r?.id === "string" ? r.id : undefined;
}

export async function markRead(token: string, id: string): Promise<void> {
  await g(token, `/me/messages/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ isRead: true }) });
}

/**
 * The mailbox's folders as paths ("Clients/Acme", "Inbox/Clients"), three levels deep, for choosing one. A name with a
 * "/" in it can't be written as a path: `odd` gets those. The cap is only there so that nothing can run for ever.
 */
export async function folderTree(token: string, odd: string[] = [], max = 5_000): Promise<{ id: string; path: string }[]> {
  const out: { id: string; path: string }[] = [];
  const inbox = (await g<{ id?: string }>(token, "/me/mailFolders/inbox?$select=id")).id;
  const walk = async (parent: string | null, prefix: string, depth: number): Promise<void> => {
    const deeper: { id: string; prefix: string }[] = [];
    for (const f of await foldersBelow(token, parent)) {
      if (out.length >= max) return;
      const name = f.id === inbox ? "Inbox" : f.displayName;
      if (name.includes("/")) {
        odd.push(prefix + name);
        continue;
      }
      out.push({ id: f.id, path: prefix + name });
      if (f.childFolderCount && depth < (prefix.startsWith("Inbox/") ? 4 : 3)) deeper.push({ id: f.id, prefix: `${prefix}${name}/` });
    }
    // three at a time: Microsoft allows four requests at once per mailbox, and a pass may be reading it
    for (let i = 0; i < deeper.length; i += 3) await Promise.all(deeper.slice(i, i + 3).map((d) => walk(d.id, d.prefix, depth + 1)));
  };
  await walk(null, "", 1);
  return out;
}

/** The mailbox's own folders by id, whatever it calls them in its language. Clutter and Conversation History are Outlook's own work. */
export async function wellKnownFolders(token: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const name of ["inbox", "deleteditems", "archive", "sentitems", "drafts", "junkemail", "outbox", "clutter", "conversationhistory", "syncissues"])
    try {
      out.set((await g<{ id: string }>(token, `/me/mailFolders/${name}?$select=id`)).id, name);
    } catch (e) {
      if ((e as { graphStatus?: number }).graphStatus !== 404) throw e; // not every mailbox has an archive
    }
  return out;
}

/** Rule 145: every email since a time, in every folder, by sender, subject and place (no text): looked at one by one and not kept. */
export async function throughMail(token: string, since: number, each: (m: GraphMessage & { isDraft?: boolean }) => void): Promise<void> {
  let url: string | undefined = `/me/messages?$select=id,internetMessageId,receivedDateTime,subject,from,isDraft,parentFolderId&$filter=receivedDateTime ge ${new Date(since).toISOString()}&$orderby=receivedDateTime desc&$top=500`;
  while (url) {
    const j: { value?: GraphMessage[]; "@odata.nextLink"?: string } = await g(token, url);
    (j.value ?? []).forEach(each);
    url = j["@odata.nextLink"];
  }
}

/** Rule 375: what came at this very second, in whatever folder it lies by now (a moved email has another id). */
export async function cameAt(token: string, at: number): Promise<GraphMessage[]> {
  const second = Math.floor(at / 1000) * 1000;
  const iso = (ms: number) => new Date(ms).toISOString();
  return (await g<{ value?: GraphMessage[] }>(token, `/me/messages?$select=id,receivedDateTime,subject,from&$filter=receivedDateTime ge ${iso(second)} and receivedDateTime lt ${iso(second + 1000)}&$top=50`)).value ?? [];
}

/** Rule 245: sender, recipients, subject and place of all the mail since a time, in every folder (no text), newest first. */
export async function allSince(token: string, since: number, max: number): Promise<(GraphMessage & { isDraft?: boolean })[]> {
  let url: string | undefined = `/me/messages?$select=id,internetMessageId,receivedDateTime,subject,from,toRecipients,ccRecipients,isRead,isDraft,parentFolderId&$filter=receivedDateTime ge ${new Date(since).toISOString()}&$orderby=receivedDateTime desc&$top=500`;
  const out: GraphMessage[] = [];
  while (url && out.length < max) {
    const j: { value?: GraphMessage[]; "@odata.nextLink"?: string } = await g(token, url);
    out.push(...(j.value ?? []));
    url = j["@odata.nextLink"];
  }
  return out.slice(0, max);
}

const BRIEF = "receivedDateTime,subject,from,toRecipients,ccRecipients,isRead,isDraft,parentFolderId";
type Brief = GraphMessage & { isDraft?: boolean };
async function briefPages(token: string, url: string | undefined, max: number): Promise<Brief[]> {
  const out: Brief[] = [];
  while (url && out.length < max) {
    const j: { value?: Brief[]; "@odata.nextLink"?: string } = await g(token, url);
    out.push(...(j.value ?? []));
    url = j["@odata.nextLink"];
  }
  return out.slice(0, max);
}
/** Rule 328: who wrote to the inbox since a time, to whom and about what (no text), newest first. */
export const inboxBriefs = (token: string, since: number, max: number) => briefPages(token, `/me/mailFolders/inbox/messages?$select=${BRIEF}&$filter=receivedDateTime ge ${new Date(since).toISOString()}&$orderby=receivedDateTime desc&$top=200`, max);
/**
 * Rule 328: the mail from any of these (addresses, domains) in every folder (no text). Microsoft's search looks for
 * words, so the caller checks each sender; `address` is asked for by itself when the search refuses or misses it.
 */
export async function fromAnywhere(token: string, who: string[], address: string, max: number): Promise<Brief[]> {
  const words = who.map((w) => `from:${w.replace(/["'\\\s]/g, "")}`).join(" OR ");
  const found = await briefPages(token, `/me/messages?$search=${encodeURIComponent(`"${words}"`)}&$select=${BRIEF}&$top=100`, max).catch((e: { graphStatus?: number }) => {
    if (e.graphStatus !== 400 && e.graphStatus !== 501) throw e;
    return [] as Brief[];
  });
  if (!/.@./.test(address) || found.some((m) => m.from?.emailAddress?.address?.toLowerCase() === address)) return found;
  return [...found, ...(await briefPages(token, `/me/messages?$select=${BRIEF}&$filter=from/emailAddress/address eq '${encodeURIComponent(address.replace(/'/g, "''"))}'&$top=100`, max))];
}

/** "deleteditems" is the mailbox's own Deleted Items: recoverable, never a permanent delete. */
export const trash = (token: string, id: string) => moveTo(token, id, "deleteditems");

export interface GraphEvent {
  id: string;
  subject?: string;
  start?: { dateTime: string; timeZone: string };
  end?: { dateTime: string; timeZone: string };
  isAllDay?: boolean;
  isCancelled?: boolean;
  location?: { displayName?: string };
  bodyPreview?: string;
  /** the whole entry as plain text: a call's link stands below the preview (rule 376) */
  body?: { content?: string };
  organizer?: { emailAddress?: { name?: string; address?: string } };
  attendees?: { emailAddress?: { name?: string; address?: string }; status?: { response?: string } }[];
  /** what the owner answered to the invitation */
  responseStatus?: { response?: string };
  onlineMeeting?: { joinUrl?: string } | null;
}
/** The calendar's events between two times (recurring ones expanded by Microsoft), times in UTC. */
export async function calendarView(token: string, from: number, to: number): Promise<GraphEvent[]> {
  const sel = "id,subject,start,end,isAllDay,isCancelled,location,bodyPreview,body,organizer,attendees,onlineMeeting,responseStatus";
  let url: string | undefined = `/me/calendarView?startDateTime=${new Date(from).toISOString()}&endDateTime=${new Date(to).toISOString()}&$select=${sel}&$top=100`;
  const out: GraphEvent[] = [];
  while (url && out.length < 300) {
    const j: { value?: GraphEvent[]; "@odata.nextLink"?: string } = await g(token, url, { headers: { Prefer: 'outlook.timezone="UTC", outlook.body-content-type="text"' } });
    out.push(...(j.value ?? []));
    url = j["@odata.nextLink"];
  }
  return out;
}

export async function sendGraphMail(token: string, m: { to: string; subject: string; text: string; html?: string; files?: { name: string; type: string; data: Buffer }[] }): Promise<void> {
  const attachments = (m.files ?? []).map((f) => ({ "@odata.type": "#microsoft.graph.fileAttachment", name: f.name, contentType: f.type, contentBytes: f.data.toString("base64") }));
  const body = m.html ? { contentType: "HTML", content: m.html } : { contentType: "Text", content: m.text };
  await g(token, "/me/sendMail", { method: "POST", body: JSON.stringify({ message: { subject: m.subject, body, toRecipients: m.to.split(",").map((x) => x.trim()).filter(Boolean).map((address) => ({ emailAddress: { address } })), ...(attachments.length ? { attachments } : {}) }, saveToSentItems: true }) });
}

// ─── incidents (rule 191) ───

/** A message's whole text (Outlook gives the body as plain text when asked). */
export async function messageText(token: string, id: string): Promise<string> {
  const j = await g<{ body?: { content?: string } }>(token, `/me/messages/${encodeURIComponent(id)}?$select=body`, { headers: { Prefer: 'outlook.body-content-type="text"' } });
  return (j.body?.content ?? "").slice(0, 40_000);
}

/** A new draft in the mailbox's own Drafts folder (nothing is sent); the recipient may be left for the owner. */
export async function createDraft(token: string, m: { to?: string; subject: string; text: string }): Promise<string> {
  const to = (m.to ?? "").split(",").map((x) => x.trim()).filter(Boolean).map((address) => ({ emailAddress: { address } }));
  const j = await g<{ id: string }>(token, "/me/messages", { method: "POST", body: JSON.stringify({ subject: m.subject, body: { contentType: "Text", content: m.text }, ...(to.length ? { toRecipients: to } : {}) }) });
  return j.id;
}

// ─── meeting invites (2026-12-20) ───

export interface InviteEvent {
  id: string;
  iCalUId?: string;
  subject?: string;
  isAllDay?: boolean;
  isCancelled?: boolean;
  start?: { dateTime: string; timeZone: string };
  end?: { dateTime: string; timeZone: string };
  location?: { displayName?: string };
  organizer?: { emailAddress?: { name?: string; address?: string } };
  responseStatus?: { response?: string };
}
/** The calendar event an invite message is about (times in UTC), or null when the message isn't one. */
export async function inviteEvent(token: string, messageId: string): Promise<{ type: string; event: InviteEvent | null }> {
  const j = await g<{ "@odata.type"?: string; event?: InviteEvent }>(token, `/me/messages/${encodeURIComponent(messageId)}?$select=id&$expand=microsoft.graph.eventMessage/event($select=id,iCalUId,subject,isAllDay,isCancelled,start,end,location,organizer,responseStatus)`, { headers: { Prefer: 'outlook.timezone="UTC"' } });
  return { type: j["@odata.type"] ?? "", event: j.event ?? null };
}
/** Accept or decline in the mailbox's own calendar; the organizer is told (needs Calendars.ReadWrite). */
export async function answerEvent(token: string, eventId: string, answer: "accept" | "decline"): Promise<void> {
  await g(token, `/me/events/${encodeURIComponent(eventId)}/${answer}`, { method: "POST", body: JSON.stringify({ sendResponse: true }) });
}
/** Sends a whole MIME message as it is (an iTIP reply needs its own text/calendar part). */
export async function sendGraphMime(token: string, mime: string): Promise<void> {
  const r = await fetch(`${GRAPH}/me/sendMail`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/plain" }, body: Buffer.from(mime).toString("base64"), signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Microsoft said ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
}
