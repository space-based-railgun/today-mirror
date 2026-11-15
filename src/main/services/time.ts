// 时间工具：本地日界与 HH:mm 比较
export function dayBounds(day: string): [number, number] {
  const [y, m, d] = day.split('-').map(Number)
  const from = new Date(y, m - 1, d, 0, 0, 0, 0).getTime()
  const to = from + 24 * 3600_000
  return [from, to]
}

export function hmNow(now = new Date()): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

export function hmCompare(a: string, b: string): number {
  const [ah, am] = a.split(':').map(Number)
  const [bh, bm] = b.split(':').map(Number)
  return ah * 60 + am - (bh * 60 + bm)
}
