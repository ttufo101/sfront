// 数值/时间格式化工具。注意：proto 的 int64/uint64 在线上为十进制字符串，
// 这里统一接收 string | number 并安全转换，避免 JS 精度丢失。

export function toNumberSafe(v: string | number | undefined | null): number {
  if (v == null) return 0
  if (typeof v === 'number') return v
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/**
 * epoch 秒 → 「YYYY-MM-DD HH:mm」，可选带秒。
 * 后台各处时间展示统一走这里，不要各页面自己拼 padStart。
 */
export function formatTimestamp(sec: string | number | undefined | null, withSeconds = false): string {
  const n = toNumberSafe(sec)
  if (!n) return '-'
  const d = new Date(n * 1000)
  const p = (x: number) => String(x).padStart(2, '0')
  const base = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  return withSeconds ? `${base}:${p(d.getSeconds())}` : base
}

/**
 * epoch 秒 → 浏览器本地化时间（如「2026/12/4 15:30:00」）。
 * 与 formatTimestamp 的区别是保留运行环境的本地格式；0 与空值一律 '-'，避免渲染成 1970。
 */
export function formatTimestampLocale(sec: string | number | undefined | null): string {
  if (sec === undefined || sec === null || sec === '') return '-'
  const n = Number(sec)
  if (!Number.isFinite(n) || n === 0) return '-'
  return new Date(n * 1000).toLocaleString('zh-CN', { hour12: false })
}

export function formatBytes(bytes: string | number | undefined | null): string {
  const n = toNumberSafe(bytes)
  if (!n) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

export function formatPrice(amount: string | number | undefined | null, currency = 'CNY'): string {
  const n = toNumberSafe(amount)
  const sym = currency === 'CNY' ? '¥' : `${currency} `
  return `${sym}${(n / 100).toFixed(2)}`
}
