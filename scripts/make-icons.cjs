// Builds the app's icon files from the two drawings in build/:
//   icon.svg        the icon
//   icon-small.svg  the same mark drawn bolder, for the sizes a taskbar and a title bar use
// Run with `npm run icons` after changing either. It needs nothing but Electron, which draws them.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

const build = path.join(__dirname, '..', 'build')
const read = (name) => fs.readFileSync(path.join(build, name), 'utf8')

/** macOS draws no plate of its own: its icons sit inside the canvas with air around them. */
const inset = (svg) => svg.replace(/(<svg[^>]*>)([\s\S]*)(<\/svg>)/, '$1<g transform="translate(512 512) scale(0.86) translate(-512 -512)">$2</g>$3')

/** Windows icon: the 256 entry as PNG, the smaller ones as plain bitmaps, which every Windows tool reads. */
function ico(entries) {
  const images = entries.map(({ size, png, rgba }) => {
    if (size >= 256) return { size, data: png }
    const header = Buffer.alloc(40)
    header.writeUInt32LE(40, 0)
    header.writeInt32LE(size, 4)
    header.writeInt32LE(size * 2, 8) // colour rows plus the mask rows
    header.writeUInt16LE(1, 12)
    header.writeUInt16LE(32, 14)
    const pixels = Buffer.alloc(size * size * 4)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const from = (y * size + x) * 4
        const to = ((size - 1 - y) * size + x) * 4 // bottom row first
        pixels[to] = rgba[from + 2]
        pixels[to + 1] = rgba[from + 1]
        pixels[to + 2] = rgba[from]
        pixels[to + 3] = rgba[from + 3]
      }
    }
    const mask = Buffer.alloc(Math.ceil(size / 32) * 4 * size)
    return { size, data: Buffer.concat([header, pixels, mask]) }
  })
  const head = Buffer.alloc(6 + 16 * images.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let offset = head.length
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i
    head[at] = size >= 256 ? 0 : size
    head[at + 1] = size >= 256 ? 0 : size
    head.writeUInt16LE(1, at + 4)
    head.writeUInt16LE(32, at + 6)
    head.writeUInt32LE(data.length, at + 8)
    head.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([head, ...images.map((image) => image.data)])
}

/** macOS icon: PNGs, each under the name of the size it is for. */
function icns(entries) {
  const parts = entries.map(({ type, png }) => {
    const head = Buffer.alloc(8)
    head.write(type, 0, 'ascii')
    head.writeUInt32BE(png.length + 8, 4)
    return Buffer.concat([head, png])
  })
  const head = Buffer.alloc(8)
  head.write('icns', 0, 'ascii')
  head.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0), 4)
  return Buffer.concat([head, ...parts])
}

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'aide-icons-')))
app.disableHardwareAcceleration()
void app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,<body></body>')
  const draw = async (svg, size) => {
    const out = await win.webContents.executeJavaScript(`(async () => {
      const image = new Image()
      image.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}'
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = ${size}
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0, ${size}, ${size})
      const data = ctx.getImageData(0, 0, ${size}, ${size}).data
      let rgba = ''
      for (let i = 0; i < data.length; i += 8192) rgba += String.fromCharCode(...data.subarray(i, i + 8192))
      return { png: canvas.toDataURL('image/png').split(',')[1], rgba: btoa(rgba) }
    })()`)
    return { size, png: Buffer.from(out.png, 'base64'), rgba: Buffer.from(out.rgba, 'base64') }
  }

  const big = read('icon.svg')
  const small = read('icon-small.svg')
  const pick = (size) => (size <= 32 ? small : big)
  const write = (name, data) => {
    fs.writeFileSync(path.join(build, name), data)
    console.log(name, data.length)
  }

  const windows = []
  for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256]) windows.push(await draw(pick(size), size))
  write('icon.ico', ico(windows))

  // Linux, and the window while developing.
  write('icon.png', (await draw(big, 512)).png)

  const mac = []
  for (const [type, size] of [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]) {
    mac.push({ type, png: (await draw(inset(pick(size)), size)).png })
  }
  write('icon.icns', icns(mac))
  write('icon-mac.png', (await draw(inset(big), 512)).png)
  app.quit()
})
