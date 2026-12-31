/**
 * Rule 230: what is new, in the owner's words, with where to find it. Releases install by themselves now (rule 218), so
 * "5 machines now run 16c15fb" was all the owner heard about work they had asked for. A release that changes something
 * they can see gets a line here (by the day it went live, newest first, then by rule; one per numbered rule); each traces to its rule in AGENTS.md. Shown in
 * Fleet → Versions; the "Update finished" message names the ones not told yet. Pure and client-safe; no names of
 * customers, people or machines: the repository is public. scripts/test-whats-new.mjs.
 */
export interface NewThing {
  /** its rule in AGENTS.md: also what "told already" goes by */
  rule: number;
  /** the day it was released, YYYY-MM-DD */
  day: string;
  /** a few words that also read well inside a sentence */
  title: string;
  say: string;
  href: string;
}

export const WHATS_NEW: NewThing[] = [
  { rule: 324, day: "2026-12-31", title: "Overview and Inbox say the same", say: "The Overview could say that nothing is blocked on you while your Inbox had things waiting. Now it shows how many there are, with a link, and only says that all is well when there are none.", href: "/overview" },
  { rule: 323, day: "2026-12-31", title: "A scheduled run waits instead of failing", say: "When Claude was signed out, the plan was at its limit or Daedalus restarted, a scheduled run was lost until the next day or week. Now another machine writes it, or it waits, says for what, and runs by itself once it can.", href: "/schedule" },
  { rule: 322, day: "2026-12-31", title: "A page says when it couldn't look", say: "When Daedalus had a bad moment, some pages looked empty, and the Overview said that nothing waits for you though nobody had looked. Now a line at the top says that what looks empty may not be, with a button to load it again.", href: "/overview" },
  { rule: 321, day: "2026-12-31", title: "No more briefs for the trash", say: "Every calendar entry with someone else on it got a brief and a drafted follow-up email, also a reminder, a deadline or a party. Now only real meetings do. Each entry says why it gets none, and one tap changes that for good.", href: "/meetings" },
  { rule: 320, day: "2026-12-31", title: "Two networks in two tabs no longer mix", say: "Switching the network in one browser tab also changed where the other tabs sent what you pressed, though they still showed the first network. Now each tab stays with the network it was opened for, also after you load it again.", href: "/environments" },
  { rule: 319, day: "2026-12-31", title: "Write in a note while an agent does too", say: "Goals, Journal and Shared Memory saved the whole page as you had opened it, so what an agent added meanwhile could disappear. Now both stay: your words and theirs, and the new lines show up while you type. What can't be saved just then is kept and saved later, also when you leave the page.", href: "/journal" },
  { rule: 318, day: "2026-12-31", title: "Long conversations open much faster", say: "The page of a long session loaded everything again every four seconds while the session worked. Now it opens with a small part of that and gets only what is new, which also helps on a phone. A step you opened to read stays open while the session goes on.", href: "/projects" },
  { rule: 317, day: "2026-12-31", title: "Recent questions shows your own", say: "Coding sessions ask Daedalus things too, and their questions had pushed yours out of the short list under the Hub. It now lists what people asked, and one line at its end shows Claude's as well.", href: "/" },
  { rule: 316, day: "2026-12-31", title: "Your settings and notes are saved more safely", say: "When a virus scan or a backup had a file open at the wrong moment, a change could get lost, or your goals, a journal day or the task board could end up with one line in it. Every save now waits its turn, or says it didn't work and leaves everything as it was.", href: "/settings" },
  { rule: 315, day: "2026-12-31", title: "An Ollama update no longer stops Daedalus", say: "On a Windows PC, Ollama updating itself could stop Daedalus along with it, for up to five minutes, and Health said that somebody had closed its window. The two are kept apart now, and Health names the real reason.", href: "/fleet#wake-power-cuts" },
  { rule: 314, day: "2026-12-31", title: "A message can never run as a command", say: "What you write to Hermes or Talos now reaches them exactly as it is. Before, certain signs in a text could make Windows run a part of it. Hermes goals of more than one word start again too.", href: "/hermes" },
  { rule: 313, day: "2026-12-31", title: "One question per app when several things fail", say: "When an app that isn't on your project map fails in more than one way, the Inbox asks once which project it is. Your answer is for all of its failures.", href: "/incidents" },
  { rule: 312, day: "2026-12-31", title: "Allow or Deny no longer covers your phone", say: "When several sessions asked at once, their cards filled the whole screen. Now you see one at a time, the most urgent first, with the name of the session that asks. Press not now to fold it into a small line. A double tap can't answer the next one by mistake.", href: "/fleet#session-alerts" },
  { rule: 311, day: "2026-12-31", title: "Runs may read without asking, if you allow it", say: "A session at work by itself asks for every look outside its own folder and waits ten minutes each time. You can now allow just the reading, for each computer: whatever changes something still asks, and so do files that may hold keys or sign-ins. It is off until you choose it.", href: "/fleet#session-alerts" },
  { rule: 310, day: "2026-12-31", title: "Missed approvals of one session on one card", say: "A session that asked several times while you were away put a card in your Inbox for each step. Now it is one card that lists them all: untick what you don't want, press once, and the session is told once to carry on.", href: "/inbox" },
  { rule: 309, day: "2026-12-31", title: "Coding sessions hardly ever stop Daedalus by mistake", say: "On a Windows PC, a command that ran out of time in a coding session could end Daedalus along with it, though the two have nothing to do with each other. It happened on one of your computers. Daedalus now runs in a Windows task of its own, where that is far less likely. If it does happen, it is back within five minutes and says why.", href: "/fleet" },
  { rule: 308, day: "2026-12-31", title: "The tester tries what Autopilot builds", say: "A session on Autopilot that goes on until you stop it lists things to try, and nobody did. “What to try” on its card now shows them: tell the tester once where the app is, and it tries them while the session works. Where people use the app for real it only looks and changes nothing.", href: "/inbox" },
  { rule: 307, day: "2026-12-31", title: "Take back an answer, and see what came of it", say: "Tapped the wrong button on a question of Autopilot's? “Take it back” stands right in the line that says it was sent. “Your answers” on the session's card lists what you told it, lets you change your mind later, and says in a few words what came of each.", href: "/inbox" },
  { rule: 306, day: "2026-12-31", title: "Autopilot says what it would choose", say: "Under a question an Autopilot session keeps for you now stands its advice, with the reason in a few words, and the button it means stands out. You still decide: nothing is pressed for you, and a yes that costs something still asks twice.", href: "/inbox" },
  { rule: 303, day: "2026-12-31", title: "Point at anything to have it explained", say: "Not sure what a button, a word or a message on a page means? Press Help, then “Point at something on this page”, and tap it. Nothing is pressed, and a few seconds later you read what it means right there and what you can do.", href: "/guide" },
  { rule: 305, day: "2026-12-30", title: "Autopilot says when it can't go on", say: "A session on Autopilot that waits for its own open window stood still without a word. After ten minutes it now has a card in your Inbox that says why, with “Close that window”: the conversation is kept, and Autopilot goes on.", href: "/inbox" },
  { rule: 304, day: "2026-12-30", title: "A new branch no longer blocks its session", say: "A reply sent “as a new branch” could wait for hours until you closed the session's window, and held up everything you sent to that session after it, Autopilot included. A branch is a copy, so now it goes at once, and nothing waits for it.", href: "/projects" },
  { rule: 302, day: "2026-12-30", title: "Answer Autopilot with one tap", say: "Almost everything an Autopilot session keeps for you now has the fitting answers as buttons: Yes and No, It’s done for something you were to do, or the choices it names. A yes that may cost money, reach other people or be hard to undo asks once more before it is sent.", href: "/inbox" },
  { rule: 301, day: "2026-12-30", title: "Autopilot's questions, one at a time", say: "“One at a time” showed all the questions an Autopilot session keeps for you on one long card. Now each is a card of its own: answer it, leave it, or put just that one off, and the next one comes.", href: "/inbox" },
  { rule: 300, day: "2026-12-30", title: "A wrong address leads on", say: "Type a page's name as its address, like /email or /networks, and that page opens. Any other address that doesn't exist now shows the nearest pages, settings and answers instead of a bare “404”.", href: "/guide" },
  { rule: 299, day: "2026-12-30", title: "Questions with a time come first, and ring", say: "When a session needs your answer by a certain time, the question now says so, stands at the top of your Inbox and rings your phone two hours before, or the evening before when it is due in the morning.", href: "/inbox" },
  { rule: 298, day: "2026-12-30", title: "Daedalus is back in seconds when it stops by itself", say: "When Daedalus stopped on a computer that stayed on, it took up to five minutes to start again, and nothing said why. Now it is usually back within ten seconds or so, and Health says when it stopped and why: a crash, no memory left, or something that ended it.", href: "/fleet#wake-power-cuts" },
  { rule: 297, day: "2026-12-30", title: "Questions stay when a computer goes quiet", say: "What an Autopilot session keeps for you left your Inbox while its computer didn't answer. It stays now and says since when that computer is silent. Answer it, or press Stop: Daedalus passes that on as soon as the computer is back, and until then you can take it back.", href: "/inbox" },
  { rule: 296, day: "2026-12-30", title: "Search in your own words", say: "Press Ctrl K, or the magnifier on a phone, and type what you look for: “add a mailbox”, “my phone rings too much”, or the name of a conversation. The answer opens right there, with a button to the place itself.", href: "/" },
  { rule: 295, day: "2026-12-30", title: "Work, Agents and Connections open faster", say: "Each look at these pages made that computer's Daedalus stand still for up to a second, and every other page with it. It no longer waits for anything there, nor while it fetches newer code before a task.", href: "/work" },
  { rule: 294, day: "2026-12-30", title: "Everything you said in a session is there", say: "What you typed while Claude was at work was missing from the conversation here, from the search and from the notes. It shows now, also for older sessions. And “stop”, sent from your phone, now stops Autopilot in a session that is open in its own window.", href: "/sessions" },
  { rule: 293, day: "2026-12-30", title: "Tell a session something while it works", say: "Your reply, or your answer to an Autopilot question, now reaches a session at its next step instead of when its turn is over. Choose the other under the reply box if it should finish first. It works in sessions opened from now on, with Claude Code 2.1.358 or newer.", href: "/sessions" },
  { rule: 292, day: "2026-12-30", title: "A long Autopilot turn tells what it has done", say: "A turn can run for hours, and until now its card said only that it runs. You now see what the session wrote last and each step it has committed so far, and what it needs from you is on your list as soon as it writes it down.", href: "/inbox" },
  { rule: 291, day: "2026-12-30", title: "Far less data while something runs", say: "While a session or the Hub was at work, open pages fetched the whole list of jobs every second or so. Now they fetch only what moved, so following an answer on your phone costs next to nothing.", href: "/" },
  { rule: 290, day: "2026-12-30", title: "Fewer alerts about updates to post", say: "Updates for your Teams chats and forums that Daedalus writes by itself ring together now, at most every 3 hours and not during your quiet hours. One you asked for still rings as soon as it is ready. You can change it in the Inbox's notifications.", href: "/inbox" },
  { rule: 289, day: "2026-12-30", title: "Shorter lists that begin with the news", say: "The Inbox's finished list says once how often Daedalus was updated, so what your sessions finished is on it again. The Hub and the project reports show the newest eight with a button for the rest, and free local models are one line on Fleet.", href: "/inbox" },
  { rule: 288, day: "2026-12-30", title: "Sessions say what they do in plain words", say: "Where a session at work showed the raw command, cut off halfway, it now says what it is doing: “Run the tests”, “Changing page.tsx”, “Reading a page on example.com”. Hold the mouse over it, or open the row in the session, for the exact command. A request for permission still shows the command itself.", href: "/sessions" },
  { rule: 287, day: "2026-12-30", title: "The Hub is quick beside long sessions", say: "Daedalus read a session's whole file again whenever it grew by a line, 968 MB for one of yours. It now reads on from where it stopped: the Hub, the session pages and the search no longer slow your computer down while sessions work.", href: "/" },
  { rule: 286, day: "2026-12-30", title: "Open pages use far less data", say: "Work, Email, Teams & site updates and the agents' pages fetched everything again at every look. Now only what changed travels, usually a few hundred characters instead of hundreds of thousands, so they stay quick on a phone.", href: "/teams-updates" },
  { rule: 285, day: "2026-12-30", title: "Your lists are safe when a file is busy", say: "A virus scan or OneDrive can hold a file for a moment. Daedalus now waits for it, and tells you when a change couldn't be saved, instead of risking your schedules, tasks or rules. A damaged list is kept beside the new one.", href: "/schedule" },
  { rule: 284, day: "2026-12-30", title: "What a session asks permission for", say: "When Claude's auto mode refuses a step, such as merging a change, the alert now names that step instead of only “permission to use Bash”, and the card can show what the session said.", href: "/inbox" },
  { rule: 283, day: "2026-12-30", title: "Pages wait out a restart", say: "While your machines restart for a new version, a page on the web front, or Claude asking Daedalus something, waits a few seconds for one that is back instead of failing. A change is never sent twice.", href: "/fleet" },
  { rule: 282, day: "2026-12-30", title: "Autopilot keeps one short list for you", say: "What a session on Autopilot needs from you stands on its card once, even when it asks again in other words. When it sees that you have done it, the line goes away by itself.", href: "/inbox" },
  { rule: 281, day: "2026-12-30", title: "“Sign-in needed” means just that", say: "A session that only mentions signing in, say in a design question, is no longer announced as one. One that plainly tells you to sign in, or closes with what it needs from you, is no longer missed.", href: "/inbox" },
  { rule: 280, day: "2026-12-30", title: "Your phone rings for less", say: "A computer you just switched on is no longer reported as not syncing for days. What Autopilot puts live by itself installs without an alert when all goes well; your morning brief names what is new.", href: "/inbox" },
  { rule: 279, day: "2026-12-30", title: "What Autopilot got done", say: "Every turn leaves one plain line of what it finished, newest first, on its card in the Inbox and on the session's page. The morning brief gets the last day's.", href: "/inbox" },
  { rule: 278, day: "2026-12-30", title: "Autopilot leaves you part of your plan", say: "It rests when 80% of your plan is used, unless you choose half or all of it, and goes on when the plan resets. If that takes long it asks once whether to use the rest.", href: "/inbox" },
  { rule: 277, day: "2026-12-30", title: "How much of your Claude plan is used", say: "Fleet, Accounts now shows it in percent with the day it resets, counting all your computers and Claude's own apps. Before, there were only tokens and the moment you hit the limit.", href: "/fleet" },
  { rule: 276, day: "2026-12-30", title: "A session that goes on until you stop it", say: "Choose Until I stop it under a session's question, or Autopilot on its page. It finishes the agreed steps, then picks the next improvement itself. What only you can decide is kept in your Inbox while it goes on, and Stop is always there.", href: "/inbox" },
  { rule: 275, day: "2026-12-30", title: "Snooze in the Inbox", say: "Put anything that can wait off for an hour, until this evening, tomorrow, Monday or a time you pick. Until then it isn't counted and nothing rings for it; then it is back on top.", href: "/inbox" },
  { rule: 273, day: "2026-12-30", title: "Coding sessions give way", say: "Tests and builds of your sessions still use all the processor that is free, but Daedalus, remote control and your own programs go first. Per machine it can be switched off in Fleet, Setup.", href: "/fleet" },
  { rule: 272, day: "2026-12-30", title: "What really uses the processor", say: "A busy computer now shows every program behind it, also Windows' own and the short-lived ones that a test run starts by the hundred. Before, most of it could go without a name.", href: "/fleet" },
  { rule: 271, day: "2026-12-30", title: "One card per email", say: "An important email that also asks you something used to stand in the Inbox twice. It is one card now, with what is asked on it, and one Done settles both.", href: "/inbox" },
  { rule: 270, day: "2026-12-30", title: "A morning brief that ticks itself off", say: "During the day Daedalus ticks off the points of your brief that are over and says how it knows. Tap a circle to tick one yourself, or to open it again. Once everything for today is done, the brief folds to one line.", href: "/inbox#brief" },
  { rule: 269, day: "2026-12-30", title: "One waiting draft per stream", say: "When newer work lands, the waiting draft is written again in its place instead of a second one beside it. Words you changed yourself are never replaced. After your Yes, other drafts about the same changes step back.", href: "/teams-updates" },
  { rule: 268, day: "2026-12-30", title: "One change, one report", say: "A copy of a repository no longer gets a second report about the same changes, and a day with only a few notes or setup files gets a line in the email instead of a Word file. Ask for one and you always get it.", href: "/reports" },
  { rule: 267, day: "2026-12-30", title: "Sign Codex in again from your phone", say: "Beside each machine: get a short code, enter it on OpenAI's page in the browser you are in, done. The machine keeps its old sign-in until you have approved. Daedalus also really tries each Codex sign-in twice a day, which uses nothing of your plan, and gives its work to other tools when one stops working.", href: "/settings#models-settings" },
  { rule: 266, day: "2026-12-30", title: "Sessions, Fleet and Projects open at once", say: "Going from one of these pages to the next shows the list immediately, and after that only what changed is fetched. When you are away from home, a look used to send more than a megabyte from your house; now it is a few kilobytes.", href: "/projects" },
  { rule: 265, day: "2026-12-30", title: "A switched-off computer holds nothing up", say: "The Board, Work and Connections waited several seconds for a computer that was off, again and again. They now ask it briefly whether it is there, and show the last answer of one that is slow.", href: "/city" },
  { rule: 264, day: "2026-12-30", title: "Alerts close together ring once", say: "After your phone rings, what starts waiting in the next 10 minutes comes as one alert, from every network. Permission requests and changes that need your Yes still ring at once. In the Inbox you can choose 30 minutes, or every single one.", href: "/inbox" },
  { rule: 263, day: "2026-12-30", title: "The words to say are buttons", say: "When a session writes “say push it when you want this live”, push it is a button on its card and on its own page. One tap sends exactly them. Words that delete, pay or write to people go into the answer box first. Autopilot never says the ones that put something live.", href: "/inbox" },
  { rule: 262, day: "2026-12-30", title: "Answer what waits, one at a time", say: "One at a time in the Inbox shows one question with its whole message and brings the next as soon as you answer. An alert about several things opens it. When a finished session offers a next step, Do it sends it. A permission alert says which command it is about.", href: "/inbox" },
  { rule: 261, day: "2026-12-29", title: "Signed out of Claude? Daedalus keeps writing", say: "When a machine's Claude sign-in runs out, another machine with the same sign-in writes its updates, notes and briefs until you sign in again. You are warned ahead for sign-ins without an end date too, and an update that couldn't be drafted is drafted again by itself.", href: "/settings#models-settings" },
  { rule: 260, day: "2026-12-29", title: "A clearer look and layout", say: "The menu is grouped by what pages are for, with the number waiting beside the Inbox. The Hub shows what waits and what runs next to the box. The Inbox can show one kind at a time, and long pages list their parts. Every filled button is one colour.", href: "/" },
  { rule: 259, day: "2026-12-29", title: "Your phone rings when you aren't there", say: "While you are writing in a session, its next question gives you five minutes before your phone rings, and stays quiet if you answer it there. Ten minutes or at once is your choice in the Inbox. Notifications about settled things clear themselves.", href: "/inbox" },
  { rule: 258, day: "2026-12-29", title: "An alert opens the question itself", say: "A tap shows the session's whole last message with the buttons under it, without loading everything else first, also when you have to sign in on the way. A question asked at night now stays for three days; it used to be gone after six hours.", href: "/inbox" },
  { rule: 257, day: "2026-12-29", title: "Alerts that say what is asked", say: "An alert from a network you manage now has the whole question and which session asks it, on your own devices only. A tap opens that session, in the right network. Nothing is left out any more after the twentieth alert of a day.", href: "/inbox" },
  { rule: 256, day: "2026-12-29", title: "Sign Claude in again from your phone", say: "Claude's sign-in on a machine lasts 30 days at most. You get a card days before it ends, and Sign in again works from any browser. While a machine is signed out, its Claude work goes to the others.", href: "/settings#models-settings" },
  { rule: 255, day: "2026-12-29", title: "Say what should change in a draft", say: "Press Change it on a drafted update or email and say it in your own words: shorter, leave out the prices. It is written again for you to read, and the old words can be put back. Tick From now on and later drafts follow it too.", href: "/inbox" },
  { rule: 254, day: "2026-12-28", title: "The nightly backup asks for nothing", say: "The backup of your notes could open a GitHub sign-in window with nobody there to answer, and made a copy every half hour some nights. It is one copy a night now, and no window.", href: "/fleet" },
  { rule: 253, day: "2026-12-28", title: "Pick a mail folder from all you have", say: "The folder field in a mail rule now has a real list with every folder. A waiting email also has Another folder: say yes, but choose where it goes, once or from now on.", href: "/mail" },
  { rule: 252, day: "2026-12-28", title: "What is this box on my screen?", say: "One press names the program behind any box on any of your machines, an empty one too. If it comes and goes, a recording says how often and for how long. You can also just ask the Hub.", href: "/fleet" },
  { rule: 251, day: "2026-12-28", title: "Fewer, clearer alerts", say: "A session that repeats its question while you're away rings once an hour at most, not each time. An alert from a network you manage says what waits there: a go-ahead, a question, a sign-in.", href: "/inbox" },
  { rule: 250, day: "2026-12-28", title: "Yes, and keep going", say: "Under a session's question, tick Keep going: it takes the next steps by itself, on its PC or live too. It still stops for money, other people, deleting and choices only you can make.", href: "/inbox" },
  { rule: 249, day: "2026-12-28", title: "Nothing you ask for gets lost", say: "A change you didn't answer within ten minutes stays in the Inbox with Do it now. A request that failed has Try again. And you can read the whole message before you say yes.", href: "/inbox" },
  { rule: 248, day: "2026-12-28", title: "Replies find a session that moved", say: "A session that began in a throwaway folder and moved to its project failed when you replied to it: \"The folder doesn't exist\". Your reply now continues it in the folder it works in today.", href: "/projects" },
  { rule: 247, day: "2026-12-28", title: "Read it, then say Yes, in the Inbox", say: "Updates, client emails, meeting follow-ups and other drafts open in the Inbox with every word and who gets it. Yes, Change it and No are right there. A No can also stop the same changes from coming back.", href: "/inbox" },
  { rule: 246, day: "2026-12-27", title: "Many senders, one press", say: "Suggested email rules that send mail to the same place are one list now: untick the senders you want to keep, press once, and one rule does it for all the others.", href: "/mail" },
  { rule: 245, day: "2026-12-27", title: "Email rules suggested from how you sort", say: "Daedalus notices where you put each sender's mail and offers a ready-made rule: Use it, Edit first or Not this one. It also says when a rule you have takes too much.", href: "/mail" },
  { rule: 244, day: "2026-12-27", title: "Email that loses nothing", say: "A notice that something of yours failed stays in the inbox and is listed under May need a look. A mailbox that stops being read tells you. One Yes answers all emails that ask the same.", href: "/mail" },
  { rule: 243, day: "2026-12-27", title: "Your own rules for email", say: "By sender, recipient, subject or any word, for all your mailboxes or some: move it to a folder in the Inbox, to Trash, keep it, or tell you. Try a rule first to see which mail it would take.", href: "/mail" },
  { rule: 242, day: "2026-12-27", title: "Answer a session with one tap", say: "A question like \"Shall I commit it?\" now has Yes and No buttons, in the Inbox, on the Board and on the session's page. A tap that comes too late is not sent.", href: "/inbox" },
  { rule: 241, day: "2026-12-27", title: "The Board and alerts say what you need to know", say: "Done has one line per update, a reply you sent shows what the session answered, and an alert says what its question is about.", href: "/city" },
  { rule: 240, day: "2026-12-27", title: "One machine prepares an update, the others copy it", say: "Your machines no longer each prepare the same version again: one does, and the rest copy it in seconds. A busy machine isn't picked to go first.", href: "/fleet#versions" },
  { rule: 239, day: "2026-12-26", title: "Updates that leave your machines free", say: "Preparing a new version takes 3 to 5 GB of memory instead of up to 48, and is done sooner. Several GB of old build files are cleared from each machine.", href: "/fleet#versions" },
  { rule: 238, day: "2026-12-26", title: "One morning message, with the right facts", say: "Your written brief, what waits, today's meetings, bills and email come as one. The brief is written from what each session said last, and the Inbox has all of it.", href: "/inbox#brief" },
  { rule: 237, day: "2026-12-26", title: "Fewer alerts, and only true ones", say: "One message per release for all your networks. \"Healthy again\" only when it is, and a web page is looked at again before it counts as down.", href: "/inbox" },
  { rule: 236, day: "2026-12-26", title: "Claude Code, Codex and Hermes at one version", say: "One press updates them on every machine. One machine tries a new version first; if Daedalus's own work fails with it, the others keep theirs.", href: "/settings?part=sessions#models-settings" },
  { rule: 235, day: "2026-12-26", title: "The main machine restarts its own OneDrive", say: "When its shared files stop moving for 20 minutes, Daedalus restarts OneDrive there too. Health says when, and you are told only if that didn't help.", href: "/selftest" },
  { rule: 234, day: "2026-12-26", title: "Hermes picks up new tools by itself", say: "After an update Hermes has the new Daedalus tools within a minute, without a restart. When it does need one, that waits until nobody is using it.", href: "/settings#models-settings" },
  { rule: 233, day: "2026-12-26", title: "No more \"it was cut off\"", say: "The Hub, Hermes, Telegram and Claude see every item of a long list, the newest end of a conversation, and can search the whole of it.", href: "/" },
  { rule: 232, day: "2026-12-26", title: "Reports only about real projects", say: "No more reports named after a piece of a command, a test folder or the nightly backup, and a long session shows on every day it was open.", href: "/reports" },
  { rule: 231, day: "2026-12-26", title: "A Work list that clears itself", say: "Finished and renumbered steps no longer pile up, optional ones wait apart, and the count is what is really yours to do.", href: "/work" },
  { rule: 230, day: "2026-12-26", title: "What's new on the Versions page", say: "This list. The message that an update has finished names what it brought.", href: "/fleet#versions" },
  { rule: 229, day: "2026-12-26", title: "One list of what is left to set up", say: "At the top of Settings, worked out from what is really set up. A line closes by itself, or put it away with Not for me.", href: "/settings#left-to-set-up" },
  { rule: 228, day: "2026-12-26", title: "Health and the Inbox open at once", say: "They show what they knew last and look again behind it, instead of 12 to 18 seconds of waiting.", href: "/inbox" },
  { rule: 226, day: "2026-12-26", title: "Client pulse keeps to its own clients", say: "Each network drafts only its own, and a draft that fails says what to do.", href: "/pulse" },
  { rule: 225, day: "2026-12-26", title: "A notification list without false failures", say: "An alert that reached you another way no longer counts as failed, and real failures name the machine.", href: "/inbox" },
  { rule: 224, day: "2026-12-26", title: "A shorter Finished list", say: "One line per update instead of one per machine; quick checks are only counted.", href: "/inbox" },
  { rule: 223, day: "2026-12-26", title: "A Test button beside each device", say: "Find out which device is which, and tell an iPad from a Mac.", href: "/inbox" },
  { rule: 222, day: "2026-12-25", title: "Sign in again for Google's plan", say: "The weekly sign-in of a Hermes Bot is a button that says whether it worked and until when.", href: "/settings#models-settings" },
  { rule: 220, day: "2026-12-25", title: "Wi-Fi drops that point to the router", say: "When several machines lose their Wi-Fi in the same minute, Health says it is the network and not the machine.", href: "/command" },
  { rule: 219, day: "2026-12-25", title: "Alerts that say what is asked", say: "Each one carries the question itself and opens the page where you answer.", href: "/inbox" },
  { rule: 218, day: "2026-12-25", title: "Releases install by themselves", say: "A switch per network: one machine first, then the rest, and a message when it is done.", href: "/fleet#versions" },
  { rule: 217, day: "2026-12-25", title: "Update every network at once", say: "One press for all of them, and it says what it started.", href: "/fleet#versions" },
  { rule: 216, day: "2026-12-25", title: "Alerts from the networks you look after", say: "They reach you through your own network, without the private details.", href: "/inbox" },
  { rule: 213, day: "2026-12-25", title: "The session and the machine in every alert", say: "The title says what is needed, which session it is and where it runs.", href: "/inbox" },
  { rule: 210, day: "2026-12-25", title: "Quicker answers on the Hub", say: "Questions can have a faster model of their own, while Hermes keeps its own for coding.", href: "/settings#models-settings" },
  { rule: 209, day: "2026-12-25", title: "How hard Hermes thinks about a question", say: "Quicker or more thorough answers on the Hub, set apart from its other work.", href: "/settings#models-settings" },
  { rule: 204, day: "2026-12-24", title: "Models and settings without a command line", say: "Hermes, Claude and Codex on every machine, and a search over every other setting.", href: "/settings#models-settings" },
];

