import { describe, expect, it } from 'vitest'
import type { LinkItem, PlacedPiece, Plugin, PluginKind, PluginPiece, PluginPlace, Project, Settings, Thread } from './types'
import {
  asTicketKey,
  attachedNote,
  isImage,
  safeFileName,
  sizeLabel,
  closedPrs,
  draftWith,
  findIssue,
  findPrUrls,
  findTicketKey,
  givenAddress,
  keyLabel,
  landsAfter,
  movedLayout,
  namedIn,
  orderPrs,
  parsePrUrl,
  pieceAddress,
  piecesFor,
  pluginNeeds,
  pluginUrl,
  pluginsFor,
  prFileStatus,
  projectChain,
  projectSubtree,
  resolveConfig,
  shortenIssueLinks,
  threadName,
  ticketOf,
  workName
} from './types'

/* Only what each function reads is filled in; the rest of these shapes does not matter here. */

const project = (id: string, parentId?: string, more: Partial<Project> = {}): Project => ({ id, name: id, parentId, folders: [], config: {}, createdAt: 1_700_000_000_000, ...more }) as Project

const settings = (plugins: Partial<Settings['plugins']> = {}): Settings =>
  ({
    defaultModel: 'default',
    defaultEffort: 'medium',
    defaultPermissionMode: 'acceptEdits',
    branchPrefix: 'aide/',
    plugins: { folders: [], off: [], layout: {}, ...plugins }
  }) as Settings

const piece = (place: PluginPlace, kind: PluginKind, title: string, more: Partial<PluginPiece> = {}): PluginPiece => ({
  id: `${place}-${kind}-${title.toLowerCase()}`,
  place,
  kind,
  title,
  every: 300,
  height: 240,
  order: 100,
  spot: kind === 'section' ? (place === 'project' ? 'top' : 'after-repositories') : '',
  ...more
})

const plugin = (id: string, pieces: PluginPiece[], more: Partial<Plugin> = {}): Plugin => ({ id, name: id, dir: `/plugins/${id}`, pieces, checks: [], commands: {}, enabled: true, ...more })

const keys = (entries: PlacedPiece[]): string[] => entries.map((entry) => entry.key)

describe('finding a ticket key', () => {
  it('finds it in a sentence and in a branch name', () => {
    expect(findTicketKey('Fix SHOP-482: stale cache')).toBe('SHOP-482')
    expect(findTicketKey('aide/SHOP-482-fix-stale-cache-1a2b3c')).toBe('SHOP-482')
    expect(findTicketKey('see AB2-7 and SHOP-1')).toBe('AB2-7')
  })
  it('finds none in text without one', () => {
    expect(findTicketKey('shop-482 in small letters')).toBe('')
    expect(findTicketKey('A-1 has too short a project')).toBe('')
    expect(findTicketKey('no key here')).toBe('')
  })
  it('takes a key given on its own, in any case', () => {
    expect(asTicketKey(' shop-482 ')).toBe('SHOP-482')
    expect(asTicketKey('AB2-7')).toBe('AB2-7')
  })
  it('takes nothing that is more or less than one key', () => {
    expect(asTicketKey('SHOP-482 and more')).toBe('')
    expect(asTicketKey('see SHOP-482')).toBe('')
    expect(asTicketKey('A-1')).toBe('')
    expect(asTicketKey('')).toBe('')
  })
})

describe('a name in a message', () => {
  it('is found as a word of its own', () => {
    expect(namedIn('fix the shop cache', 'shop')).toBe(true)
    expect(namedIn('Shop: fix the cache', 'shop')).toBe(true)
    expect(namedIn('fix shop-web next', 'shop-web')).toBe(true)
    expect(namedIn('go shopping', 'shop')).toBe(false)
    expect(namedIn('an ab test', 'ab')).toBe(false)
  })
  it('is not found inside a web address', () => {
    expect(namedIn('see https://shop.slack.com/archives/C1/p2 and hide it', 'shop')).toBe(false)
    expect(namedIn('the page http://docs.acme.dev/shop/setup', 'shop')).toBe(false)
    expect(namedIn('see https://shop.slack.com/x, then fix the shop', 'shop')).toBe(true)
  })
  it('is found in a GitHub link to that repository', () => {
    expect(namedIn('look at https://github.com/acme/shop/pull/7', 'shop')).toBe(true)
    expect(namedIn('look at https://github.com/acme/shop.git', 'shop')).toBe(true)
    expect(namedIn('look at https://github.com/shop/billing/pull/7', 'shop')).toBe(false)
  })
})

