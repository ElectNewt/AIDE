# AIDE

A thread-first IDE for working with AI agents, for Windows and macOS.

## What it does

The projects, tickets, pull requests and plugin data in the pictures below are made up.

- **One thread per task.** Each thread is a Claude Code session with its own conversation, plan, changed
  files and status. You start one by writing what you want (`Ctrl+N`); nothing else has to be filled in.

  ![A thread: the conversation, where it stands, its ticket, plan and pull request](docs/screenshots/thread.png)

- **Projects are what you are working on.** A project is "working on X": it holds the threads of that work
  and the configuration they share. Projects go inside projects to any depth, so an initiative can hold its
  epics, an epic its tasks and a task its sub-tasks. `+` beside *Projects* makes one; a project's page makes
  the ones inside it.
- **A project says which ticket it is.** On the page of any project or sub-project, link the ticket it
  stands for: a Jira key, or the link of a GitHub issue. The page then shows it in full, read fresh each
  time you open it: key, state, title and what it says. The key and state also show beside the project in
  the tree. Threads on that ticket or issue are filed under the project by themselves.

  ![A project page with its Jira epic, a plugin section and its threads](docs/screenshots/project.png)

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
  A click on the ticket or its parent in the side panel shows its description there; a second click folds it away.
  A ticket that comes up later in the conversation ("now work on SHOP-482") is linked by the agent itself,
  with AIDE's `link_ticket` tool: the thread's branches then take the key in their name, as long as they
  are not on origin yet. A base branch set for a project starts new checkouts from origin's newer copy of
  it, when your local one is only behind. A checkout the agent makes with git in the thread's own folder
  joins the thread, with its branch and pull request. In the panel, repositories with a pull request
  come first, then those with changes; a checkout with neither goes last. A web address in your message
  does not count as naming a repository ("shop.slack.com" is not the `shop` repository), a GitHub link to
  one does.
- **Your tools, also from the Dock.** An app started from the Dock gets only the system's PATH. AIDE reads
  the PATH of your login shell at start, so its agents find what your terminal finds (Homebrew, node, gh).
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
- **Images and files in your messages.** Paste a screenshot into the message box, drop files anywhere on
  the thread, or pick them with the paperclip; the same on the new-thread page. The agent sees the
  pictures and also gets the files, so it can put one in the repository. Any other file (a PDF, a CSV, a
  log, up to 50 MB) it reads from disk. In a thread, a message can be attachments alone. Large images are
  shrunk to what Claude takes. Attachments show in the conversation: click an image to see it large, or a
  file to find it in its folder. Like the text you have not sent yet, they are still there after a restart.
