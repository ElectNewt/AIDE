const BLOCK = /^\{(code|noformat)(?::[^}]*)?\}(.*)$/

function inline(text: string): string {
  return text
    .replace(/\{\{(.+?)\}\}/g, '`$1`')
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '[$1]($2)')
    .replace(/\[((?:https?|mailto):[^\]\s]+)\]/g, '<$1>')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1**$2**')
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])/g, '$1*$2*')
    .replace(/(^|[^\w-])-(?=\S)([^-\n]*?\S)-(?![\w-])/g, '$1~~$2~~')
}

function tableRow(line: string, header: boolean): string {
  const cells = line
    .trim()
    .replace(header ? /^\|\||\|\|$/g : /^\||\|$/g, '')
    .split(header ? '||' : '|')
    .map((cell) => inline(cell.trim()))
  const row = `| ${cells.join(' | ')} |`
  return header ? `${row}\n|${cells.map(() => ' --- ').join('|')}|` : row
}

export function jiraToMarkdown(text: string): string {
  const out: string[] = []
  let fence: string | undefined
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (fence) {
      const end = line.indexOf(`{${fence}}`)
      if (end === -1) {
        out.push(line)
        continue
      }
      if (line.slice(0, end).trim()) {
        out.push(line.slice(0, end))
      }
      out.push('```')
      fence = undefined
      continue
    }
    const block = BLOCK.exec(line.trim())
    if (block) {
      fence = block[1]
      out.push('```')
      const rest = block[2]
      const end = rest.indexOf(`{${fence}}`)
      if (end !== -1) {
        out.push(rest.slice(0, end), '```')
        fence = undefined
      } else if (rest.trim()) {
        out.push(rest)
      }
      continue
    }
    const heading = /^\s*h([1-6])\.\s+(.*)$/.exec(line)
    if (heading) {
      out.push(`${'#'.repeat(Number(heading[1]))} ${inline(heading[2])}`)
      continue
    }
    const list = /^\s*([*#-]+)\s+(.*)$/.exec(line)
    if (list && /^(\*+|#+|-)$/.test(list[1])) {
      const marks = list[1]
      const indent = '   '.repeat(marks.length - 1)
      out.push(`${indent}${marks.endsWith('#') ? '1.' : '-'} ${inline(list[2])}`)
      continue
    }
    if (/^\s*\|\|/.test(line)) {
      out.push(tableRow(line, true))
      continue
    }
    if (/^\s*\|/.test(line)) {
      out.push(tableRow(line, false))
      continue
    }
    const quote = /^\s*bq\.\s+(.*)$/.exec(line)
    if (quote) {
      out.push(`> ${inline(quote[1])}`)
      continue
    }
    if (/^\s*----\s*$/.test(line)) {
      out.push('---')
      continue
    }
    out.push(inline(line))
  }
  if (fence) {
    out.push('```')
  }
  return out.join('\n')
}
