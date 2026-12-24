// A plugin's own page. window.aide is what it sees of AIDE:
//   aide.context()        what the page is shown for: a thread, or a project
//   aide.onContext(fn)    called when that changes (a ticket or a branch that came later)
//   aide.run(name, input) runs a command named in aide-plugin.json and gives back what it printed
//   aide.write(text)      puts text in the thread's message box, for you to send
//   aide.open(url)        opens a web address in your browser
const out = document.getElementById('out')
const state = document.getElementById('state')
const filter = document.getElementById('filter')
let repos = []

function cell(text, className) {
  const td = document.createElement('td')
  td.textContent = text
  if (className) td.className = className
  return td
}

function show() {
  const wanted = filter.value.trim().toLowerCase()
  out.replaceChildren()
  for (const repo of repos) {
    const commits = repo.commits.filter((commit) => !wanted || `${commit.subject} ${commit.author}`.toLowerCase().includes(wanted))
    const head = document.createElement("h2")
    head.textContent = repo.branch ? `${repo.name} · ${repo.branch}` : repo.name
    out.append(head)
    if (repo.error || !commits.length) {
      const note = document.createElement('p')
      note.className = 'muted'
      note.textContent = repo.error || 'Nothing to show.'
      out.append(note)
      continue
    }
    const table = document.createElement('table')
    for (const commit of commits) {
      const row = document.createElement('tr')
      row.append(cell(commit.hash, 'mono muted'), cell(commit.subject), cell(commit.author, 'muted'), cell(commit.when, 'muted small'))
      table.append(row)
    }
    out.append(table)
  }
}

async function load() {
  state.textContent = 'Reading…'
  try {
    const context = await aide.context()
    document.getElementById('title').textContent =
      context.place === 'thread' ? `Commits · ${context.thread.ticket ?? context.thread.title}` : `Commits · ${context.project.join(' › ')}`
    // The command runs on your computer, in the plugin's folder, with the context and this input as JSON on its standard input.
    const answer = await aide.run('log', { count: 15 })
    repos = answer.repos
    state.textContent = repos.length ? '' : 'No repositories here yet.'
    show()
  } catch (error) {
    state.textContent = error.message
  }
}

filter.addEventListener('input', show)
document.getElementById('load').addEventListener('click', load)
aide.onContext(load)
load()
