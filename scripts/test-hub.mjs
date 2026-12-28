import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/hubRoute.ts: where the Hub's Auto sends a request. Run: node scripts/test-hub.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { hubRoute } = await import(pathToFileURL(path.join(here, "..", "lib", "hubRoute.ts")).href);
const cases = [
  ["Did the alert about Idris-2 reach my phone?", "fleet"],
  ["Was I sent a Telegram message last night?", "fleet"],
  ["Why didn't I get a notification when Legion7 went off?", "fleet"],
  ["Show me the notifications log", "fleet"],
  ["How do push notifications work in a web app?", "chat"],
  ["Add push notifications to the settings page of my app", "agent"],
  ["Where can I seet the last tasks output?  The one that titled Daedalus Enhancements?", "fleet"],
  ["What was the result of the hand-off called Daedalus Enhancements?", "fleet"],
  ["Did the task named Daedalus Enhancements run?", "fleet"],
  ["What is the best cat in the world?", "chat"],
  ["Write a short poem about autumn", "chat"],
  ["How many open tasks do we have across how many machines?", "fleet"],
  ["What active sessions do I have going on right now?", "fleet"],
  ["Pause the fleet for one hour", "fleet"],
  ["Update all machines", "fleet"],
  ["Approve the LevelUp hand-off", "fleet"],
  ["Is Legion7 online?", "fleet"],
  ["Please review the latest active sessions (within the last 8 days) that have to do with Levelup, Velocity, Publisher, and Producer Studio.  Make a list of all of the API keys, settings and variables (that I still need to add to railway).", "fleet"],
  ["Summarize my recent Velocity sessions", "fleet"],
  ["List the env vars mentioned in sessions from the last two weeks", "fleet"],
  ["Find every API key name across my sessions", "fleet"],
  ["Review the open PRs in the levelup repo", "agent"],
  ["Fix the session timeout bug in the login page", "agent"],
  ["Fix the failing tests in the usip repo", "agent"],
  ["Refactor the login component to use the new API", "agent"],
  ["Add a dark mode toggle to the settings page", "agent"],
  ["Explain how photosynthesis works", "chat"],
  // past work and picking it up again: the session notes (rule 66)
  ["What did we do about OneDrive last week?", "fleet"],
  ["Where did I leave off on the LevelUp app?", "fleet"],
  ["What's still open from yesterday?", "fleet"],
  ["Continue my work on the Velocity deck", "fleet"],
  ["Start a Claude session on Legion7 in the levelup repo", "fleet"],
  ["What did Shakespeare write about love?", "chat"],
  // windows that appear by themselves: the window recorder (rule 89)
  ["What is opening these windows?", "fleet"],
  ["Why do blank windows keep popping up?", "fleet"],
  ["I keep seeing popups every minute", "fleet"],
  ["There is an empty box on my screen, what is it?", "fleet"],
  ["Whose blank white window is that?", "fleet"],
  ["Make the search box on the page wider", "chat"],
  ["Something opens empty windows by itself", "fleet"],
  ["How do I open a window in Excel?", "chat"],
  ["What are the best windows for a cold climate?", "chat"],
  // the content of chats and sessions
  ["What did I say about the Publisher trial cap?", "fleet"],
  ["Did we ever discuss pricing for Velocity?", "fleet"],
  ["Find where I talked about OmniVoice licensing", "fleet"],
  ["What did Claude recommend for the OneDrive path issue in my chats?", "fleet"],
  // the standing agents (rule 149)
  ["What renews this month?", "fleet"],
  ["How much did I spend on software in November?", "fleet"],
  ["Any problems on lsi-media.com?", "fleet"],
  ["Any new bugs in the queue today?", "fleet"],
  ["What did the community agent triage?", "fleet"],
  ["Any open incidents?", "fleet"],
  ["which incidents are waiting on me", "fleet"],
  ["Queue up a build of the site", "chat"],
  ["What's on my calendar tomorrow?", "fleet"],
  ["When is my next meeting?", "fleet"],
  ["What did the email agent do today?", "fleet"],
  ["Has anything changed on my watched pages?", "fleet"],
  ["What's due this week?", "fleet"],
  ["How do I write a good email to a client?", "chat"],
  ["Fix the broken links in the levelup repo", "agent"],
  ["What did the tester find?", "fleet"],
  ["Which tests failed in the tester results?", "fleet"],
  ["Write unit tests for the login form", "agent"],
  // the Hub's own history (rule 158)
  ["What did I ask you about Railway yesterday?", "fleet"],
  ["Show me my recent questions", "fleet"],
  ["Find the answer you gave me about the OneDrive path", "fleet"],
  ["Did I ask the Hub about WINAI5 last week?", "fleet"],
  ["What questions should I ask a new doctor?", "chat"],
  ["Do you have access to past questions that I've typed here?", "fleet"],
  ["Can you remember my questions from yesterday?", "fleet"],
  ["Show me my previous requests", "fleet"],
  ["What are good questions to ask in an interview?", "chat"],
  ["Can you see the questions on this exam paper and explain them?", "chat"],
];
let n = 0;
for (const [text, want] of cases) {
  assert.equal(hubRoute(text).route, want, text);
  n++;
}
console.log(`ok - ${n} routing cases\n1 test passed`);