describe('the name of a thread\'s work', () => {
  it('starts with the ticket, then the title, then a piece of the id', () => {
    expect(workName('fix-stale-cache', '1a2b3c4d-0000', 'SHOP-482')).toBe('SHOP-482-fix-stale-cache-1a2b3c')
  })
  it('starts with the issue number when there is no ticket', () => {
    expect(workName('fix-stale-cache', '1a2b3c4d-0000', undefined, 17)).toBe('17-fix-stale-cache-1a2b3c')
    expect(workName('fix-stale-cache', '1a2b3c4d-0000', '')).toBe('fix-stale-cache-1a2b3c')
  })
})

describe('pull request and issue links', () => {
  it('reads a pull request address', () => {
    expect(parsePrUrl('https://GitHub.com/acme/api/pull/91/files')).toEqual({ host: 'github.com', owner: 'acme', repo: 'api', number: 91 })
    expect(parsePrUrl('https://github.com/acme/api/issues/91')).toBeUndefined()
  })
  it('finds every pull request in a text, each once', () => {
    const text = 'Opened https://github.com/acme/api/pull/91 and https://GITHUB.com/acme/api/pull/91, then https://git.example.com/a/b/pull/2.'
    expect(findPrUrls(text)).toEqual(['https://github.com/acme/api/pull/91', 'https://git.example.com/a/b/pull/2'])
  })
  it('finds the pull requests that gh says it closed', () => {
    const prs = ['https://github.com/acme/shop/pull/1', 'https://github.com/acme/shop/pull/12', 'https://git.example.com/acme/api/pull/1']
    expect(closedPrs(prs, '✓ Closed pull request Acme/Shop#1 (Fix the cart)')).toEqual(['https://github.com/acme/shop/pull/1'])
    expect(closedPrs(prs, '! Pull request acme/shop#12 (Fix the cart) is already closed')).toEqual([])
    expect(closedPrs(prs, 'X Pull request acme/shop#12 (Fix the cart) can\'t be closed because it was already merged')).toEqual([])
    expect(closedPrs(prs, 'no pull requests found')).toEqual([])
  })
  it('finds a GitHub issue, on github.com or an Enterprise host, and nothing elsewhere', () => {
    expect(findIssue('work on https://github.com/acme/api/issues/61 please')).toEqual({ url: 'https://github.com/acme/api/issues/61', host: 'github.com', owner: 'acme', repo: 'api', number: 61 })
    expect(findIssue('https://github.acme.dev/team/web/issues/7')?.host).toBe('github.acme.dev')
    expect(findIssue('https://gitlab.com/acme/api/issues/61')).toBeUndefined()
  })
  it('lists open pull requests first, then drafts, merged and closed ones, each group in its first order', () => {
    const pr = (label: string, state?: LinkItem['state']): LinkItem => ({ id: label, relation: 'Pull request', label, title: label, url: label, state })
    const ordered = orderPrs([pr('shop#3', 'merged'), pr('shop#4', 'open'), pr('shop#5', 'closed'), pr('shop#6'), pr('shop#7', 'draft'), pr('shop#8', 'open')])
    expect(ordered.map((item) => item.label)).toEqual(['shop#4', 'shop#8', 'shop#7', 'shop#3', 'shop#5', 'shop#6'])
  })
  it('reads the state GitHub gives a file of a pull request', () => {
    expect(prFileStatus('added')).toBe('added')
    expect(prFileStatus('removed')).toBe('deleted')
    expect(prFileStatus('renamed')).toBe('renamed')
    expect(prFileStatus('modified')).toBe('modified')
    expect(prFileStatus('changed')).toBe('modified')
  })
  it('cuts an issue link down to its number', () => {
    expect(shortenIssueLinks('work on https://github.com/acme/api/issues/61 and https://github.com/acme/web/issues/9')).toBe('work on #61 and #9')
  })
})

