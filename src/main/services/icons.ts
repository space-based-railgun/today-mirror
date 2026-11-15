// 托盘/窗口图标：运行时生成 PNG（无外部资源文件）
import zlib from 'node:zlib'

const CRC_TABLE: number[] = (() => {
  const t: number[] = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

/** 生成 size×size 实心圆点 PNG（RGBA，柔边） */
export function iconPng(size: number, rgb: [number, number, number]): Buffer {
  const cx = size / 2
  const cy = size / 2
  const r = size * 0.42
  const rows: Buffer[] = []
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
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const idat = zlib.deflateSync(Buffer.concat(rows))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0))
  ])
}

export const TRAY_COLORS = {
  on: [52, 211, 153] as [number, number, number], // 绿 = 正常
  paused: [251, 191, 36] as [number, number, number], // 黄 = 暂停
  off: [248, 113, 113] as [number, number, number] // 红 = 总关闭
}
