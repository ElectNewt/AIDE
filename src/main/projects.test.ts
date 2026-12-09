import { describe, expect, it } from 'vitest'
import type { Project } from '../shared/types'
import { addFolder } from './projects'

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
