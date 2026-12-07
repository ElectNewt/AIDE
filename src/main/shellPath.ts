import { execFile } from 'node:child_process'
import path from 'node:path'

const MARK = '__AIDE_PATH__'

/** The PATH a shell printed between two marks; "" when the output does not hold both. */
export function pathFrom(output: string): string {
  const start = output.indexOf(MARK)
  if (start < 0) {
    return ''
  }
  const end = output.indexOf(MARK, start + MARK.length)
  if (end < 0) {
    return ''
  }
  return output.slice(start + MARK.length, end).trim()
}

/** The shell's folders first, then those only this process had, each one once. */
export function mergePath(fromShell: string, current: string, delimiter = path.delimiter): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const dir of [...fromShell.split(delimiter), ...current.split(delimiter)]) {
    if (dir && !seen.has(dir)) {
      seen.add(dir)
      out.push(dir)
    }
  }
  return out.join(delimiter)
}

/**
 * An app started from the Dock or a launcher gets only the system's PATH, not the one your shell
 * sets up, so agents would find no Homebrew, node, gh or the like. This reads the PATH of your login
 * shell once and puts it in front. Windows apps get the full PATH anyway.
 */
export function adoptShellPath(timeoutMs = 8000): Promise<void> {
  if (process.platform === 'win32') {
    return Promise.resolve()
  }
  const shell = process.env.SHELL || '/bin/zsh'
  return new Promise((resolve) => {
    execFile(
      shell,
      ['-ilc', `printf '%s%s%s' '${MARK}' "$PATH" '${MARK}'`],
      { timeout: timeoutMs, windowsHide: true },
      (_err, stdout) => {
        const found = pathFrom(String(stdout ?? ''))
        if (found) {
          process.env.PATH = mergePath(found, process.env.PATH ?? '')
        }
        resolve()
      }
    )
  })
}