describe('how a thread and a project are named', () => {
  it('puts the ticket or the issue number before the title', () => {
    expect(threadName({ ticket: 'SHOP-482', title: 'Stale cache' } as Thread)).toBe('SHOP-482 Stale cache')
    expect(threadName({ ticket: '', issue: { number: 61 }, title: 'Stale cache' } as Thread)).toBe('61 - Stale cache')
    expect(threadName({ ticket: '', title: 'Stale cache' } as Thread)).toBe('Stale cache')
    expect(keyLabel({ ticket: '' } as Thread)).toBe('')
  })
  it('gives a project its ticket, or its GitHub issue in the same shape', () => {
    expect(ticketOf(project('p', undefined, { ticket: 'SHOP-400', ticketTitle: 'New checkout', ticketStatus: 'In Progress' }))).toMatchObject({ key: 'SHOP-400', title: 'New checkout', status: 'In Progress' })
    expect(ticketOf(project('p', undefined, { issue: { url: 'u', host: 'github.com', owner: 'acme', repo: 'api', number: 61, state: 'closed' } }))).toMatchObject({ key: 'api#61', status: 'Closed', url: 'u' })
    expect(ticketOf(project('p'))).toBeUndefined()
  })
})

describe('projects inside projects', () => {
  const projects = [project('shop'), project('checkout', 'shop'), project('payments', 'checkout'), project('other')]
  it('lists a project and everything it is inside, the top one first', () => {
    expect(projectChain(projects, 'payments').map((p) => p.id)).toEqual(['shop', 'checkout', 'payments'])
    expect(projectChain(projects, 'missing')).toEqual([])
    expect(projectChain(projects, undefined)).toEqual([])
  })
  it('does not go round for ever when two projects name each other as parent', () => {
    expect(projectChain([project('a', 'b'), project('b', 'a')], 'a').map((p) => p.id)).toEqual(['b', 'a'])
  })
  it('lists a project and everything inside it', () => {
    expect([...projectSubtree(projects, 'shop')].sort()).toEqual(['checkout', 'payments', 'shop'])
    expect([...projectSubtree(projects, 'other')]).toEqual(['other'])
  })
})

describe('what applies to work in a project', () => {
  const projects = [
    project('shop', undefined, { config: { model: 'opus', branchPrefix: 'shop/', instructions: 'Run the tests.', pluginsOff: ['obs'] } }),
    project('checkout', 'shop', { config: { model: 'haiku', tidy: false, instructions: '  Never touch billing.  ' } }),
    project('plain')
  ]
  it('starts from Settings', () => {
    expect(resolveConfig(projects, settings(), 'plain')).toMatchObject({ model: 'default', effort: 'medium', permissionMode: 'acceptEdits', branchPrefix: 'aide/', tidy: true, jira: true, github: true, pluginsOff: [], instructions: [], from: {} })
    expect(resolveConfig(projects, settings(), undefined).model).toBe('default')
  })
  it('lets a project set its own, and a project inside it set them again', () => {
    const top = resolveConfig(projects, settings(), 'shop')
    expect(top).toMatchObject({ model: 'opus', branchPrefix: 'shop/', tidy: true, pluginsOff: ['obs'] })
    const inner = resolveConfig(projects, settings(), 'checkout')
    expect(inner).toMatchObject({ model: 'haiku', branchPrefix: 'shop/', tidy: false, pluginsOff: ['obs'] })
    expect(inner.from).toMatchObject({ model: 'checkout', branchPrefix: 'shop', tidy: 'checkout', pluginsOff: 'shop' })
  })
  it('adds up the standing instructions, the top project first', () => {
    expect(resolveConfig(projects, settings(), 'checkout').instructions).toEqual([
      { from: 'shop', text: 'Run the tests.' },
      { from: 'checkout', text: 'Never touch billing.' }
    ])
  })
})

