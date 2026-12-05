# AIDE

A thread-first IDE for working with AI agents, for Windows and macOS.

## What it does

- **One thread per task.** Each thread is a Claude Code session with its own conversation, plan, changed
  files and status.
- **A worktree per thread.** In a git repository every thread gets its own worktree and branch
  (`aide/<task>`), under `~/.aide/worktrees`, so parallel agents cannot overwrite each other.
- **"Where was I?"** After every turn AIDE writes a short summary of where the thread stands and what the
  next move is. Come back after a while and it greets you with that instead of a wall of chat.
- **Sorted by who has to act.** The sidebar groups threads into *Needs you*, *Working*, *Your move*,
  *Parked* and *Done*, not by project.
- **Overlap alarm.** If two live threads change the same file, both are flagged, so you do not end up with
  two agents fixing the same bug in different ways.
- **A load meter, not a limit.** It shows how many threads you have open and Weinberg's estimate of what
  that costs you. You can open as many as you like; the colour tells you how heavy it is: green up to 3,
  yellow at 4–5, orange at 6–8, red above 8.
- **Park with a note.** Set a thread aside with a note to your future self; it stops counting toward your
  load.
- **Review without leaving.** See each thread's diff against the commit it started from, or open the
  worktree in your editor.
- **Several repositories per thread.** A task that touches more than one repository gets a worktree and the
  same branch name in each, side by side under `~/.aide/worktrees/<thread>/`. The first repository is the
  agent's working folder; the others are added as extra folders, and their `CLAUDE.md` files are read too.
- **Model and effort per thread.** Pick the model and how hard it thinks when you start a thread, and change
  either at any time under the message box, also mid-conversation. The lists are the ones your account
  offers.
- **Queue your next message.** While the agent works, keep writing: messages wait in a queue and are sent
  the moment the turn ends. Stop the agent and they are held for you instead of sent.
- **Your skills.** Type `/` in the message box to pick one of your own, the project's or your plugins'
  skills; the thread's panel lists them too.
- **Your MCP servers.** Threads load the same user, project and plugin configuration Claude Code does, so
  the MCP servers you already have are available. Each thread lists them with their connection status, and
  a server that needs a sign-in gets a **Sign in** button that runs its sign-in in your browser.
- **Commit, push, pull request.** From the thread: commit its changes, push its branch and open the pull
  request, per repository. The pull request then shows up in the thread's links.
- **Search every conversation.** The switcher (`Ctrl+K`) also looks inside all conversations and jumps to
  the message it finds.
- **A terminal in every thread.** A real shell that opens in the thread's own folder (its worktree), under
  the conversation. It keeps running while you look at other threads, and files you change there show up in
  the thread's changes. The shell is PowerShell on Windows and your login shell on macOS; Settings takes
  another one.
- **Two threads side by side.** Open a second thread beside the current one: the split button in the
  header, Ctrl/⌘+click in the sidebar, or Ctrl+Enter in the switcher. The side panel follows the pane you
  are in, and both threads count as seen.
- **Links to the outside world.** Optional integrations, switched on in Settings, add a Links panel to each
  thread. See below.

## Integrations

All off by default, so the app stays clean where you do not use them.

A thread's links are only what belongs to that thread, each with an icon and colour for its state, which
the sidebar and overview repeat in small.

- **Jira.** Give a thread a ticket key (typed, fetched in the new-thread dialog, or picked up from the first
  line of your brief). The Links panel then shows the ticket and its parent with their status, and the agent
  is told which ticket the work belongs to. The key leads the branch name
  (`aide/SHOP-482-fix-stale-cache-1a2b3c`; the prefix is a setting). Works with Jira Cloud (email + API
  token) and Data Center (personal access token).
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
register it in `src/main/integrations/index.ts`; the Links panel renders whatever it returns.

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
