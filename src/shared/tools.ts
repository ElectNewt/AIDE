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