describe('which plugin pieces show', () => {
  const obs = plugin('obs', [
    piece('thread', 'page', 'Logs', { order: 2 }),
    piece('thread', 'section', 'Alerts', { spot: 'top' }),
    piece('thread', 'section', 'Budget'),
    piece('project', 'page', 'Board')
  ])
  const sample = plugin('sample', [piece('thread', 'page', 'Commits', { order: 1 }), piece('thread', 'section', 'Checkouts', { spot: 'bottom' })])
  const broken = plugin('broken', [piece('thread', 'page', 'Never')], { error: 'bad manifest' })
  const off = plugin('off', [piece('thread', 'page', 'Hidden')], { enabled: false })
  const all = [obs, sample, broken, off]
  const projects = [project('shop', undefined, { config: { pluginsOff: ['sample/thread-section-checkouts'] } }), project('quiet', undefined, { config: { pluginsOff: ['obs'] } })]

  it('leaves out a plugin that is switched off, has a mistake, or is off for the project', () => {
    expect(pluginsFor(all, projects, settings(), undefined).map((p) => p.id)).toEqual(['obs', 'sample'])
    expect(pluginsFor(all, projects, settings(), 'quiet').map((p) => p.id)).toEqual(['sample'])
  })
  it('gives the pieces of one kind at one place, in the order they show', () => {
    expect(keys(piecesFor(all, projects, settings(), undefined, 'thread', 'page'))).toEqual(['sample/thread-page-commits', 'obs/thread-page-logs'])
    expect(keys(piecesFor(all, projects, settings(), undefined, 'project', 'page'))).toEqual(['obs/project-page-board'])
    expect(keys(piecesFor(all, projects, settings(), undefined, 'project', 'section'))).toEqual([])
  })
  it('leaves out a single piece switched off in Settings or for the project', () => {
    expect(keys(piecesFor(all, projects, settings({ off: ['obs/thread-section-alerts'] }), undefined, 'thread', 'section'))).toEqual(['obs/thread-section-budget', 'sample/thread-section-checkouts'])
    expect(keys(piecesFor(all, projects, settings(), 'shop', 'thread', 'section'))).toEqual(['obs/thread-section-alerts', 'obs/thread-section-budget'])
  })
  it('puts a piece you dragged where you dragged it', () => {
    const moved = settings({ layout: { 'obs/thread-page-logs': { order: 0 }, 'obs/thread-section-budget': { spot: 'bottom', order: 0 }, 'sample/thread-section-checkouts': { spot: 'bottom', order: 1 } } })
    expect(keys(piecesFor(all, projects, moved, undefined, 'thread', 'page'))).toEqual(['obs/thread-page-logs', 'sample/thread-page-commits'])
    const sections = piecesFor(all, projects, moved, undefined, 'thread', 'section')
    expect(sections.filter((entry) => entry.piece.spot === 'bottom').map((entry) => entry.key)).toEqual(['obs/thread-section-budget', 'sample/thread-section-checkouts'])
  })
  it('keeps a piece at its own spot when the remembered one does not exist here', () => {
    const odd = settings({ layout: { 'obs/thread-section-budget': { spot: 'after-threads', order: 0 } } })
    expect(piecesFor(all, projects, odd, undefined, 'thread', 'section').find((entry) => entry.key === 'obs/thread-section-budget')?.piece.spot).toBe('after-repositories')
  })
  it('says what a plugin still needs', () => {
    const needy = plugin('needy', [], { checks: [{ title: 'a', command: 'x', ok: true }, { title: 'b', command: 'y', ok: false }, { title: 'c', command: 'z' }] })
    expect(pluginNeeds(needy).map((check) => check.title)).toEqual(['b'])
  })
})

