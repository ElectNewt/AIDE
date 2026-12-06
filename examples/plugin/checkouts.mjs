// A section's command: the context of the thread comes in as JSON on standard
// input, and a JSON list of rows for the side panel goes out on standard output.
let text = ''
for await (const chunk of process.stdin) text += chunk
const context = JSON.parse(text)

const items = context.repos.map((repo) => ({
  label: repo.name, // short, shown first
  title: repo.branch ?? 'no branch', // the main line
  status: repo.worktree === repo.path ? 'shared' : 'own', // a small pill
  tone: repo.worktree === repo.path ? 'warn' : 'done', // neutral, progress, done, warn or danger
  meta: repo.worktree, // a quiet last line
  url: '' // an http(s) address makes the row a link
}))

console.log(JSON.stringify({ items }))