/** What was told: which rules, and when. Notes written before 31 Dec 2026 hold the highest rule only. */
export interface NewsTold {
  rule?: number;
  rules?: number[];
  at?: number;
}

const dayOf = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** What the owner hasn't been told; with nothing told yet, the newest day's. A change can go live after one with a higher
 *  number, so the highest number told says nothing about the ones below it: rule 303 went live after 305. */
export function newSince(told: NewsTold | null | undefined, list: NewThing[] = WHATS_NEW): NewThing[] {
  const { rule, rules, at } = told ?? {};
  if (Array.isArray(rules) && rules.length) return list.filter((x) => !rules.includes(x.rule));
  if (typeof rule === "number" && Number.isFinite(rule)) return list.filter((x) => x.rule > rule || (typeof at === "number" && x.day > dayOf(at)));
  return list.filter((x) => x.day === list[0]?.day);
}

/** What to write down once it was told. */
export const nowTold = (now: number, list: NewThing[] = WHATS_NEW): NewsTold => ({ rule: newestRule(list), rules: list.map((x) => x.rule), at: now });

/** Released from the day of `since` up to yesterday, the newest first: a day is all that is known of one, so a day is
 *  told when it is over, and only once. */
export function newBetween(since: number, now: number, list: NewThing[] = WHATS_NEW): NewThing[] {
  return list.filter((x) => x.day >= dayOf(since) && x.day < dayOf(now));
}

/** " New: a, b, c and 4 more (Fleet → Versions)." or "" */
export function newLine(things: NewThing[], max = 3): string {
  if (!things.length) return "";
  const t = things.slice(0, max).map((x) => x.title);
  const more = things.length - t.length;
  const list = more ? `${t.join("; ")}; and ${more} more` : t.join("; ");
  return ` New: ${list}. Fleet → Versions has the list.`;
}

export const newestRule = (list: NewThing[] = WHATS_NEW): number => Math.max(0, ...list.map((x) => x.rule));

/** Grouped by day for the page, newest day first. */
export function byDay(list: NewThing[]): { day: string; things: NewThing[] }[] {
  const out: { day: string; things: NewThing[] }[] = [];
  for (const x of list) {
    const g = out.find((d) => d.day === x.day);
    if (g) g.things.push(x);
    else out.push({ day: x.day, things: [x] });
  }
  return out;
}