describe('dragging a piece somewhere else', () => {
  // Three tabs in a row, as piecesFor gives them.
  const tabs: PlacedPiece[] = ['A', 'B', 'C'].map((title, order) => {
    const owner = plugin('p', [piece('thread', 'page', title, { order })])
    return { key: `p/${owner.pieces[0].id}`, plugin: owner, piece: owner.pieces[0] }
  })
  const [a, b, c] = tabs.map((entry) => entry.key)
  const order = (layout: Record<string, { order: number }> | null): string[] =>
    Object.entries(layout ?? {})
      .sort((x, y) => x[1].order - y[1].order)
      .map(([key]) => key)

  it('dropped on a piece further along, it takes that piece’s place', () => {
    expect(order(movedLayout(tabs, a, '', c))).toEqual([b, c, a])
    expect(order(movedLayout(tabs, a, '', b))).toEqual([b, a, c])
    expect(landsAfter(tabs, a, c)).toBe(true)
  })
  it('dropped on a piece before it, it goes in front of that piece', () => {
    expect(order(movedLayout(tabs, c, '', a))).toEqual([c, a, b])
    expect(landsAfter(tabs, c, a)).toBe(false)
  })
  it('remembers nothing when the piece would stay where it is', () => {
    expect(movedLayout(tabs, a, '', a)).toBeNull()
    expect(movedLayout(tabs, c, '', null)).toBeNull()
    expect(movedLayout(tabs, 'p/unknown', '', a)).toBeNull()
    expect(movedLayout(tabs, a, '', 'p/unknown')).toBeNull()
  })

  // Sections at two spots.
  const sections: PlacedPiece[] = [
    ['Alerts', 'top'],
    ['Deploys', 'top'],
    ['Budget', 'bottom']
  ].map(([title, spot], index) => {
    const owner = plugin('p', [piece('thread', 'section', title, { spot, order: index })])
    return { key: `p/${owner.pieces[0].id}`, plugin: owner, piece: owner.pieces[0] }
  })
  const [alerts, deploys, budget] = sections.map((entry) => entry.key)

  it('moves a section to the end of another spot', () => {
    expect(movedLayout(sections, alerts, 'bottom', null)).toEqual({ [budget]: { spot: 'bottom', order: 0 }, [alerts]: { spot: 'bottom', order: 1 } })
  })
  it('moves a section in front of one at another spot', () => {
    expect(movedLayout(sections, budget, 'top', deploys)).toEqual({ [alerts]: { spot: 'top', order: 0 }, [budget]: { spot: 'top', order: 1 }, [deploys]: { spot: 'top', order: 2 } })
    expect(landsAfter(sections, budget, deploys)).toBe(false)
  })
  it('moves a section to a spot that is empty', () => {
    expect(movedLayout(sections, alerts, 'after-feature', null)).toEqual({ [alerts]: { spot: 'after-feature', order: 0 } })
  })
})

describe('a plugin page’s address', () => {
  const projects = [project('shop', undefined, { ticket: 'SHOP-400', ticketTitle: 'New checkout' }), project('checkout', 'shop')]
  const thread = {
    projectId: 'checkout',
    title: 'Stale cache & more',
    ticket: 'SHOP-482',
    ticketTitle: 'Cache is stale',
    createdAt: Date.UTC(2026, 0, 15, 9, 30),
    repos: [
      { name: 'api', branch: 'aide/SHOP-482-fix' },
      { name: 'web', branch: 'aide/SHOP-482-fix' }
    ]
  } as unknown as Thread

  it('fills in what it knows about a thread, safely for an address', () => {
    const url = pluginUrl('https://x.example.com/?t={ticket}&e={epic}&b={branch}&r={repo}&all={repos}&p={project}&n={thread}&s={since}&ms={sinceMs}', { thread }, projects)
    expect(url).toBe(
      'https://x.example.com/?t=SHOP-482&e=SHOP-400&b=aide%2FSHOP-482-fix&r=api&all=api%2Cweb&p=shop%2Fcheckout&n=Stale%20cache%20%26%20more&s=2026-01-15T09%3A30%3A00.000Z&ms=1768469400000'
    )
  })
  it('uses the nearest ticket above for a project, and leaves what it does not know alone', () => {
    const url = pluginUrl('https://x.example.com/{ticket}/{epic}/{branch}/{unknown}', { project: projects[1] }, projects)
    expect(url).toBe('https://x.example.com/SHOP-400/SHOP-400//{unknown}')
  })
  it('points a page of the plugin’s own at the plugin’s folder', () => {
    const owner = plugin('obs', [])
    expect(pieceAddress(owner, piece('thread', 'page', 'Logs', { page: 'pages/logs.html' }), { thread }, projects)).toBe('aide-plugin://obs/pages/logs.html')
    expect(pieceAddress(owner, piece('thread', 'page', 'Dash', { url: 'https://d.example.com/{ticket}' }), { thread }, projects)).toBe('https://d.example.com/SHOP-482')
  })
})

