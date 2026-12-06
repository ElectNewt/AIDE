# AIDE

A thread-first IDE for working with AI agents, for Windows and macOS.

## What it does

- **One thread per task.** Each thread is a Claude Code session with its own conversation, plan, changed
  files and status. You start one by writing what you want (`Ctrl+N`); nothing else has to be filled in.
- **Projects are what you are working on.** A project is "working on X": it holds the threads of that work
  and the configuration they share. Projects go inside projects to any depth, so an initiative can hold its
  epics, an epic its tasks and a task its sub-tasks. `+` beside *Projects* makes one; a project's page makes
  the ones inside it.
- **A project says which ticket it is.** On the page of any project or sub-project, link the ticket it
  stands for: a Jira key, or the link of a GitHub issue. The page then shows it in full, read fresh each
  time you open it: key, state, title and what it says. The key and state also show beside the project in
  the tree. Threads on that ticket or issue are filed under the project by themselves.
- **Threads by sub-project.** A project's page lists its own threads first, then each sub-project under
  its name, as deep as they go, with the ticket it stands for; a click on the name opens that sub-project.
- **Configuration is inherited.** A project's page sets, for everything under it: the folders its
  repositories are in, the model, effort and permissions new threads start with, the branch prefix and the
  branch to start from, standing instructions for the agent, and whether Jira and GitHub are used at all.
  Whatever a project leaves open comes from the project it is inside, and at the top from Settings; each
  field shows the value it gets and where from. Standing instructions add up down the tree.
- **Folders, not repositories.** You give a project the folder its repositories are in (or several) and
  AIDE finds the repositories itself, also ones you clone later. A project that is a single repository
  works the same way, and a project inside another reaches its parent's repositories without any setup.
- **Repositories join as the work reaches them.** You do not say up front which repositories a task
  touches. The ones you name in your message are there from the start; the agent reads the rest of the
  project freely and takes a repository into use the moment it has to change it. You can also add one from
  the thread's panel.
- **A worktree per thread and repository.** Every repository a thread changes gets its own worktree and
  branch (`aide/<task>`), under `~/.aide/worktrees/<thread>/`, so parallel agents cannot overwrite each
  other. The original checkouts are never written to: an edit aimed at one is turned away and pointed at
  the thread's own copy.
- **A worktree that is ready to work in.** A worktree has only what git tracks. A project can list the
  local files git ignores (`.env`, `appsettings.Development.json`) to copy from your own checkout into
  each new worktree, and commands to run there once (`package.json => npm ci`, `*.sln => dotnet restore`;
  the part before `=>` limits a command to repositories that have that file). The thread's first message
  waits until they are done, the repository shows as preparing meanwhile, and a setup that fails says so
  in the thread and to the agent.
- **Cleared up after the merge.** Once every pull request of a thread is merged, AIDE removes the thread's
  worktrees and local branches and marks it done: a few minutes after the merge when the thread is idle
  and not on screen, or at once when you mark it done yourself. Nothing is removed that exists nowhere
  else: a worktree with uncommitted files, or with commits that are not what was merged, keeps the thread
  as it is and says why. The conversation stays, and a thread you write to again takes fresh checkouts as
  it needs them. A project can switch this off. It needs the GitHub integration.
- **Everything links itself.** A ticket key in your message or in the branch name links the ticket, its
  parent and the pull requests of the thread's branches, and they are kept up to date while the app is
  open. A thread on a ticket is named by it everywhere: `SHOP-482 Fix stale cache`. Links are refreshed: the thread you are looking at every minute, the others every few minutes.
- **"Where was I?"** After every turn AIDE writes a short summary of where the thread stands and what the
  next move is. Come back after a while and it greets you with that instead of a wall of chat.
- **A tree of your work, or sorted by who has to act.** The sidebar shows the projects as a tree with their
  threads inside; a folded project shows how many threads it holds and whether one needs you. Drag a
  thread or a project to move it. One click switches to *Needs you*, *Working*, *Your move*, *Parked* and
  *Done*. `Ctrl+N` starts a thread in the project you are in.
- **The session at a glance.** Each thread shows its model and effort, how full its context window is, what
  it has cost, and how much of your Claude plan's 5-hour and weekly limits is used and when they start
  again. The command to open the same session in Claude Code (`claude --resume …`) is one click away.
- **It runs on your Claude plan.** AIDE has no API key of its own and never asks for one: every turn is
  Claude Code, signed in the way it is on your machine. The session heading says what pays, *Claude Code ·
  Max* for a plan; if an API key or a cloud provider takes over (an `ANTHROPIC_API_KEY` in the environment
  does that), the heading says so in colour.
