import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Attachment } from '../../../shared/types'
import { MAX_FILE_BYTES, isImage, sizeLabel, tooLarge } from '../../../shared/types'
import { api, useStore } from '../store'
import { Icon } from './icons'

/** The image types Claude reads as they are. Anything else is redrawn as a PNG. */
const AS_IS = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
/**
 * Longest side, in pixels. A conversation that holds many images only takes
 * them up to this size, so a larger one is shrunk before it is kept.
 */
const MAX_EDGE = 2000
/** Size on disk that still fits what Claude takes per image once it is encoded. */
const MAX_BYTES = 3.5 * 1024 * 1024

const NO_IMAGES: Attachment[] = []

/** Files the browser can draw, so they can be shrunk or redrawn as a PNG. SVG is a text file the agent reads better as it is. */
const drawable = (file: File): boolean => file.type.startsWith('image/') && file.type !== 'image/svg+xml'

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'))
    reader.readAsDataURL(blob)
  })
}

const encode = (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob(resolve, type, quality))

/**
 * Makes a picked, pasted or dropped file into something Claude takes. An
 * image gets the right type and is not too large; any other file goes as it is.
 */
async function prepare(file: File): Promise<{ name: string; data: string; type?: string }> {
  const raw = async (): Promise<{ name: string; data: string; type?: string }> => {
    // Said before reading it: a file of gigabytes would fill the window's memory first.
    if (file.size > MAX_FILE_BYTES) throw new Error(tooLarge(file.name || 'That file'))
    try {
      return { name: file.name, data: await base64(file), type: file.type || undefined }
    } catch {
      throw new Error(`${file.name || 'That file'} could not be read. A folder cannot be attached, only files.`)
    }
  }
  if (!drawable(file)) return raw()
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    // An image the browser cannot draw, like HEIC: the agent gets the file.
    return raw()
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height)
    if (AS_IS.includes(file.type) && file.size <= MAX_BYTES && longest <= MAX_EDGE) {
      return { name: file.name, data: await base64(file) }
    }
    const scale = Math.min(1, MAX_EDGE / longest)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not shrink the image.')
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const name = file.name.replace(/\.[^.]+$/, '') || 'image'
    const png = await encode(canvas, 'image/png')
    if (png && png.size <= MAX_BYTES) return { name: `${name}.png`, data: await base64(png) }
    // A photo: JPEG has no transparency, so give it a white page to sit on.
    context.globalCompositeOperation = 'destination-over'
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    for (const quality of [0.9, 0.75, 0.6]) {
      const jpeg = await encode(canvas, 'image/jpeg', quality)
      if (jpeg && jpeg.size <= MAX_BYTES) return { name: `${name}.jpg`, data: await base64(jpeg) }
    }
    throw new Error(`${file.name || 'That image'} is too large to send.`)
  } finally {
    bitmap.close()
  }
}

/**
 * The files in what was pasted. A paste that also carries text, like cells
 * copied from a spreadsheet, is text: the picture of it is left out.
 */
export function filesIn(data: DataTransfer | null): File[] {
  if (!data || data.getData('text/plain').trim()) return []
  return [...data.files]
}

const plain = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')

/**
 * Attaches files to the message being written in a thread, or on the
 * new-thread page ("new"). They are kept like the text is: until you send or
 * remove them, also across restarts.
 */
export function addFiles(owner: string, files: File[]): void {
  const count = (by: number): void => useStore.setState((s) => ({ attaching: { ...s.attaching, [owner]: Math.max(0, (s.attaching[owner] ?? 0) + by) } }))
  for (const file of files) {
    count(1)
    void prepare(file)
      .then((ready) => api.attach(owner, ready))
      .then(
        (image) => {
          const { draftImages, setDraftImages } = useStore.getState()
          setDraftImages(owner, [...(draftImages[owner] ?? []), image])
        },
        (err: unknown) => useStore.getState().setError(plain(err))
      )
      .finally(() => count(-1))
  }
}

/** The files attached to the message being written. */
export function useImages(owner: string): {
  images: Attachment[]
  /** How many are still being read; the message waits for them. */
  adding: number
  remove(id: string): void
  /** Empties the list once the message has taken them. The files stay. */
  clear(): void
} {
  const images = useStore((s) => s.draftImages[owner]) ?? NO_IMAGES
  const adding = useStore((s) => s.attaching[owner]) ?? 0
  return {
    images,
    adding,
    remove(id) {
      const { draftImages, setDraftImages } = useStore.getState()
      setDraftImages(owner, (draftImages[owner] ?? []).filter((image) => image.id !== id))
      void api.detach(owner, id).catch(() => undefined)
    },
    clear() {
      useStore.getState().setDraftImages(owner, [])
    }
  }
}