describe('a page whose address is given per project', () => {
  const owner = plugin('dash', [])
  const asks = piece('project', 'page', 'Board', { ask: 'The address of a board' })
  const key = 'dash/project-page-board'
  const tree = [
    project('shop', undefined, { config: { pageAddresses: { [key]: 'https://d.example.com/shop?e={epic}' } } }),
    project('checkout', 'shop', { ticket: 'SHOP-400' }),
    project('payments', 'shop', { config: { pageAddresses: { [key]: 'https://d.example.com/payments' } } }),
    project('stock')
  ]

  it('shows nothing until an address is given, so the tab asks for one', () => {
    expect(pieceAddress(owner, asks, { project: tree[3] }, tree)).toBe('')
  })
  it('uses the project’s own address, or the nearest one above, filled in', () => {
    expect(pieceAddress(owner, asks, { project: tree[2] }, tree)).toBe('https://d.example.com/payments')
    expect(pieceAddress(owner, asks, { project: tree[1] }, tree)).toBe('https://d.example.com/shop?e=SHOP-400')
    expect(givenAddress(tree, 'checkout', key).from?.id).toBe('shop')
  })
  it('falls back to the plugin’s own url where no address is given', () => {
    expect(pieceAddress(owner, { ...asks, url: 'https://d.example.com/start' }, { project: tree[3] }, tree)).toBe('https://d.example.com/start')
  })
})

describe('attached files', () => {
  it('sends only the image types Claude sees as pictures', () => {
    expect(isImage({ mime: 'image/png' })).toBe(true)
    expect(isImage({ mime: 'image/svg+xml' })).toBe(false)
    expect(isImage({ mime: 'application/pdf' })).toBe(false)
  })
  it('keeps a file name close to the given one, but safe on Windows and macOS', () => {
    expect(safeFileName('report.csv')).toBe('report.csv')
    expect(safeFileName('C:\\Users\\someone\\notes.md')).toBe('notes.md')
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('a:b?.txt')).toBe('a_b_.txt')
    expect(safeFileName('CON.txt')).toBe('_CON.txt')
    expect(safeFileName('name. ')).toBe('name')
    expect(safeFileName('..')).toBe('file')
    expect(safeFileName('', 'image')).toBe('image')
    const long = safeFileName(`${'x'.repeat(200)}.json`)
    expect(long).toHaveLength(120)
    expect(long.endsWith('.json')).toBe(true)
  })
  it('tells the agent where images and other files are', () => {
    expect(attachedNote([], [])).toBe('')
    expect(attachedNote(['/a/1.png'], [])).toBe('[Attached image: /a/1.png]')
    expect(attachedNote(['/a/1.png', '/a/2.png'], ['/a/x/spec.pdf'])).toBe(
      '[Attached images, in this order: /a/1.png, /a/2.png]\n[Attached file, read it from disk: /a/x/spec.pdf]'
    )
  })
  it('gives sizes in plain units', () => {
    expect(sizeLabel(812)).toBe('812 B')
    expect(sizeLabel(14 * 1024)).toBe('14 KB')
    expect(sizeLabel(3.2 * 1024 * 1024)).toBe('3.2 MB')
    expect(sizeLabel(40 * 1024 * 1024)).toBe('40 MB')
  })
})

describe('text a plugin puts in the message box', () => {
  it('goes after what you were writing', () => {
    expect(draftWith('', ' Fix the failing test. ')).toBe('Fix the failing test.')
    expect(draftWith('Wait for me\n', 'Fix the failing test.')).toBe('Wait for me\n\nFix the failing test.')
  })
  it('is there once, however often it is asked for', () => {
    const once = draftWith('Wait for me', 'Fix the failing test.')
    expect(draftWith(once, 'Fix the failing test.')).toBe(once)
    expect(draftWith('Fix the failing test.', 'Fix the failing test.')).toBe('Fix the failing test.')
  })
  it('changes nothing when it is empty', () => {
    expect(draftWith('Wait for me ', '  ')).toBe('Wait for me ')
  })
})
