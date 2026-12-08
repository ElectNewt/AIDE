const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

export function isFileEditTool(name: string): boolean {
  return FILE_TOOLS.has(name)
}

function baseName(p: unknown): string {
  if (typeof p !== 'string') return ''
  const parts = p.split(/[\\/]/)
  return parts[parts.length - 1] || p
}

function clip(s: unknown, n: number): string {
  if (typeof s !== 'string') return ''
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, n - 1) + '…' : one
}

type ToolCall = { name: string; input: Record<string, unknown> }

const KINDS: { names: string[]; one: string; many: (n: number) => string; byFile?: boolean }[] = [
  { names: ['Read', 'NotebookRead'], one: 'read a file', many: (n) => `read ${n} files`, byFile: true },
  { names: ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'], one: 'edited a file', many: (n) => `edited ${n} files`, byFile: true },
  { names: ['Bash', 'PowerShell'], one: 'ran a command', many: (n) => `ran ${n} commands` },
  { names: ['Grep', 'Glob'], one: 'searched the code', many: (n) => `searched the code ${n} times` },
  { names: ['WebSearch', 'WebFetch'], one: 'looked something up online', many: (n) => `looked up ${n} things online` },
  { names: ['Task', 'Agent'], one: 'handed off a task', many: (n) => `handed off ${n} tasks` }
]

export function summarizeTools(calls: ToolCall[]): string {
  const seen = new Map<number, Set<string>>()
  let other = 0
  for (const call of calls) {
    const kind = KINDS.findIndex((k) => k.names.includes(call.name))
    if (kind < 0) {
      other++
      continue
    }
    const keys = seen.get(kind) ?? new Set<string>()
    const file = call.input.file_path ?? call.input.notebook_path
    keys.add(KINDS[kind].byFile && typeof file === 'string' ? file.toLowerCase() : String(keys.size))
    seen.set(kind, keys)
  }
  const parts = KINDS.flatMap((k, i) => {
    const n = seen.get(i)?.size ?? 0
    return n === 0 ? [] : [n === 1 ? k.one : k.many(n)]
  })
  if (other > 0 && parts.length) parts.push(other === 1 ? 'one more step' : `${other} more steps`)
  else if (other > 0) parts.push(other === 1 ? 'took a step' : `took ${other} steps`)
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** A short human sentence for a tool call, e.g. "Editing cache.ts". */
export function describeTool(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case 'Read':
      return `Reading ${baseName(input.file_path)}`
    case 'Edit':
    case 'MultiEdit':
      return `Editing ${baseName(input.file_path)}`
    case 'Write':
      return `Writing ${baseName(input.file_path)}`
    case 'NotebookEdit':
      return `Editing ${baseName(input.notebook_path)}`
    case 'Bash':
    case 'PowerShell':
      return `Running ${clip(input.command, 70)}`
    case 'Grep':
      return `Searching for ${clip(input.pattern, 50)}`
    case 'Glob':
      return `Finding files ${clip(input.pattern, 50)}`
    case 'Task':
    case 'Agent':
      return `Delegating: ${clip(input.description, 60)}`
    case 'WebFetch':
      return `Fetching ${clip(input.url, 60)}`
    case 'WebSearch':
      return `Searching the web: ${clip(input.query, 50)}`
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return 'Updating the plan'
    case 'AskUserQuestion':
      return 'Asking you a question'
    case 'ExitPlanMode':
      return 'Presenting a plan'
    default:
      return name.startsWith('mcp__') ? name.split('__').slice(1).join(' · ') : name
  }
}
