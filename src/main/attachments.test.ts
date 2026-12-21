import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_FILE_BYTES } from '../shared/types'

let data = ''
vi.mock('electron', () => ({ app: { getPath: () => data } }))

const attachments = await import('./attachments')

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pixels')])
const encoded = (content: string | Buffer): string => Buffer.from(content).toString('base64')

beforeEach(() => {
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'aide-attachments-'))
})
afterEach(() => fs.rmSync(data, { recursive: true, force: true }))

describe('files attached to a message', () => {
  it('keeps a file as it is, under its own name', () => {
    const kept = attachments.save('new', { name: 'orders.csv', data: encoded('id,total'), type: 'text/csv' })
    expect(kept).toMatchObject({ name: 'orders.csv', mime: 'text/csv', size: 8 })
    const file = attachments.fileOf('new', kept)
    expect(path.basename(file)).toBe('orders.csv')
    expect(fs.readFileSync(file, 'utf8')).toBe('id,total')
  })

  it('goes by what is in the file, not by what it is called', () => {
    expect(attachments.save('new', { name: 'photo.txt', data: encoded(PNG), type: 'text/plain' }).mime).toBe('image/png')
    const fake = attachments.save('new', { name: 'photo.png', data: encoded('not a picture'), type: 'image/png' })
    expect(fake.mime).toBe('application/octet-stream')
    expect(fs.readFileSync(attachments.fileOf('new', fake), 'utf8')).toBe('not a picture')
  })

  it('takes an empty file, and keeps every file inside its own folder', () => {
    const kept = attachments.save('new', { name: '../../escape.txt', data: '' })
    expect(kept.size).toBe(0)
    expect(path.relative(path.join(data, 'attachments', 'new', kept.id), attachments.fileOf('new', kept))).toBe('escape.txt')
  })

  it('says so when a file is too large, and keeps nothing', () => {
    expect(() => attachments.save('new', { name: 'dump.sql', data: encoded(Buffer.alloc(MAX_FILE_BYTES + 1)) })).toThrow(/dump\.sql is too large.*50 MB/)
    expect(fs.existsSync(path.join(data, 'attachments'))).toBe(false)
  })

  it('moves files and images to the thread they were written for', () => {
    const thread = randomUUID()
    const file = attachments.save('new', { name: 'spec.pdf', data: encoded('%PDF'), type: 'application/pdf' })
    const image = attachments.save('new', { name: 'shot.png', data: encoded(PNG) })
    expect(attachments.adopt(thread, [file, image])).toEqual([file, image])
    expect(fs.readFileSync(attachments.fileOf(thread, file), 'utf8')).toBe('%PDF')
    expect(fs.existsSync(attachments.fileOf(thread, image))).toBe(true)
    expect(attachments.existing('new', [file, image])).toEqual([])
  })

  it('takes a removed file away with its folder, and leaves the others', () => {
    const one = attachments.save('new', { name: 'a.log', data: encoded('a') })
    const two = attachments.save('new', { name: 'a.log', data: encoded('b') })
    attachments.remove('new', one.id)
    expect(attachments.existing('new', [one, two])).toEqual([two])
    expect(fs.readdirSync(path.join(data, 'attachments', 'new'))).toEqual([two.id])
  })
})
