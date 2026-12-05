// 统一剪贴板复制。
//
// 为什么要自己兜底：后台站点同时开在 HTTP(80) 与 HTTPS(443)，而 navigator.clipboard
// 只在安全上下文可用。走 HTTP 入口时 Clipboard API 直接不可用，不兜底就等于所有复制
// 按钮全是坏的。这里先试标准 API，失败再退回 execCommand('copy')。

import { toast } from 'sonner'

/**
 * 复制文本并给出统一提示。
 * @param text      要复制的内容，空白会被拒绝
 * @param okMessage 成功提示，默认「已复制到剪贴板」
 * @returns 是否真的复制成功，调用方可用于做图标态反馈
 */
export async function copyText(text: string, okMessage = '已复制到剪贴板'): Promise<boolean> {
  const value = (text ?? '').trim()
  if (!value) {
    toast.error('没有可复制的内容')
    return false
  }
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(okMessage)
      return true
    } catch {
      // 权限被拒 / 非聚焦文档：继续尝试兜底路径
    }
  }
  if (legacyCopy(value)) {
    toast.success(okMessage)
    return true
  }
  toast.error('浏览器拒绝访问剪贴板，请手动选中文本复制')
  return false
}

/** 非安全上下文兜底：临时 textarea + execCommand。 */
function legacyCopy(value: string): boolean {
  try {
    const el = document.createElement('textarea')
    el.value = value
    el.setAttribute('readonly', '')
    // 必须可选中才能复制，但不要让它影响布局或滚动
    el.style.position = 'fixed'
    el.style.top = '0'
    el.style.left = '-9999px'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    el.setSelectionRange(0, value.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(el)
    return ok
  } catch {
    return false
  }
}
