const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const t = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
  return Buffer.concat([len, t, data, crcBuf])
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowStride = width * 4
  const raw = Buffer.alloc((rowStride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (rowStride + 1)] = 0 // filter none
    rgba.copy(raw, y * (rowStride + 1) + 1, y * rowStride, (y + 1) * rowStride)
  }
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function renderAiDeskIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4)
  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  const r = size * 0.44
  const corner = size * 0.22

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.abs(x - cx)
      const dy = Math.abs(y - cy)

      // Rounded squircle SDF
      const qx = Math.max(dx - (r - corner), 0)
      const qy = Math.max(dy - (r - corner), 0)
      const dist = Math.hypot(qx, qy) - corner

      const idx = (y * size + x) * 4
      if (dist > 1.0) {
        buf[idx] = 0
        buf[idx + 1] = 0
        buf[idx + 2] = 0
        buf[idx + 3] = 0
        continue
      }

      const alphaEdge = Math.max(0, Math.min(1, 0.5 - dist))

      // Warm indigo -> violet -> sky subtle Apple-style gradient
      const t = (x + y) / (2 * size)
      let cr = Math.round(79 + (124 - 79) * t)
      let cg = Math.round(70 + (58 - 70) * t)
      let cb = Math.round(229 + (237 - 229) * t)

      // Top soft highlight
      const hl = Math.max(0, 1 - y / (size * 0.55)) * 0.14
      cr = Math.min(255, Math.round(cr + (255 - cr) * hl))
      cg = Math.min(255, Math.round(cg + (255 - cg) * hl))
      cb = Math.min(255, Math.round(cb + (255 - cb) * hl))

      // Crisp 4-point Gemini/AI Desk spark in center (superellipse |u|^0.55 + |v|^0.55 <= s)
      const nx = (x - cx) / (size * 0.27)
      const ny = (y - cy) / (size * 0.27)
      const star = Math.pow(Math.abs(nx), 0.58) + Math.pow(Math.abs(ny), 0.58)
      const starBlend = Math.max(0, Math.min(1, (1.0 - star) * (size * 0.14)))

      // Secondary mini spark top-right
      const mx = (x - (cx + size * 0.19)) / (size * 0.085)
      const my = (y - (cy - size * 0.19)) / (size * 0.085)
      const mini = Math.pow(Math.abs(mx), 0.62) + Math.pow(Math.abs(my), 0.62)
      const miniBlend = Math.max(0, Math.min(1, (1.0 - mini) * (size * 0.12)))

      const whiteBlend = Math.max(starBlend, miniBlend)
      cr = Math.round(cr + (255 - cr) * whiteBlend)
      cg = Math.round(cg + (255 - cg) * whiteBlend)
      cb = Math.round(cb + (255 - cb) * whiteBlend)

      buf[idx] = cr
      buf[idx + 1] = cg
      buf[idx + 2] = cb
      buf[idx + 3] = Math.round(alphaEdge * 255)
    }
  }
  return buf
}

function buildIco(sizes) {
  const pngs = sizes.map((s) => ({
    size: s,
    data: encodePng(s, s, renderAiDeskIconRgba(s)),
  }))

  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // icon type
  header.writeUInt16LE(pngs.length, 4)

  const dirEntries = []
  let offset = 6 + pngs.length * 16
  for (const item of pngs) {
    const entry = Buffer.alloc(16)
    entry[0] = item.size >= 256 ? 0 : item.size
    entry[1] = item.size >= 256 ? 0 : item.size
    entry[2] = 0
    entry[3] = 0
    entry.writeUInt16LE(1, 4) // color planes
    entry.writeUInt16LE(32, 6) // bpp
    entry.writeUInt32LE(item.data.length, 8)
    entry.writeUInt32LE(offset, 12)
    dirEntries.push(entry)
    offset += item.data.length
  }

  return Buffer.concat([header, ...dirEntries, ...pngs.map((p) => p.data)])
}

const outDir = path.resolve(__dirname, '..', 'build')
fs.mkdirSync(outDir, { recursive: true })
const icoBuf = buildIco([256, 128, 64, 48, 32, 16])
const icoPath = path.join(outDir, 'icon.ico')
fs.writeFileSync(icoPath, icoBuf)
const png512 = encodePng(512, 512, renderAiDeskIconRgba(512))
fs.writeFileSync(path.join(outDir, 'icon.png'), png512)
console.log(`Generated ${icoPath} (${icoBuf.length} bytes) & 512x512 icon.png (${png512.length} bytes)`)
