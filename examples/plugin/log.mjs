// A command for the plugin's own page (see "commands" in aide-plugin.json).
// In: the context of the thread or project as JSON on standard input, with what the page passed as "input".
// Out: anything as JSON on standard output; the page gets it back from aide.run().
import { execFileSync } from 'node:child_process'

let text = ''
for await (const chunk of process.stdin) text += chunk
const context = JSON.parse(text)
const count = Math.min(Number(context.input?.count) || 15, 100)

const repos = context.repos.map((repo) => {
  try {
    const log = execFileSync('git', ['-C', repo.worktree, 'log', '-n', String(count), '--pretty=format:%h%x09%an%x09%ar%x09%s'], { encoding: 'utf8' })
    const commits = log
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [hash, author, when, ...subject] = line.split('\t')
        return { hash, author, when, subject: subject.join('\t') }
      })
    return { name: repo.name, branch: repo.branch, commits }
  } catch (error) {
    return { name: repo.name, branch: repo.branch, commits: [], error: String(error.message).split('\n')[0] }
  }
})

console.log(JSON.stringify({ repos }))
