/** The modules (rule 53): client-safe list. Each owns some pages; switching it off hides them. */
export interface ModuleDef { id: string; name: string; blurb: string; hrefs: string[]; duty?: string }

export const MODULES: ModuleDef[] = [
  { id: "levelup", name: "LevelUp", blurb: "Hand tasks and projects to the fleet from your planning app, approve them and review the results.", hrefs: ["/levelup"], duty: "Checking LevelUp every minute stops while it is off; hand-offs wait in LevelUp." },
  { id: "environments", name: "Networks", blurb: "Other networks you manage from here (CommunityForce's machines, say), each with its own data, side by side with a written report; the Network switcher at the top left.", hrefs: ["/environments"], duty: "Collecting the networks' summaries stops while it is off; their machines and data are untouched." },
  { id: "github", name: "GitHub", blurb: "Every repository on your GitHub accounts: what changed, what is waiting on you, a written report for each.", hrefs: ["/github"], duty: "The daily report stops while it is off (Work keeps the tasks it has)." },
  { id: "studio", name: "Studio and content", blurb: "Image, voice and video making, SEO drafts, and the builds shelf.", hrefs: ["/studio", "/content", "/builds", "/pipeline"] },
  { id: "arena", name: "Arena and evals", blurb: "Model battles and report cards.", hrefs: ["/arena", "/evals"] },
  { id: "mail", name: "Email agent", blurb: "Files your mail into folders in each mailbox, clears junk to Trash, unsubscribes, and lists what was paid, is due and was asked of you; a daily report.", hrefs: ["/mail"], duty: "Reading mail stops while it is off; mailboxes and settings are kept." },
  { id: "webwatch", name: "Website watcher", blurb: "Pages you name (auctions, bids, listings), read every few minutes; a phone notification when they change the way you said, and drafts to send.", hrefs: ["/watch"], duty: "Reading the pages stops while it is off; the watches are kept." },
  { id: "sitehealth", name: "Site health", blurb: "Your websites read daily: pages down or slow, broken links, the certificate, WordPress and plugin updates, forms that don't answer.", hrefs: ["/sites"], duty: "Checks stop while it is off; the sites and results are kept." },
  { id: "meetings", name: "Meeting prep", blurb: "A brief before each meeting from your email, past sessions and Work, and a follow-up email drafted afterwards for you to send.", hrefs: ["/meetings"], duty: "Briefs and drafts stop while it is off; calendars and settings are kept." },
  { id: "spend", name: "Subscriptions & spend", blurb: "Monthly totals and repeating charges from the receipts in your mail; a warning before renewals, price rises and unused subscriptions.", hrefs: ["/spend"], duty: "Warnings stop while it is off; nothing is deleted." },
  { id: "clientpulse", name: "Client pulse", blurb: "A weekly status update drafted per client from GitHub, Work and session notes, for you to edit and send.", hrefs: ["/pulse"], duty: "Weekly drafts stop while it is off; drafts are kept." },
  { id: "teamsupdates", name: "Teams & site updates", blurb: "What's new and how-to posts to your Microsoft Teams group chats and the MeYouSocial forums, drafted from each app's repository on a schedule, and questions for members; posted only when you say Yes; a register of every run.", hrefs: ["/teams-updates"], duty: "Scheduled drafts and posting stop while it is off; streams, drafts and the register are kept." },
  { id: "community", name: "Community intake", blurb: "MeYouSocial's queue and forums read every 10 minutes: new problems and bugs triaged, first replies and decisions that are due, and Build it for what a steward decided.", hrefs: ["/feedback"], duty: "Reading stops while it is off; what was read is kept." },
  { id: "incidents", name: "Incidents", blurb: "An app's failure alerts (from your mail, site health or GitHub bug issues) followed to the end: Autopilot fixes it on its own branch, a pull request ships it on your tap, the fix is watched, and a note to the people it hit is drafted for you to send.", hrefs: ["/incidents"], duty: "Alerts are no longer gathered and fixes no longer start while it is off; the incidents and the project map are kept." },
  { id: "tester", name: "Tester", blurb: "Works through the things each Autopilot run said to test when it stops: reads the project, uses a browser of its own (and a saved test account), and sends failures back to the session to fix.", hrefs: ["/tester"], duty: "Testing by itself stops while it is off; results and sign-ins are kept." },
  { id: "jarvis", name: "JARVIS", blurb: "The voice command center.", hrefs: ["/jarvis"] },
  { id: "hermes", name: "Hermes Lab", blurb: "Goal mode and the Control Room for Hermes.", hrefs: ["/hermes-lab"] },
  { id: "knowledge", name: "Graph, journal and goals", blurb: "The knowledge map, the daily journal and checkbox goals.", hrefs: ["/graph", "/journal", "/goals"] },
];

/** Which module (if any) a page belongs to. */
export function moduleOfPath(pathname: string): ModuleDef | undefined {
  return MODULES.find((m) => m.hrefs.includes(pathname));
}
