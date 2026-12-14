import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { projectChain, projectSubtree, type Project, type Repo, type Thread } from '../shared/types'
import * as git from './git'

/** Folders that never hold a repository worth offering. */
const SKIP = new Set(['node_modules', 'bin', 'obj', 'dist', 'out', 'build', 'target', 'vendor', 'packages'])
const MAX_REPOS = 300

/** A path in the form two spellings of the same folder share. */
export function pathKey(target: string): string {
  const resolved = path.resolve(target)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Whether `target` is `folder` itself or lies inside it. */
export function isInside(target: string, folder: string): boolean {
  const rel = path.relative(pathKey(folder), pathKey(target))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

export function addFolder(projects: Project[], projectId: string, folder: string): string | null {
  const key = pathKey(folder)
  const chain = projectChain(projects, projectId)
  for (const project of chain) {
    const existing = project.folders.find((f) => pathKey(f) === key)
    if (existing) {
      return existing
    }
  }
  const target = chain.at(-1)
  if (!target) {
    return null
  }
  const inside = projectSubtree(projects, projectId)
  for (const project of projects) {
    if (project !== target && inside.has(project.id)) {
      project.folders = project.folders.filter((f) => pathKey(f) !== key)
    }
  }
  target.folders.push(folder)
  return null
}

export function removeProject(state: { projects: Project[]; repos: Repo[]; threads: Thread[] }, id: string): void {
  const project = state.projects.find((p) => p.id === id)
  if (!project) {
    return
  }
  const active = state.threads.filter((t) => t.state !== 'done')
  if (active.some((t) => t.projectId === id)) {
    throw new Error('This project still has threads. Move or delete them first.')
  }
  if (active.some((t) => t.repos.some((r) => r.projectId === id))) {
    throw new Error("Threads in other projects still work in this project's repositories.")
  }
  const parentId = project.parentId && state.projects.some((p) => p.id === project.parentId) ? project.parentId : undefined
  for (const thread of state.threads) {
    if (thread.projectId === id && parentId) {
      thread.projectId = parentId
      thread.projectIds = [parentId, ...thread.projectIds]
    }
    thread.projectIds = [...new Set(thread.projectIds.filter((p) => p !== id))]
  }
  for (const child of state.projects) {
    if (child.parentId === id) {
      child.parentId = project.parentId
    }
  }
  state.projects = state.projects.filter((p) => p.id !== id)
  state.repos = state.repos.filter((r) => r.projectId !== id)
}

const hasGit = (dir: string): boolean => fs.existsSync(path.join(dir, '.git'))

/** Repositories directly in a folder, or one level further down, as in work/backend/api. */
function reposUnder(folder: string): string[] {
  const found: string[] = []
  const walk = (dir: string, levels: number): void => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (found.length >= MAX_REPOS) return
      if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP.has(entry.name)) continue
      const child = path.join(dir, entry.name)
      if (hasGit(child)) found.push(child)
      else if (levels > 1) walk(child, levels - 1)
    }
  }
  walk(folder, 2)
  return found.sort((a, b) => a.localeCompare(b))
}

type Found = Pick<Repo, 'name' | 'path' | 'isGit'>

/**
 * What a project's folders hold right now. A folder under git is one
 * repository; any other folder stands for the repositories inside it, or for
 * itself when it has none.
 */
async function scan(project: Project): Promise<Found[]> {
  const out = new Map<string, Found>()
  for (const folder of project.folders) {
    if (!fs.existsSync(folder)) continue
    if (hasGit(folder) || (await git.isRepo(folder))) {
      out.set(pathKey(folder), { name: path.basename(folder), path: folder, isGit: true })
      continue
    }
    const inside = reposUnder(folder)
    for (const dir of inside) {
      out.set(pathKey(dir), { name: path.relative(folder, dir).replace(/\\/g, '/'), path: dir, isGit: true })
    }
    if (!inside.length) out.set(pathKey(folder), { name: path.basename(folder), path: folder, isGit: false })
  }
  return [...out.values()]
}

/**
 * Brings the list of repositories in line with what is on disk, so a clone
 * made yesterday is simply there. A repository keeps its id for as long as it
 * stays where it is; one that is gone stays listed while a thread still uses it.
 */
export async function syncRepos(projects: Project[], known: Repo[], threads: Thread[]): Promise<Repo[]> {
  const used = new Set(threads.flatMap((thread) => thread.repos.map((repo) => repo.repoId)))
  const next: Repo[] = []
  for (const project of projects) {
    const before = known.filter((repo) => repo.projectId === project.id)
    const found = await scan(project)
    const kept = new Set<string>()
    for (const item of found) {
      const same = before.find((repo) => pathKey(repo.path) === pathKey(item.path))
      if (same) kept.add(same.id)
      next.push({ id: same?.id ?? randomUUID(), projectId: project.id, ...item })
    }
    for (const repo of before) {
      if (!kept.has(repo.id) && used.has(repo.id)) next.push(repo)
    }
  }
  return next
}
