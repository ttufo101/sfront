/// <reference lib="es2021.intl" />
// 使用浏览器内置中文地区名称，覆盖全部标准国家/地区代码，不维护不完整的手写表。
const regionNames = new Intl.DisplayNames(['zh-CN'], { type: 'region' })
const REGION_NAMES: Record<string, string> = { HK: '中国香港', TW: '中国台湾', MO: '中国澳门' }

export function countryLabel(country?: string): string {
  if (!country) return '—'
  const code = country.toUpperCase()
  if (!/^[A-Z]{2}$/.test(code)) return country
  const name = REGION_NAMES[code] ?? regionNames.of(code)
  return name && name !== code ? `${code} · ${name}` : code
}