/** Makes an area take dropped files. `over` is true while files are held above it. */
export function useDrop(owner: string): {
  over: boolean
  handlers: Pick<React.HTMLAttributes<HTMLElement>, 'onDragEnter' | 'onDragOver' | 'onDragLeave' | 'onDrop'>
} {
  const [over, setOver] = useState(false)
  // Entering a child fires before leaving its parent; count both so the highlight does not flicker.
  const depth = useRef(0)
  const files = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files')
  return {
    over,
    handlers: {
      onDragEnter(e) {
        if (!files(e)) return
        depth.current++
        setOver(true)
      },
      onDragOver(e) {
        if (!files(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      },
      onDragLeave(e) {
        if (!files(e)) return
        depth.current = Math.max(0, depth.current - 1)
        if (!depth.current) setOver(false)
      },
      onDrop(e) {
        if (!files(e)) return
        e.preventDefault()
        depth.current = 0
        setOver(false)
        const dropped = [...e.dataTransfer.files]
        if (dropped.length) addFiles(owner, dropped)
      }
    }
  }
}

/** Each image is read from disk once and then kept for as long as the window is open. */
const urls = new Map<string, Promise<string>>()
function urlOf(owner: string, id: string): Promise<string> {
  let url = urls.get(id)
  if (!url) {
    url = api.attachment(owner, id)
    urls.set(id, url)
    url.catch(() => urls.delete(id))
  }
  return url
}

/** A new thread takes over the files written for it: the same pictures, kept in another place. */
export function forget(images: Attachment[]): void {
  for (const image of images) urls.delete(image.id)
}

/** An attached file that is not a picture: its name and size. Click it to see it in Explorer or the Finder. */
function FileChip({ owner, file, onRemove }: { owner: string; file: Attachment; onRemove?: () => void }): React.JSX.Element {
  return (
    <span className="shot file-chip" title={`${file.name}, ${sizeLabel(file.size)}`}>
      <button className="file-chip-body" onClick={() => void api.revealAttachment(owner, file.id).catch((err: unknown) => useStore.getState().setError(plain(err)))}>
        <Icon name="file" size={14} />
        <span className="file-chip-name">{file.name}</span>
        <span className="file-chip-size">{sizeLabel(file.size)}</span>
      </button>
      {onRemove && (
        <button className="shot-x" title="Remove this file" onClick={onRemove}>
          <Icon name="close" size={10} />
        </button>
      )}
    </span>
  )
}

function Shot({ owner, image, onRemove }: { owner: string; image: Attachment; onRemove?: () => void }): React.JSX.Element {
  const [url, setUrl] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [large, setLarge] = useState(false)
  useEffect(() => {
    let current = true
    urlOf(owner, image.id).then(
      (value) => current && setUrl(value),
      () => current && setGone(true)
    )
    return () => {
      current = false
    }
  }, [owner, image.id])

  // Escape closes the large view and nothing else.
  useEffect(() => {
    if (!large) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setLarge(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [large])

  return (
    <span className={`shot ${gone ? 'gone' : ''}`} title={gone ? `${image.name} is no longer on disk` : image.name}>
      {url ? (
        <img src={url} alt={image.name} draggable={false} onClick={() => setLarge(true)} />
      ) : (
        <span className="shot-wait">{gone ? '?' : <span className="spinner" />}</span>
      )}
      {onRemove && (
        <button className="shot-x" title="Remove this image" onClick={onRemove}>
          <Icon name="close" size={10} />
        </button>
      )}
      {large &&
        url &&
        createPortal(
          <div className="lightbox" onClick={() => setLarge(false)}>
            <img src={url} alt={image.name} />
          </div>,
          document.body
        )}
    </span>
  )
}

/** A row of attached files. Click an image to see it large. */
export function Shots({
  owner,
  images,
  adding = 0,
  onRemove
}: {
  owner: string
  images: Attachment[] | undefined
  adding?: number
  onRemove?: (id: string) => void
}): React.JSX.Element | null {
  if (!images?.length && !adding) return null
  return (
    <span className="shots">
      {images?.map((image) =>
        isImage(image) ? (
          <Shot key={image.id} owner={owner} image={image} onRemove={onRemove && (() => onRemove(image.id))} />
        ) : (
          <FileChip key={image.id} owner={owner} file={image} onRemove={onRemove && (() => onRemove(image.id))} />
        )
      )}
      {Array.from({ length: adding }, (_, i) => (
        <span className="shot" key={`adding-${i}`}>
          <span className="shot-wait">
            <span className="spinner" />
          </span>
        </span>
      ))}
    </span>
  )
}

/** The button that picks files from disk. Pasting and dropping work without it. */
export function AttachButton({ onPick }: { onPick: (files: File[]) => void }): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button className="icon-btn attach" title="Attach files or images. You can also paste them or drop them here" onClick={() => input.current?.click()}>
        <Icon name="attach" />
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onPick([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
    </>
  )
}
