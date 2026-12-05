/**
 * Starting points for a new project (rule 79), client-safe. A template is not files: it is the first message
 * to the coding agent, which builds the starter in the empty project folder with the tools that machine has.
 * So nothing is downloaded by Daedalus itself, and a template stays current with the tool it names.
 */
export interface ProjectTemplate {
  id: string;
  label: string;
  what: string;
  /** the first message; "{name}" becomes the project's name */
  prompt: string;
}

const RULES = [
  "Work only inside the current folder (it is new and empty, with git already started on branch main).",
  "Never wait for input: every command must run non-interactively (pass the flags that answer its questions).",
  "Add a .gitignore and a short README.md that says what this is and how to run it.",
  "Check your work: install dependencies and run the build (or the tests) once, and fix what fails.",
  "Finish with one commit named \"Start {name}\", then tell me in a few plain sentences what you made and the one command that runs it.",
].join("\n- ");

const t = (id: string, label: string, what: string, ask: string): ProjectTemplate => ({ id, label, what, prompt: `${ask}\n\nRules:\n- ${RULES}` });

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  t("next", "Web app (Next.js)", "A full web app: pages, an API, TypeScript and Tailwind.", "Set up a new Next.js web app called {name} here: the App Router, TypeScript, Tailwind CSS and ESLint, using the current create-next-app in non-interactive mode (in this folder, not a subfolder). Replace the starter page with a simple home page that shows the app's name."),
  t("vite", "Single-page app (Vite + React)", "A fast front end with no server of its own.", "Set up a new Vite + React + TypeScript app called {name} in this folder (not a subfolder), with a simple home screen that shows the app's name."),
  t("api", "API service (Node)", "A small web service with one example endpoint and a test.", "Set up a small Node.js + TypeScript web service called {name} in this folder using Fastify: a GET /health endpoint that returns { ok: true }, a start script, a dev script, and one test for the endpoint using Node's built-in test runner."),
  t("python", "Python service (FastAPI)", "A Python API with one endpoint and a test.", "Set up a Python FastAPI service called {name} in this folder: a virtual environment in .venv, requirements.txt, a GET /health endpoint that returns {\"ok\": true}, and one pytest test for it."),
  t("static", "Simple website", "Plain HTML and CSS, nothing to build.", "Make a small static website called {name} in this folder: index.html, styles.css and one more page, clean and responsive, with no build step. For the check, just make sure every link between the pages works."),
  t("script", "Script or command-line tool", "A tool you run from a terminal.", "Set up a small command-line tool called {name} in this folder in Node.js + TypeScript: a bin entry, a --help option, one example command, and one test."),
];

export const templateById = (id: unknown) => PROJECT_TEMPLATES.find((x) => x.id === id);

/** The first message for a template, or for the owner's own description of what to build. */
export function starterPrompt(name: string, templateId?: string, describe?: string): string | null {
  const tpl = templateById(templateId);
  const extra = (describe ?? "").trim().slice(0, 4000);
  if (tpl) return tpl.prompt.replaceAll("{name}", name) + (extra ? `\n\nAlso, from the owner: ${extra}` : "");
  if (extra) return `This is a new, empty project called ${name} (git is already started on branch main). Build this:\n\n${extra}\n\nRules:\n- ${RULES.replaceAll("{name}", name)}`;
  return null;
}