- **Only this thread's things.** The side panel starts with what you need when you come back: where the
  thread stands and your note to self. Then its ticket, and the repositories this thread uses: branch,
  pull request and only the files this thread changed. Every section folds away with a click on its
  heading, each repository folds down to its name and the icon of its pull request, which opens the pull
  request when you click it, and a long list of files shows its first twelve.
- **Panels as wide as you like.** Drag the edge of the left panel or of the side panel to resize it; the
  width is remembered, and a double-click on the edge brings back the usual one.
- **Named after the issue.** Start a thread with a link to a GitHub issue and the thread is called by it:
  the number, then the issue's own title, as in *61 - Unify the login bar*. The branch gets the same name
  and the issue shows under *Feature*. The title is read with the GitHub sign-in AIDE already has, so
  private repositories work; with GitHub switched off the number still shows and the title comes from the
  thread's summary.
- **Images in your messages.** Paste a screenshot into the message box, drop image files anywhere on the
  thread, or pick them with the image button; the same on the new-thread page. The agent sees the
  pictures and also gets the files, so it can put one in the repository. A message can be images alone.
  Large ones are shrunk to what Claude takes, they show in the conversation (click one to see it large),
  and like the text you have not sent yet they are still there after a restart.
- **It does not keep asking.** New threads start in *Allow all*: the agent works without asking for
  permission. Settings, a project or a thread can choose *Edits allowed*, *Ask first* or *Plan only*
  instead. When a thread does ask, *Always allow commands* (or file changes, web access, a server's tools)
  settles that kind of action for the thread, and *Allow all* settles everything. Edits aimed at an
  original checkout are still turned away in every mode.
- **Leave it for another day.** Threads, their conversation, plan and summary stay on disk until you delete
  them, their worktrees until you delete the thread or its pull requests are merged, and so does what you
  typed and did not send. An agent that was running when you closed
  the app carries on with your next message. Claude Code clears its own sessions after a while; a thread
  whose session is gone starts a new one from what AIDE kept (the task, the summary, the plan and the end
  of the conversation) and says so in the thread.
- **Overlap alarm.** If two live threads change the same file, both are flagged, so you do not end up with
  two agents fixing the same bug in different ways.
- **A load meter, not a limit.** It shows how many threads you have open, how many of them need you and
  how many are working. You can open as many as you like; the colour tells you how many that is: green up
  to 3, yellow at 4–5, orange at 6–8, red above 8.
- **Park with a note.** Set a thread aside with a note to your future self; it stops counting toward your
  load.
- **Review without leaving.** See each thread's diff against the commit it started from, or open the
  worktree in your editor. The code is coloured by its language, as in an
  editor, in the changes and in the whole file.
- **Several repositories per thread.** A task that touches more than one repository gets a worktree and the
  same branch name in each, side by side under `~/.aide/worktrees/<thread>/`. A thread that starts in a
  known repository works from inside it, so that repository's own Claude settings, skills and MCP servers
  apply; one that starts with none works from the folder its worktrees appear in.
- **Model and effort per thread.** Pick the model and how hard it thinks when you start a thread, and change
  either at any time under the message box, also mid-conversation. The list is read from Claude Code for
  your account, so a new model shows up without a new AIDE. It holds only the names that always run their
  newest version (Opus, Fable, Sonnet, Haiku), not the earlier versions. A new install starts on Opus.
- **Queue your next message.** While the agent works, keep writing: messages wait in a queue and are sent
  the moment the turn ends. Stop the agent and they are held for you instead of sent.
- **Your skills.** Type `/` in the message box to pick one of your own, the project's or your plugins'
  skills; the thread's panel lists them too.
- **Your MCP servers.** Threads load the same user, project and plugin configuration Claude Code does, so
  the MCP servers you already have are available. Each thread lists them with their connection status, and
  a server that needs a sign-in gets a **Sign in** button that runs its sign-in in your browser. One you
  never sign in to is not flagged: only a server that failed to connect is marked.
- **Commit, push, pull request.** From the thread: commit its changes, push its branch and open the pull
  request, per repository. The pull request then shows up in the thread's links.
- **Light or dark.** Light by default; Settings has the choice, including following the system.
- **Search every conversation.** The switcher (`Ctrl+K`) also looks inside all conversations and jumps to
  the message it finds.
- **A terminal in every thread.** A real shell that opens in the thread's own folder (its worktree), under
  the conversation. It keeps running while you look at other threads, and files you change there show up in
  the thread's changes. The shell is PowerShell on Windows and your login shell on macOS; Settings takes
  another one.
- **Two threads side by side.** Open a second thread beside the current one: the split button in the
  header, Ctrl/⌘+click in the sidebar, or Ctrl+Enter in the switcher. The side panel follows the pane you
  are in, and both threads count as seen.
- **Links to the outside world.** Optional integrations, switched on in Settings, show a thread's ticket and pull requests in
  its panel. See below.

## Integrations

All off by default, so the app stays clean where you do not use them.

A thread's links are only what belongs to that thread, each with an icon and colour for its state, which
the sidebar and overview repeat in small.

- **Jira.** Name a ticket key in your message and the thread is linked to it; a thread without one takes the
  key from its branch name. The panel then shows the ticket and its parent with their status, and the agent
  is told which ticket the work belongs to. The key leads the branch name
  (`aide/SHOP-482-fix-stale-cache-1a2b3c`; the prefix is a setting). Works with Jira Cloud (email + API
  token) and Data Center (personal access token).
  The ticket also files the thread: AIDE follows the ticket's parents (sub-task, task, epic and whatever
  is above) and makes those levels as projects under the project you started in, each with its key, title
  and status. Threads on the same ticket end up together. A thread you move yourself stays where you put
  it, and a project you made yourself can be linked to a ticket on its page.