- **It does not keep asking.** New threads start in *Allow all*: the agent works without asking for
  permission. Settings, a project or a thread can choose *Edits allowed*, *Ask first* or *Plan only*
  instead. When a thread does ask, *Always allow commands* (or file changes, web access, a server's tools)
  settles that kind of action for the thread, and *Allow all* settles everything. Edits aimed at an
  original checkout are still turned away in every mode.

  ![A thread asking permission to run a command](docs/screenshots/needs-you.png)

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
  worktree in your editor. A file that was already there shows only its changed lines, highlighted; a new
  file shows whole. The code is coloured by its language, as in an editor.

  ![The diff of a file the thread changed](docs/screenshots/diff.png)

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

  ![A working thread in the dark look](docs/screenshots/dark.png)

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
- **Plugins of your own.** A folder with a small manifest adds pages and sections of your own to a project
  or to a thread, each a piece you can have or leave out. No server, and AIDE itself does not change. See
  below.

  ![A plugin’s dashboard page on a project](docs/screenshots/plugin-project-page.png)

  ![A plugin’s logs page in a thread](docs/screenshots/plugin-thread-page.png)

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

## Plugins

A plugin adds things of your own to AIDE without changing AIDE: tools you use that AIDE knows nothing
about, such as a log search, a dashboard, a board for an epic. This part says how to make one, from an
empty folder to a plugin your team shares.

- [What a plugin is](#what-a-plugin-is)
- [Your first plugin, step by step](#your-first-plugin-step-by-step)
- [While you work on it](#while-you-work-on-it)
- [Keeping and sharing a plugin](#keeping-and-sharing-a-plugin)
- [Using plugins](#using-plugins)
- [Reference](#reference)

[`examples/plugin`](examples/plugin) is a working plugin with one of each kind of piece, to read or to
copy from.

### What a plugin is

A folder with a file named `aide-plugin.json` in it, the manifest, and beside it the files the manifest
names. There is nothing to install, to build or to keep running:

- a plugin's **pages** are plain HTML, CSS and JavaScript files, which AIDE reads from the folder;
- a plugin's **commands** are programs AIDE starts when it needs them (node, python, a shell script,
  anything you can run in a terminal). A command prints its answer and ends.

**Where AIDE looks for plugins**

- `.aide/plugins/` in your home folder, one folder per plugin: `C:\Users\you\.aide\plugins\todos\` on
  Windows, `~/.aide/plugins/todos/` on macOS.
- Any folder you add under Settings → Plugins → *Add a folder…*. It can be a plugin itself, or hold
  several, one per subfolder.

The folder's name is how AIDE knows the plugin, so keep it once people use it.

**What a plugin can add.** Four kinds of piece. A plugin has only the ones its manifest lists, and each is
a piece of its own:

| | on a project or sub-project | in a thread |
|---|---|---|
| a full page | `project.pages`: a tab beside the project's overview | `thread.pages`: a tab beside the conversation |
| a section | `project.sections`: a card on the project's overview | `thread.sidebar`: a section of the side panel |

The thread ones are for work on one ticket. The project ones are for work that is about an epic or an
initiative more than about one ticket.

**What a piece shows.** One of three things:

| it shows | where | you write |
|---|---|---|
| a list of rows | sections | a `command` that prints the rows as JSON |
| a page of your own | full pages and sections | a `page`: an HTML file, which can ask AIDE what it is shown for and run your commands |
| a web page | full pages | a `url`, with the ticket, the branch and the like filled in |

### Your first plugin, step by step

This makes **TODOs**: the `TODO` lines in the code a thread works on, first as a section in the side
panel, then as a page, then for a whole project. It needs node and git, which AIDE needs anyway. The
whole plugin is four small files.

**1. Make the folder and the manifest.** Make the folder `.aide/plugins/todos` in your home folder and
put this in it as `aide-plugin.json`:

```json
{
  "name": "TODOs",
  "description": "The TODO lines in the code you are working on",
  "thread": {
    "sidebar": [{ "title": "TODOs", "command": "node todos.mjs", "every": 60 }]
  }
}
```

It says: in a thread's side panel, add a section called TODOs; its rows are what `node todos.mjs` prints;
what it printed stays good for 60 seconds.

**2. Write the command.** Beside the manifest, as `todos.mjs`:

```js
// Prints the TODO lines in the repositories AIDE tells it about.
import { execFileSync } from 'node:child_process'

// What this is shown for comes in as JSON on standard input.
let text = ''
for await (const chunk of process.stdin) text += chunk
const context = JSON.parse(text)
const limit = context.input?.limit ?? 20

const rows = []
for (const repo of context.repos) {
  let found = ''
  try {
    found = execFileSync('git', ['-C', repo.worktree, 'grep', '-n', '-I', 'TODO'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  } catch {
    // git grep ends with an error when it finds nothing.
  }
  for (const line of found.split('\n').filter(Boolean)) {
    const [file, number, ...rest] = line.split(':')
    rows.push({ label: repo.name, title: rest.join(':').trim(), meta: `${file}:${number}` })
  }
}

// The answer goes out as JSON on standard output.
console.log(JSON.stringify(rows.slice(0, limit)))
```

That is all a command is: AIDE starts it in the plugin's folder and writes what the section is shown for
on its standard input (which thread, which ticket, which repositories and where their files are; the
whole list is under [What a command is told](#what-a-command-is-told)). The command prints a JSON list of
rows and ends. It can be in any language, and it can call anything: a web service, a command line tool, a
database.

You can run it yourself before AIDE does, in PowerShell or a macOS terminal, from the plugin's folder:

```
echo '{"repos":[{"name":"mine","worktree":"C:/path/to/a/repository"}]}' | node todos.mjs
```

**3. See it in AIDE.** Open Settings → Plugins and press *Look again*. TODOs is listed, with its one piece
under "In a thread → Side panel". Open a thread: the side panel has a TODOs section, under Repositories.
If the manifest has a mistake, the plugin is listed with a message that says what and where.

**4. Add a full page.** A section has room for a few rows. A page has the whole space of the thread. Add
the page to the manifest, and name the command so the page may run it:

```json
{
  "name": "TODOs",
  "description": "The TODO lines in the code you are working on",
  "thread": {
    "sidebar": [{ "title": "TODOs", "command": "node todos.mjs", "every": 60 }],
    "pages": [{ "title": "TODOs", "page": "todos.html" }]
  },
  "commands": { "find": "node todos.mjs" }
}
```

`todos.html`:

```html
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <!-- AIDE's own colours and type, light and dark. -->
    <link rel="stylesheet" href="/_aide/style.css" />
  </head>
  <body>
    <div class="row">
      <h1 id="title" class="grow">TODOs</h1>
      <button id="again">Look again</button>
    </div>
    <p id="state" class="muted small"></p>
    <table id="rows"></table>
    <script src="todos.js"></script>
  </body>
</html>
```

`todos.js`:

```js
const rows = document.getElementById('rows')
const state = document.getElementById('state')

async function load() {
  state.textContent = 'Looking…'
  try {
    // What the page is shown for: a thread, or a project.
    const context = await aide.context()
    const where = context.thread ? context.thread.title : context.project.join(' › ')
    document.getElementById('title').textContent = `TODOs · ${where}`

    // Runs "find" from the manifest's commands and gives back what it printed.
    const found = await aide.run('find', { limit: 200 })
    rows.replaceChildren()
    for (const item of found) {
      const row = rows.insertRow()
      row.insertCell().textContent = item.label
      row.insertCell().textContent = item.title
      const file = row.insertCell()
      file.textContent = item.meta
      file.className = 'mono muted'
    }
    state.textContent = found.length ? `${found.length} found` : 'None here.'
  } catch (error) {
    // Show what went wrong on the page itself.
    state.textContent = error.message
  }
}

document.getElementById('again').addEventListener('click', load)
// A ticket or a branch that came later, or another look: load again.
aide.onContext(load)
load()
```

The page is an ordinary web page, with two things from AIDE. The style sheet `/_aide/style.css` gives it
AIDE's look, so it reads as a part of the app. And `window.aide` is how it talks to AIDE:
`aide.context()` says what it is shown for, and `aide.run('find', …)` runs the command named `find` in
the manifest and gives back what it printed. A page cannot read your files or call a service that needs a
token by itself; its commands do that for it. The same `todos.mjs` serves the section and the page here:
what the page passes to `aide.run` reaches the command as `input`.

Press *Look again* in Settings → Plugins. The thread now has a TODOs tab beside Conversation.

**5. The same for a project.** On a project's page a command is told about the project's repositories
instead of a thread's, so the same files work there. Add the project pieces:

```json
  "project": {
    "sections": [{ "title": "TODOs", "command": "node todos.mjs", "every": 300 }],
    "pages": [{ "title": "TODOs", "page": "todos.html" }]
  },
```

A project and the projects inside it now have a TODOs card on their overview and a TODOs tab.

**6. Say what it needs.** This plugin does not work without git. A plugin lists what it needs as
`checks`, so that someone who lacks one is told what to do instead of seeing an error:

```json
  "checks": [{ "title": "git", "command": "git --version", "fix": "Install git, then check again." }]
```

A check passes when its command ends without an error. For a tool you sign in to, check that too, in
order: first that it is installed (`gh --version`), then that you are signed in (`gh auth status`).

The finished manifest:

```json
{
  "name": "TODOs",
  "description": "The TODO lines in the code you are working on",
  "thread": {
    "sidebar": [{ "title": "TODOs", "command": "node todos.mjs", "every": 60 }],
    "pages": [{ "title": "TODOs", "page": "todos.html" }]
  },
  "project": {
    "sections": [{ "title": "TODOs", "command": "node todos.mjs", "every": 300 }],
    "pages": [{ "title": "TODOs", "page": "todos.html" }]
  },
  "commands": { "find": "node todos.mjs" },
  "checks": [{ "title": "git", "command": "git --version", "fix": "Install git, then check again." }]
}
```

From here, a plugin for a service of yours is the same shape: a command that asks the service and prints
rows or data, and a page where rows are not enough. A service that already has a good web page for a
ticket or a branch needs no code at all: a full page with a `url` shows it in a tab (see
[What a piece shows](#what-a-piece-shows)).

### While you work on it

What you have to do after a change:

| you changed | to see it |
|---|---|
| `aide-plugin.json` | Settings → Plugins → *Look again* (or start AIDE again) |
| a page shown in a tab | the reload button at the far end of the tabs |
| a page shown in a section | fold the section away and open it again |
| a section's command | nothing: it runs again once what it printed is older than its `every` |
| a command a page runs | nothing: it is started afresh every time the page calls it |

When something is not right:

| you see | what it is |
|---|---|
| The plugin is not listed in Settings → Plugins | Its folder is not in `.aide/plugins` or in a folder you added, or the file is not named `aide-plugin.json`. Press *Look again* after you fix it. |
| The plugin is listed with a message under its name | A mistake in the manifest. The message names the entry and what is wrong with it. |
| A piece says the plugin "needs" something | One of its `checks` does not pass. Do what its `fix` says, then *Check again*. |
| A section shows "Its command ended with an error" | The command failed or did not print JSON. Run it yourself in a terminal as in step 2 and read what it says. |
| A page shows nothing | An error in its script. Catch errors and write them on the page, as `todos.js` does. |
| `aide` is not defined | `window.aide` exists only in a plugin's own pages (`page`), not in a web page shown by `url`. |

### Keeping and sharing a plugin

A plugin is only a folder, so keep it wherever you keep code: a repository of its own, private if it is
about your company's tools. To use it on another computer, or to give it to a colleague:

1. Clone the repository anywhere.
2. In AIDE: Settings → Plugins → *Add a folder…*, and pick the clone.

A repository can hold several plugins, one per subfolder. Add the repository's folder once and all of
them are found, and a new one appears after `git pull` and *Look again*.

Three things that make a shared plugin pleasant:

- **No secrets in it.** A command runs as you, so it can use what is already on your computer: a command
  line tool you are signed in to, or a token in an environment variable. Add a check that says what to do
  when that is missing.
- **Checks for everything it calls**, so a colleague who lacks a tool reads "Install X" and not a stack
  trace.
- **Small pieces.** Everyone switches the pieces they want on or off and puts them where they like, so
  several small pieces serve people better than one page with everything.

### Using plugins

**Having a piece or not.** Settings → Plugins lists every plugin with its pieces, each with a switch of
its own: a plugin's side panel section without its page, say. A project's page has the same switches for
that project and what is inside it.

**Where a piece sits** is for whoever uses it to decide: drag a tab among the tabs, or a section by its
heading to another place in the side panel or on the project's page. While you drag, lines show where it
can go. AIDE remembers it for you, on this computer. Settings → Plugins has the way back to where the
plugins put their pieces.

**What a plugin needs** is shown in Settings → Plugins, every check with how it stands. AIDE runs the
checks when it starts, when you come back to its window, and on *Check again*. While one does not pass,
the plugin's pieces show what is missing and the fix instead of failing.

**Trust.** A plugin's commands run on your computer as you, like any script you start yourself, so add
only plugins you trust. Its pages are served from its folder and nothing outside it, cannot reach AIDE
beyond `window.aide`, and a link in them to another site opens in your browser.

### Reference

#### The manifest

`aide-plugin.json`, in the plugin's folder:

| field | what it is |
|---|---|
| `name` | What the plugin is called in AIDE. The folder's name if you leave it out. |
| `description` | One line, shown beside the name in Settings. |
| `project.pages` | Full pages for a project or sub-project. |
| `project.sections` | Sections on a project's overview. |
| `thread.pages` | Full pages for a thread. |
| `thread.sidebar` | Sections in a thread's side panel. |
| `commands` | Commands the plugin's own pages may run, as `"name": "command line"`. |
| `checks` | What the plugin needs before it can work. |

An entry in one of the four lists:

| field | for | what it is |
|---|---|---|
| `title` | all | The name on the tab or the section's heading. |
| `page` | all | An HTML file in the plugin's folder. |
| `url` | full pages | A web address (http or https) to show instead of a page of your own. |
| `ask` | full pages | A web page whose address you give for each project: what to ask for, such as "The address of a Grafana dashboard". |
| `css` | full pages with a `url` or `ask` | A style sheet in the plugin's folder that AIDE adds to the web page, to hide what is not needed in AIDE. |
| `command` | sections | A command that prints the section's rows, instead of a page. |
| `every` | sections with a `command` | For how many seconds what it printed stays good. 300 if you leave it out, 30 at least. |
| `height` | sections with a `page` | How tall the section is, in pixels. 240 if you leave it out, between 60 and 1200. |
| `position` | all | Where the piece starts out; see [Where a piece starts out](#where-a-piece-starts-out). |

Each entry has a `title` and one of `page`, `url`, `ask` and `command`.

An entry of `checks`: `title`, a `command` that ends without an error when the thing is there, and `fix`,
which says what to do when it is not. They run in the order given, each with 15 seconds to answer, and
one that does not pass stops the ones after it.

#### What a piece shows

- `page`: a page of the plugin's own, an HTML file in its folder with whatever scripts and styles it needs
  beside it. It is shown as a part of AIDE, without a browser's bar. A full page and a section are
  different designs, so give each its own file: the section's is small, as tall as its `height`, and
  needs no title of its own because AIDE shows the section's. The page sees AIDE as `window.aide`
  (below).
- `url` (full pages only): a web page instead. `{ticket}`, `{ticketTitle}`, `{epic}`, `{issue}`,
  `{branch}`, `{repo}`, `{repos}`, `{thread}`, `{project}`, `{since}`, `{sinceMs}`, `{now}` and `{nowMs}` in
  it are filled in, for example `https://dash.example.com/d/api?var-branch={branch}`. `{epic}` is the
  ticket of the nearest project that has one; on a project `{ticket}` is that too. Each plugin has storage
  of its own, so you sign in to the site once. A web page gets nothing of AIDE.
- `ask` (full pages only): a web page whose address you give for each project, for a site where each
  project has its own page (a dashboard, a board). Until a project has one, its tab asks for the address.
  The projects inside it use the same address unless they have their own, and the gear at the far end
  of the tabs changes it. A `url` as well is the address where none is given. The address you give can
  hold the same values in braces as a `url`.
- `css` (with `url` or `ask`): a style sheet from the plugin's folder that AIDE adds to the web page each
  time it loads, for example to hide a site's menus so only the part you need shows. It depends on how
  the site builds its page, so it can need a change when the site changes.
- `command` (sections only): a list instead of a page. The command runs in the plugin's folder, only for
  what is on screen, and has 20 seconds to answer. It prints a JSON list of rows (below).

#### `window.aide`, in a plugin's own pages

| call | what it does |
|---|---|
| `await aide.context()` | Gives what the page is shown for: the same as [what a command is told](#what-a-command-is-told), without `input`. |
| `aide.onContext(fn)` | Calls `fn(context)` when that changes: a ticket or a branch that came later, the light or dark look. |
| `await aide.run(name, input)` | Runs the command of that name from `commands` and gives back what it printed, as a value where it is JSON and as text where it is not. `input` is anything you want to pass. The command has 60 seconds. If it fails, the call throws with what the command said. |
| `await aide.write(text)` | Puts text in the thread's message box, after anything you were writing there, and shows the conversation. It never sends it: you do. On a project's page it throws, as there is no message box. |
| `aide.open(url)` | Opens a web address in your browser. |

`aide.run` is how a page reaches a service that needs a token or does not allow requests from a web
page: the command does the request.

#### The look: `/_aide/style.css`

Link it in a page and the page has AIDE's colours and type, and follows the light and dark look. Plain
elements are styled already: headings, paragraphs, links, `button` (add `class="primary"` for the main
one), `input`, `select`, `textarea`, `table`, `code` and `pre`. A few classes on top:

| class | what it does |
|---|---|
| `muted`, `small`, `mono` | quiet colour, small type, fixed-width type |
| `row`, `grow` | things side by side; the one with `grow` takes the room that is left |
| `card` | a bordered box |
| `pill`, with `progress`, `done`, `warn` or `danger` | a small rounded label in the colour of that state |

For colours of your own use the variables it defines, such as `var(--text)`, `var(--muted)`,
`var(--border)`, `var(--accent)`, `var(--panel)`, so they follow light and dark too.

#### The rows a section's command prints

A JSON list, or an object with the list as `items`. At most 50 rows are shown. Each row has any of:

| field | what it is |
|---|---|
| `label` | Short, shown first: a key, a name. |
| `title` | The main line. A row needs this or a `label`. |
| `status` | A small pill: "open", "firing", "3 failed". |
| `tone` | The pill's colour: `neutral`, `progress`, `done`, `warn` or `danger`. |
| `meta` | A quiet last line. |
| `url` | An http(s) address makes the row a link, opened in your browser. |

```json
[
  { "label": "api", "title": "High error rate on checkout", "status": "firing", "tone": "danger", "meta": "since 14:02", "url": "https://alerts.example.com/123" },
  { "label": "web", "title": "Slow first paint", "status": "resolved", "tone": "done" }
]
```

#### What a command is told

Every command, a section's or one a page runs, gets this as JSON on its standard input:

```json
{
  "place": "thread",
  "theme": "light",
  "project": ["shop", "Checkout"],
  "projectTicket": { "key": "SHOP-400", "title": "New checkout", "status": "In Progress", "url": "…" },
  "thread": {
    "id": "…",
    "title": "Checkout returns 502",
    "goal": "…",
    "state": "open",
    "ticket": "SHOP-482",
    "ticketTitle": "…",
    "issue": null,
    "branch": "aide/SHOP-482-…",
    "createdAt": "2026-01-15T09:30:00.000Z",
    "pullRequests": [{ "url": "…", "state": "open" }]
  },
  "repos": [{ "name": "api", "path": "…", "worktree": "…", "branch": "aide/SHOP-482-…" }],
  "pullRequests": [{ "url": "…", "state": "open" }],
  "input": { "limit": 200 }
}
```

- `place` is `"thread"` or `"project"`.
- `project` is the names from the top project down to the one this is in.
- `projectTicket` is the ticket of the nearest project that has one (an epic, say), or `null`.
- `repos`: `path` is your own checkout of the repository and `worktree` is where this thread's files are.
  Read the code from `worktree`.
- `input` is what a page passed to `aide.run`; a section's command has none.
- On a project, `thread` is `null`, `repos` are the project's repositories, and `threads` lists the
  threads inside it, each like `thread` above.

The same is in the environment for a quick script: `AIDE_THREAD` (the thread's id), `AIDE_TICKET`,
`AIDE_BRANCH` and `AIDE_PROJECT` (the names joined with `/`).

A command runs in the plugin's folder, so it can read files beside it by a relative name.

#### Where a piece starts out

Everyone can drag a piece to where they want it. `position` is only where it is before that:

- a full page: a number, its place among the tabs after the first one. Lower comes first.
- a project section: `top` (under the project's ticket; this is where it goes if you leave it out),
  `after-threads` or `bottom`.
- a side panel section: `top`, `after-summary`, `after-feature`, `after-repositories` (if you leave it
  out), `after-session`, `after-skills` or `bottom`.

## Requirements

- Node.js 20 or newer, and git.
- A Claude Code login on this machine (run `claude` once and sign in), or `ANTHROPIC_API_KEY` set in the
  environment. AIDE drives agents through the Claude Agent SDK, which uses the same credentials.

## Install it and keep it up to date

AIDE runs from its own git checkout and updates itself from there, so a new version is one click and
there is no installer to build.

```
git clone https://github.com/ElectNewt/AIDE.git
cd AIDE
npm install
npm run shortcut
```

`npm run shortcut` builds AIDE and makes a shortcut that starts it like an installed app, without a
terminal: **AIDE** on the desktop and in the Start menu on Windows, `AIDE.app` in `~/Applications` on
macOS. The shortcut points at the folder you cloned into, so keep the folder; run `npm run shortcut` again
if you move it.

**Updates.** AIDE looks at its repository when it starts and every half hour. When the branch it follows
has changes it lacks, or its checkout has commits it was not built from, a download icon shows beside
its name at the top of the sidebar. Click it to see what is new, then *Update and restart*: AIDE takes
the changes, closes, builds itself again and comes back, and says how it went. Your threads and settings
are kept. Settings → Updates shows what it follows and has *Look now*.

- It only ever takes changes git can add on top of what the checkout has. If you changed files in the
  checkout or made commits of your own there, it says so and leaves everything as it is.
- If the new version does not build, AIDE comes back as it was, with what went wrong and where the log
  is.
- Threads that are working when you update stop where they are; the dialog says how many.
- By hand it is `git pull`, `npm install`, `npm run build`, then start AIDE.

## Work on AIDE itself

```
npm install
npm run dev
```

This runs AIDE from the source and reloads the window as you change it. The update icon works here too,
but only takes the changes: you start `npm run dev` again yourself.

If `npm run dev` reports `Electron uninstall`, the Electron download was skipped; run
`node node_modules/electron/install.js` once.

Before you keep a change:

```
npm run typecheck   the types, in both halves of the app
npm test            the unit tests: a few seconds
npm run test:e2e    builds a copy into out.test/, starts it on empty data and clicks through it
npm run check       all three
```

The tests use folders of their own for data, home folder and repositories, and never start an agent, so
they touch nothing of your AIDE and use nothing of your Claude plan. `CLAUDE.md` says where things are
and how to add to them; it is written for an agent working on this code, and reads fine for a person.

## Build an installer

An installed copy does not update itself; for that, run AIDE from a checkout as above.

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
  plugins.ts     reads plugins and runs their commands
  updates.ts     looks for a newer AIDE in the checkout it runs from
  terminal.ts    one shell per thread (node-pty)
  store.ts       persistence (JSON state + one transcript file per thread), encrypted tokens
  integrations/  optional links to outside systems (Jira, GitHub)
src/preload    the narrow bridge exposed to the UI
src/renderer   React UI
scripts        finishing an update, the desktop shortcut, the icons
examples       the sample plugin
e2e            the test that starts the real app
```

State lives in the app's user-data folder (`%APPDATA%\AIDE` on Windows,
`~/Library/Application Support/AIDE` on macOS). Set `AIDE_USER_DATA` to a folder to run against separate
data.
