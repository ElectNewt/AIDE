import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Attachment } from '../shared/types'

/**
 * Images attached to messages. The files live in AIDE's own data folder, one
 * folder per thread, so they stay with the thread for as long as it exists and
 * go when it is deleted. Images for a thread that is still being written wait
 * in the folder "new".
 */

/** The image types Claude reads. Anything else is converted before it gets here. */
const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

/** Claude takes images up to 5 MB once encoded, which is this much on disk. */
const MAX_BYTES = Math.floor((5 * 1024 * 1024 * 3) / 4)

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The thread's folder of images. `owner` is a thread's id, or "new". */
function folder(owner: string): string {
  if (owner !== 'new' && !ID.test(owner)) throw new Error('Unknown thread.')
  return path.join(app.getPath('userData'), 'attachments', owner)
}

/** What the bytes really are, whatever the file was called. */
function sniff(data: Buffer): string | undefined {
  if (data.length > 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length > 6 && ['GIF87a', 'GIF89a'].includes(data.subarray(0, 6).toString('latin1'))) return 'image/gif'
  if (data.length > 12 && data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return undefined
}

/** Where an attached image is on disk. */
export function fileOf(owner: string, image: Pick<Attachment, 'id' | 'mime'>): string {
  const ext = TYPES[image.mime]
  if (!ID.test(image.id) || !ext) throw new Error('Unknown image.')
  return path.join(folder(owner), `${image.id}.${ext}`)
}

/** Keeps an image for a message that is being written. `data` is the file, base64-encoded. */
export function save(owner: string, file: { name: string; data: string }): Attachment {
  const data = Buffer.from(String(file.data ?? ''), 'base64')
  const mime = sniff(data)
  if (!mime) throw new Error('That is not an image AIDE can attach. Use a PNG, JPEG, GIF or WebP.')
  if (data.length > MAX_BYTES) throw new Error('That image is too large to send, even after shrinking it.')
  const image: Attachment = {
    id: randomUUID(),
    name: path.basename(String(file.name || 'image')).slice(0, 120),
    mime,
    size: data.length
  }
  fs.mkdirSync(folder(owner), { recursive: true })
  fs.writeFileSync(fileOf(owner, image), data)
  return image
}

/** The file of an image known only by its id, as the window asks for it. */
function find(owner: string, id: string): { file: string; mime: string } | undefined {
  if (!ID.test(id)) return undefined
  for (const [mime, ext] of Object.entries(TYPES)) {
    const file = path.join(folder(owner), `${id}.${ext}`)
    if (fs.existsSync(file)) return { file, mime }
  }
  return undefined
}

/** An attached image as a data URL, to show it in the window. */
export function dataUrl(owner: string, id: string): string {
  const found = find(owner, id)
  if (!found) throw new Error('That image is no longer there.')
  return `data:${found.mime};base64,${fs.readFileSync(found.file).toString('base64')}`
}

/** Drops an image that was attached and then taken out again. */
export function remove(owner: string, id: string): void {
  const found = find(owner, id)
  if (found) fs.rmSync(found.file, { force: true })
}

/** Of the images the window names, those that are really there, described from the files themselves. */
export function existing(owner: string, images: unknown): Attachment[] {
  if (!Array.isArray(images)) return []
  const out: Attachment[] = []
  for (const image of images as Partial<Attachment>[]) {
    const found = typeof image?.id === 'string' ? find(owner, image.id) : undefined
    if (!found || out.some((other) => other.id === image.id)) continue
    out.push({ id: image.id!, name: String(image.name ?? 'image').slice(0, 120), mime: found.mime, size: fs.statSync(found.file).size })
  }
  return out
}

/** Gives a thread that was just started the images that were attached while it was being written. */
export function adopt(threadId: string, images: unknown): Attachment[] {
  const waiting = existing('new', images)
  if (!waiting.length) return []
  fs.mkdirSync(folder(threadId), { recursive: true })
  for (const image of waiting) fs.renameSync(fileOf('new', image), fileOf(threadId, image))
  return waiting
}

/** The thread's folder of images, when it has one: the agent may read the files there. */
export function folderIfAny(threadId: string): string | undefined {
  try {
    const dir = folder(threadId)
    return fs.existsSync(dir) ? dir : undefined
  } catch {
    return undefined
  }
}

/** A deleted thread takes its images with it. */
export function removeAll(threadId: string): void {
  try {
    fs.rmSync(folder(threadId), { recursive: true, force: true })
  } catch {
    // Nothing to remove.
  }
}
