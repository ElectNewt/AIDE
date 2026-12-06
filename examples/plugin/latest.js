// The small design of the same thing commits.html shows in full: the last few
// commits, for a section on a project's page or in a thread's side panel.
const out = document.getElementById('out')
const state = document.getElementById('state')

async function load() {
  try {
    const context = await aide.context()
    // A project has room for more rows than a thread's side panel.
    const answer = await aide.run('log', { count: context.place === 'project' ? 5 : 3 })
    out.replaceChildren()
    for (const repo of answer.repos) {
      for (const commit of repo.commits) {
        const row = document.createElement('tr')
        for (const [text, className] of [
          [repo.name, 'muted small'],
          [commit.subject, ''],
          [commit.when, 'muted small']
        ]) {
          const cell = document.createElement('td')
          cell.textContent = text
          cell.className = className
          row.append(cell)
        }
        out.append(row)
      }
    }
    state.textContent = out.children.length ? '' : 'No commits here yet.'
  } catch (error) {
    state.textContent = error.message
  }
}

aide.onContext(load)
load()
