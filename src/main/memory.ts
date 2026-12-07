import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Claude Code's own folder: ~/.claude, or what CLAUDE_CONFIG_DIR names. */
function claudeDir(home: string): string {
  return process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(home, '.claude')
}

/**
 * The auto-memory folder Claude Code keeps for a session started in that folder: every character
 * that is not a letter or a digit becomes "-" ("/work/shop" → ~/.claude/projects/-work-shop/memory).
 */
export function memoryFolderOf(folder: string, home = os.homedir()): string {
  return path.join(claudeDir(home), 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'), 'memory')
}

/** Whether your own Claude Code settings already name a memory folder; then AIDE leaves it alone. */
export function hasOwnMemoryFolder(home = os.homedir()): boolean {
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(claudeDir(home), 'settings.json'), 'utf8')) as { autoMemoryDirectory?: unknown }
    return typeof settings.autoMemoryDirectory === 'string' && settings.autoMemoryDirectory.trim() !== ''
  } catch {
    return false
  }
}
