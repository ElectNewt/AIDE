import { describe, expect, it } from 'vitest'
import type { Project, Repo, Thread, ThreadState } from '../shared/types'
import { addFolder, removeProject } from './projects'

const project = (id: string, parentId: string | undefined, folders: string[] = []): Project => ({
  id,
  name: id,
  parentId,
  folders,
  config: {},
  createdAt: 0
})

const tree = (): Project[] => [
  project('shop', undefined, ['/work/shop-api']),
  project('checkout', 'shop', ['/work/payments']),
  project('billing', undefined, ['/work/billing']),
  project('invoices', 'billing')
]
const folders = (projects: Project[]): Record<string, string[]> =>
  Object.fromEntries(projects.map((p) => [p.id, p.folders]))

describe('adding a folder to a project', () => {
  it('adds a folder that another project at the top already has', () => {
    const projects = tree()
    expect(addFolder(projects, 'billing', '/work/shop-api')).toBeNull()
    expect(folders(projects).billing).toEqual(['/work/billing', '/work/shop-api'])
    expect(folders(projects).shop).toEqual(['/work/shop-api'])
  })

  it('adds a folder to a sub-project that a project in another tree already has', () => {
    const projects = tree()
    expect(addFolder(projects, 'invoices', '/work/payments')).toBeNull()
    expect(folders(projects).invoices).toEqual(['/work/payments'])
  })

  it('leaves a folder the project already reaches where it is, and says where it is', () => {
    const projects = tree()
    expect(addFolder(projects, 'checkout', '/work/shop-api/')).toBe('/work/shop-api')
    expect(addFolder(projects, 'checkout', '/work/payments')).toBe('/work/payments')
    expect(folders(projects)).toEqual(folders(tree()))
  })

  it('moves a folder up from the projects inside, which now get it from here', () => {
    const projects = tree()
    expect(addFolder(projects, 'shop', '/work/payments')).toBeNull()
    expect(folders(projects).shop).toEqual(['/work/shop-api', '/work/payments'])
    expect(folders(projects).checkout).toEqual([])
  })
})

const thread = (id: string, projectId: string, state: ThreadState, repoProjects: string[] = []): Thread =>
  ({
    id,
    projectId,
    projectIds: [projectId, ...repoProjects],
    state,
    repos: repoProjects.map((repoProject) => ({ repoId: `${repoProject}-repo`, projectId: repoProject, name: repoProject, cwd: `/work/${repoProject}`, isolated: true }))
  }) as Thread

const repo = (projectId: string): Repo => ({ id: `${projectId}-repo`, projectId, name: projectId, path: `/work/${projectId}` }) as Repo

describe('removing a project', () => {
  it('removes a project whose threads are all done, and files them in the project above', () => {
    const state = { projects: tree(), repos: [repo('checkout')], threads: [thread('t1', 'checkout', 'done'), thread('t2', 'shop', 'open')] }
    removeProject(state, 'checkout')
    expect(state.projects.map((p) => p.id)).toEqual(['shop', 'billing', 'invoices'])
    expect(state.repos).toEqual([])
    expect(state.threads[0].projectId).toBe('shop')
    expect(state.threads[0].projectIds).toEqual(['shop'])
  })

  it('keeps a done thread of a project at the top in the threads, out of every project', () => {
    const state = { projects: tree(), repos: [], threads: [thread('t1', 'billing', 'done')] }
    removeProject(state, 'billing')
    expect(state.threads.map((t) => t.id)).toEqual(['t1'])
    expect(state.threads[0].projectIds).toEqual([])
    expect(state.projects.find((p) => p.id === 'invoices')?.parentId).toBeUndefined()
  })

  it('removes a project whose repositories only done threads in other projects used', () => {
    const state = { projects: tree(), repos: [repo('checkout')], threads: [thread('t1', 'billing', 'done', ['checkout'])] }
    removeProject(state, 'checkout')
    expect(state.projects.some((p) => p.id === 'checkout')).toBe(false)
    expect(state.threads[0].projectIds).toEqual(['billing'])
  })

  it('keeps a project that still has an open or parked thread', () => {
    for (const state of ['open', 'parked'] as const) {
      const projects = tree()
      expect(() => removeProject({ projects, repos: [], threads: [thread('t1', 'checkout', state)] }, 'checkout')).toThrow('still has threads')
      expect(projects).toHaveLength(4)
    }
  })

  it('keeps a project whose repositories an open thread in another project uses', () => {
    const projects = tree()
    expect(() => removeProject({ projects, repos: [], threads: [thread('t1', 'billing', 'open', ['checkout'])] }, 'checkout')).toThrow('still work in')
    expect(projects).toHaveLength(4)
  })
})
