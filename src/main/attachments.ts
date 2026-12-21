import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Attachment } from '../shared/types'
import { IMAGE_TYPES, MAX_FILE_BYTES, isImage, safeFileName, tooLarge } from '../shared/types'

/**
 * Files attached to messages. They live in AIDE's own data folder, one folder
 * per thread, so they stay with the thread for as long as it exists and go
 * when it is deleted. Files for a thread that is still being written wait in
 * the folder "new".
 *
 * An image is kept as `<id>.<ext>` and sent to the agent as a picture. Any
 * other file is kept under its own name in a folder `<id>`, so the agent,
 * which is told where it is, reads a file called what you called it.
 */

/** Claude takes images up to 5 MB once encoded, which is this much on disk. */
const MAX_IMAGE_BYTES = Math.floor((5 * 1024 * 1024 * 3) / 4)

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The thread's folder of attachments. `owner` is a thread's id, or "new". */
function folder(owner: string): string {
  if (owner !== 'new' && !ID.test(owner)) throw new Error('Unknown thread.')
  return path.join(app.getPath('userData'), 'attachments', owner)
}

/** What the bytes really are, whatever the file was called, when they are an image Claude sees. */
function sniff(data: Buffer): string | undefined {
  if (data.length > 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length > 6 && ['GIF87a', 'GIF89a'].includes(data.subarray(0, 6).toString('latin1'))) return 'image/gif'
  if (data.length > 12 && data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return undefined
}

/** The one file in an attached file's folder. */
function inside(dir: string): string | undefined {
  try {
    const name = fs.readdirSync(dir).find((entry) => fs.statSync(path.join(dir, entry)).isFile())
    return name ? path.join(dir, name) : undefined
  } catch {
    return undefined
  }
}

/** Where an attachment is on disk: the image itself, or the folder holding the file. */
function placeOf(owner: string, attachment: Pick<Attachment, 'id' | 'mime'>): string {
  if (!ID.test(attachment.id)) throw new Error('Unknown attachment.')
  const ext = IMAGE_TYPES[attachment.mime]
  return path.join(folder(owner), ext ? `${attachment.id}.${ext}` : attachment.id)
}

/** Where an attached file is on disk. */
export function fileOf(owner: string, attachment: Pick<Attachment, 'id' | 'mime'>): string {
  const place = placeOf(owner, attachment)
  if (isImage(attachment)) return place
  const file = inside(place)
  if (!file) throw new Error('That file is no longer there.')
  return file
}

/** Keeps a file for a message that is being written. `data` is the file, base64-encoded. */
export function save(owner: string, file: { name: string; data: string; type?: string }): Attachment {
  const data = Buffer.from(String(file.data ?? ''), 'base64')
  const image = sniff(data)
  const name = safeFileName(String(file.name ?? ''), image ? 'image' : 'file')
  if (image) {
    if (data.length > MAX_IMAGE_BYTES) throw new Error('That image is too large to send, even after shrinking it.')
    const attachment: Attachment = { id: randomUUID(), name, mime: image, size: data.length }
    fs.mkdirSync(folder(owner), { recursive: true })
    fs.writeFileSync(placeOf(owner, attachment), data)
    return attachment
  }
  if (data.length > MAX_FILE_BYTES) throw new Error(tooLarge(name))
  const given = String(file.type ?? '')
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(given) && !(given in IMAGE_TYPES) ? given : 'application/octet-stream'
  const attachment: Attachment = { id: randomUUID(), name, mime, size: data.length }
  const dir = placeOf(owner, attachment)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), data)
  return attachment
}

/** An attachment known only by its id, as the window asks for it. */
function find(owner: string, id: string): { file: string; mime?: string; place: string } | undefined {
  if (!ID.test(id)) return undefined
  for (const [mime, ext] of Object.entries(IMAGE_TYPES)) {
    const file = path.join(folder(owner), `${id}.${ext}`)
    if (fs.existsSync(file)) return { file, mime, place: file }
  }
  const place = path.join(folder(owner), id)
  const file = inside(place)
  return file ? { file, place } : undefined
}

/** An attached image as a data URL, to show it in the window. */
export function dataUrl(owner: string, id: string): string {
  const found = find(owner, id)
  if (!found?.mime) throw new Error('That image is no longer there.')
  return `data:${found.mime};base64,${fs.readFileSync(found.file).toString('base64')}`
}

/** Where an attachment known by its id is, to show it in Explorer or the Finder. */
export function pathOf(owner: string, id: string): string {
  const found = find(owner, id)
  if (!found) throw new Error('That file is no longer there.')
  return found.file
}

/** Drops a file that was attached and then taken out again. */
export function remove(owner: string, id: string): void {
  const found = find(owner, id)
  if (found) fs.rmSync(found.place, { recursive: true, force: true })
}

/** Of the attachments the window names, those that are really there, described from the files themselves. */
export function existing(owner: string, attachments: unknown): Attachment[] {
  if (!Array.isArray(attachments)) return []
  const out: Attachment[] = []
  for (const given of attachments as Partial<Attachment>[]) {
    const found = typeof given?.id === 'string' ? find(owner, given.id) : undefined
    if (!found || out.some((other) => other.id === given.id)) continue
    const size = fs.statSync(found.file).size
    if (found.mime) out.push({ id: given.id!, name: safeFileName(String(given.name ?? ''), 'image'), mime: found.mime, size })
    else {
      const mime = typeof given.mime === 'string' && !(given.mime in IMAGE_TYPES) ? given.mime : 'application/octet-stream'
      out.push({ id: given.id!, name: path.basename(found.file), mime, size })
    }
  }
  return out
}

/** Gives a thread that was just started the files that were attached while it was being written. */
export function adopt(threadId: string, attachments: unknown): Attachment[] {
  const waiting = existing('new', attachments)
  if (!waiting.length) return []
  fs.mkdirSync(folder(threadId), { recursive: true })
  for (const attachment of waiting) fs.renameSync(placeOf('new', attachment), placeOf(threadId, attachment))
  return waiting
}

/** The thread's folder of attachments, when it has one: the agent may read the files there. */
export function folderIfAny(threadId: string): string | undefined {
  try {
    const dir = folder(threadId)
    return fs.existsSync(dir) ? dir : undefined
  } catch {
    return undefined
  }
}

/** A deleted thread takes its attachments with it. */
export function removeAll(threadId: string): void {
  try {
    fs.rmSync(folder(threadId), { recursive: true, force: true })
  } catch {
    // Nothing to remove.
  }
}