- **GitHub pull requests.** The pull requests opened from the thread's own branch in each of its
  repositories, the ones the thread opened itself (from AIDE or by the agent running `gh pr create`), and
  any you attach by address. Each shows open, draft, merged or closed, and while open its checks and review.
  Public repositories need no sign-in.

**Signing in.** For GitHub, AIDE uses the sign-in git already has on this computer (Windows Credential
Manager, or the macOS Keychain), or the GitHub CLI's. If there is none, *Sign in with GitHub* in Settings
runs the browser sign-in of Git Credential Manager, which stores the result in that same place. A pasted
token works too. Tokens you paste (Jira, GitHub) are encrypted for your user account by the operating
system (Windows data protection, macOS Keychain), never shown again, and only sent to the service they
belong to.

To add another system, implement the small `Integration` interface in `src/main/integrations/types.ts` and
register it in `src/main/integrations/index.ts`; the panel renders whatever it returns.

## Requirements

- Node.js 20 or newer, and git.
- A Claude Code login on this machine (run `claude` once and sign in), or `ANTHROPIC_API_KEY` set in the
  environment. AIDE drives agents through the Claude Agent SDK, which uses the same credentials.

## Run it

```
npm install
npm run dev
```

If `npm run dev` reports `Electron uninstall`, the Electron download was skipped; run
`node node_modules/electron/install.js` once.

## Build an installer

```
npm run dist:win   # on Windows -> dist/*.exe
npm run dist:mac   # on macOS   -> dist/*.dmg
```

Each installer has to be built on its own operating system, because the bundled Claude Code binary is
platform-specific.

The app's icon is drawn in `build/icon.svg`, and bolder for small sizes in `build/icon-small.svg`. After
changing either, `npm run icons` writes the Windows and macOS icon files next to them.

## Keyboard

| Shortcut (Ctrl, or ⌘ on macOS) | Action |
| --- | --- |
| `Ctrl+N` | New thread |
| `Ctrl+K` | Switch thread |
| `Ctrl+J` | Jump to the next thread that needs you |
| `Ctrl+O` | "Where was I?" overview |
| `Ctrl+,` | Settings |
| `` Ctrl+` `` | Show or hide the thread's terminal (Ctrl on macOS too) |
| `Ctrl+\` | Split view: open or close the second thread (Ctrl on macOS too) |
| `Esc` | Close dialog or diff |

## Layout

```
src/shared     types and helpers used by both processes
src/main       Electron main process
  index.ts       window, IPC API
  projects.ts    finds the repositories in a project's folders
  agent.ts       agent sessions (Claude Agent SDK), permissions, recaps
  git.ts         worktrees, changed files, diffs
  terminal.ts    one shell per thread (node-pty)
  store.ts       persistence (JSON state + one transcript file per thread), encrypted tokens
  integrations/  optional links to outside systems (Jira, GitHub)
src/preload    the narrow bridge exposed to the UI
src/renderer   React UI
```

State lives in the app's user-data folder (`%APPDATA%\AIDE` on Windows,
`~/Library/Application Support/AIDE` on macOS). Set `AIDE_USER_DATA` to a folder to run against separate
data.
