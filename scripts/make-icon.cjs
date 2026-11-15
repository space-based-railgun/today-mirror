// 生成 build/icon.ico（青色圆点，多尺寸 PNG 条目）——与运行时托盘图标同风格
const zlib = require('node:zlib')
const fs = require('node:fs')
const path = require('node:path')

const CRC_TABLE = (() => {
  const t = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function circlePng(size, rgb) {
  const cx = size / 2
  const cy = size / 2
  const r = size * 0.42
  const rows = []
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4)
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      const d = Math.sqrt(dx * dx + dy * dy) / r
      let alpha = 0
      if (d < 0.88) alpha = 255
      else if (d < 1) alpha = Math.round(255 * (1 - (d - 0.88) / 0.12))
      const off = 1 + x * 4
      row[off] = rgb[0]
      row[off + 1] = rgb[1]
      row[off + 2] = rgb[2]
      row[off + 3] = alpha
    }
    rows.push(row)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function makeIco(sizes, rgb) {
  const pngs = sizes.map((s) => ({ size: s, png: circlePng(s, rgb) }))
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(pngs.length, 4)
  const dir = Buffer.alloc(16 * pngs.length)
  let offset = 6 + 16 * pngs.length
  const blobs = []
  pngs.forEach((e, i) => {
    const d = dir.subarray(i * 16, i * 16 + 16)
    d[0] = e.size === 256 ? 0 : e.size
    d[1] = e.size === 256 ? 0 : e.size
    d[2] = 0
    d[3] = 0
    d.writeUInt16LE(1, 4) // planes
    d.writeUInt16LE(32, 6) // bpp
    d.writeUInt32LE(e.png.length, 8)
    d.writeUInt32LE(offset, 12)
    offset += e.png.length
    blobs.push(e.png)
  })
  return Buffer.concat([header, dir, ...blobs])
}

const outDir = path.join(__dirname, '..', 'build')
fs.mkdirSync(outDir, { recursive: true })
// 主色：青 #22d3ee；另出一份绿色（运行态）备用
fs.writeFileSync(path.join(outDir, 'icon.ico'), makeIco([16, 32, 48, 256], [34, 211, 238]))
fs.writeFileSync(path.join(outDir, 'icon-green.ico'), makeIco([32], [52, 211, 153]))
console.log('ico written:', path.join(outDir, 'icon.ico'))
