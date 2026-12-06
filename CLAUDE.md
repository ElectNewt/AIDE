# Working on AIDE

AIDE is a desktop app (Electron, Windows and macOS) for working with AI agents: one thread per task, each
with its own git worktree, history and summary. The README says what it does for the person using it; this
file is for whoever changes the code.

## Commands

```
npm run dev         run from source; the window reloads as you change the UI
npm run typecheck   both TypeScript projects (main + preload, and the UI)
npm test            unit tests (vitest), a few seconds
npm run test:e2e    builds into out.test/ and drives the real app (playwright), under a minute
npm run check       all three; run it before you say a change is done
npm run build       what `npm run shortcut` and the installers start from
```

The main process does not reload: after a change under `src/main` or `src/preload`, stop `npm run dev` and
start it again.

## Never run against someone's real data

A person's threads, settings and tokens live in the app's user-data folder, and their threads' worktrees
in `~/.aide/worktrees`. When you start the app to try something:

- set `AIDE_USER_DATA` to a scratch folder, always;
- do not start a thread or send a message to an agent unless you were asked to: a turn spends the Claude
  plan of whoever is signed in. The tests never do;
- do not click what opens the system browser (links out, sign-in buttons);
- if an AIDE is already running from this checkout, it is someone's working copy: leave it alone and
  work in a second checkout (a git worktree is enough).

The tests keep to this on their own: temporary folders for data, home folder and repositories, stand-ins
for `npm` and the build in the update test, and a folder dialog answered by the test in the smoke test.

## Where things are

```
src/shared/types.ts      every type both sides share, the Api interface, and pure helpers (tickets, branch
                         names, project settings that inherit, which plugin pieces show and where)
src/main/index.ts        the window, and the `api` object: one handler per Api method. Large; find a
                         method by its name
src/main/agent.ts        agent sessions (Claude Agent SDK), permissions, questions, recaps, usage
src/main/git.ts          worktrees, changed files, diffs, commit and push
src/main/projects.ts     finds the repositories in a project's folders
src/main/plugins.ts      reads aide-plugin.json, runs a plugin's commands and checks
src/main/updates.ts      looks for newer commits of the checkout; scripts/update.mjs finishes an update
src/main/store.ts        the saved state (one JSON file + one transcript per thread), encrypted tokens
src/main/integrations/   Jira and GitHub; both optional, the app must work with neither
src/preload/             index.ts: the one bridge to the UI. plugin.ts: what a plugin's page sees
src/renderer/src/        React UI. store.ts is the zustand store and handles every event from main;
                         components/ has one file per area of the window; styles.css is all the CSS
scripts/                 update.mjs, shortcut.mjs, make-icons.cjs
examples/plugin/         the sample plugin the README walks through; the smoke test loads it
e2e/                     the smoke test
```

Tests sit next to what they test, as `name.test.ts`.

## Adding something the UI can ask main to do

There is one IPC channel. To add a call:

1. add the method to `Api` in `src/shared/types.ts`;
2. add its handler to the `api` object in `src/main/index.ts` (TypeScript complains until you do);
3. call it from the UI as `api.yourMethod(...)`, wrapped in `attempt(...)` so a failure is shown.

Nothing changes in the preload. To tell the UI something it did not ask for, add a member to the
`AideEvent` union in `types.ts`, send it with `emit(...)` in main, and handle it in the `switch` in
`src/renderer/src/store.ts`.

Saved state: add the field to its type, give it a starting value where `store.ts` loads the file (older
files do not have it), and call `store.save()` after changing it. What should not be saved (things read
fresh at each start) is stripped in `store.ts`.

Logic that needs no window or disk goes in `src/shared/types.ts` or a module of its own as a plain
function, with a test. That is the part of this code that is cheap to get right.

## Before you call a change done

- `npm run check` passes.
- Logic you added or changed has a test. For a bug, write the test that fails first.
- For anything you can see, look at it: `npm run dev` with `AIDE_USER_DATA` set, in the light look, at a
  narrow and a wide window. If it is a path every start goes through, add a step to `e2e/smoke.test.ts`.
- Say what you did not try (for example macOS, when you only had Windows).

## How the app should feel

These decide between two ways of building the same thing.

- Things link themselves. No setup step the app could do on its own (finding repositories, the ticket of a
  thread, its pull requests).
- A thread shows what belongs to that thread, nothing from the others.
- State is shown by icon and colour. No warnings that push back, no limits on how much may be open, no
  wording that judges.
- Nothing disappears: what is not needed folds away and can be opened again.
- Plain words in the UI. No "Default" labels: say what will actually happen.
- Light look first.
- Jira, GitHub and plugins are optional. Every screen must make sense without them.
- Where a plugin's pieces sit is the person's choice, by drag and drop; a plugin only says where they
  start.
- New models must not need a new version of the app: read what is available, do not list it in code.

## Things that will trip you up

- `styles.css` was restyled once: later rules override earlier ones for many class names. Search the
  whole file for a class before changing it, and change the rule that wins.
- `src/main/index.ts`, `ContextPanel.tsx`, `Dialogs.tsx` and `ThreadView.tsx` are large. Read the part
  you need by searching for the name, not top to bottom.
- Keep each file's line endings as they are.
- Worktrees live under the home folder (`git.ts` → `workspaceDir`). A test that makes one points the home
  folder at a temporary one first; see `git.test.ts`.
- Paths: compare with `pathKey` / `isInside` from `projects.ts`, never with `===` or `startsWith` (Windows
  ignores case, and `shop-2` is not inside `shop`).
- A plugin's page is a `<webview>` with its own session. From the smoke test, read it through
  `webContents` in the main process, not through the window's page.
- Text in this repository is public: examples and tests use made-up names (`shop`, `SHOP-482`, `acme`).
