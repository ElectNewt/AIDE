import hljs from 'highlight.js/lib/common'
import dart from 'highlight.js/lib/languages/dart'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import fsharp from 'highlight.js/lib/languages/fsharp'
import groovy from 'highlight.js/lib/languages/groovy'
import nginx from 'highlight.js/lib/languages/nginx'
import powershell from 'highlight.js/lib/languages/powershell'
import properties from 'highlight.js/lib/languages/properties'
import protobuf from 'highlight.js/lib/languages/protobuf'
import scala from 'highlight.js/lib/languages/scala'

/**
 * Colours code the way an editor does, by the language of the file. The
 * common languages come with the highlighter; these are the extra ones.
 */
hljs.registerLanguage('dart', dart)
hljs.registerLanguage('dockerfile', dockerfile)
hljs.registerLanguage('fsharp', fsharp)
hljs.registerLanguage('groovy', groovy)
hljs.registerLanguage('nginx', nginx)
hljs.registerLanguage('powershell', powershell)
hljs.registerLanguage('properties', properties)
hljs.registerLanguage('protobuf', protobuf)
hljs.registerLanguage('scala', scala)

/** File endings the highlighter does not know by themselves. */
const BY_ENDING: Record<string, string> = {
  // Project and markup files that are XML underneath.
  csproj: 'xml',
  fsproj: 'xml',
  vbproj: 'xml',
  props: 'xml',
  targets: 'xml',
  config: 'xml',
  resx: 'xml',
  xaml: 'xml',
  axaml: 'xml',
  nuspec: 'xml',
  razor: 'xml',
  cshtml: 'xml',
  vue: 'xml',
  svelte: 'xml',
  astro: 'xml',
  jsonc: 'json',
  json5: 'json',
  webmanifest: 'json',
  map: 'json',
  psm1: 'powershell',
  psd1: 'powershell',
  env: 'bash',
  gradle: 'groovy',
  editorconfig: 'ini',
  gitconfig: 'ini',
  mdx: 'markdown',
  tf: 'ini',
  proto: 'protobuf'
}

/** Files known by their whole name. */
const BY_NAME: Record<string, string> = {
  dockerfile: 'dockerfile',
  containerfile: 'dockerfile',
  makefile: 'makefile',
  gemfile: 'ruby',
  rakefile: 'ruby',
  jenkinsfile: 'groovy',
  '.bashrc': 'bash',
  '.zshrc': 'bash',
  '.gitconfig': 'ini',
  '.editorconfig': 'ini',
  '.npmrc': 'ini',
  'nginx.conf': 'nginx'
}

/** A file larger than this is shown as it is: colouring it would make the window wait. */
const MAX_CHARS = 600_000

/** The language a file is written in, going by its name. Undefined when it is not one that gets coloured. */
export function languageOf(file: string): string | undefined {
  const name = file.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? ''
  if (BY_NAME[name]) return BY_NAME[name]
  if (name.startsWith('dockerfile.') || name.endsWith('.dockerfile')) return 'dockerfile'
  if (name.startsWith('.env')) return 'bash'
  const ending = name.includes('.') ? name.split('.').pop()! : ''
  if (!ending) return undefined
  if (BY_ENDING[ending]) return BY_ENDING[ending]
  return hljs.getLanguage(ending) ? ending : undefined
}

/**
 * The highlighter returns one piece of HTML in which a comment or string may
 * run over several lines. This cuts it into lines that each stand alone: what
 * is still open at a line's end is closed there and opened again on the next.
 * The HTML holds only spans and escaped text, so a "<" always starts a tag.
 */
function splitLines(html: string): string[] {
  const lines: string[] = []
  const open: string[] = []
  let current = ''
  for (const [piece] of html.matchAll(/<span[^>]*>|<\/span>|\n|[^<\n]+/g)) {
    if (piece === '\n') {
      lines.push(current + '</span>'.repeat(open.length))
      current = open.join('')
    } else {
      if (piece === '</span>') open.pop()
      else if (piece.startsWith('<span')) open.push(piece)
      current += piece
    }
  }
  lines.push(current + '</span>'.repeat(open.length))
  return lines
}

/**
 * The code as coloured HTML, one entry per line, safe to put in the page as
 * it is. Null when the language is not known or the text is too large; the
 * caller then shows the plain text.
 */
export function highlightLines(code: string, language: string | undefined): string[] | null {
  if (!language || code.length > MAX_CHARS) return null
  try {
    return splitLines(hljs.highlight(code, { language, ignoreIllegals: true }).value)
  } catch {
    return null
  }
}
