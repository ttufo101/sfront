// 可复制的文本单元：用于后端返回的 IP、接入地址、SSH 串等。
//
// 交互约定：
// - 整块可点，点击即复制，不弹窗、不跳转；
// - 图标常驻但低透明度（触屏没有 hover，隐藏图标等于不可发现），悬停加深；
// - 复制成功后短暂变成对勾，给一次视觉确认。

import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { copyText } from '@/lib/clipboard'
import { cn } from '@/lib/utils'

interface CopyableTextProps {
  /** 要展示并复制的内容；空值渲染 placeholder */
  value?: string | null
  /** 成功提示前缀，如「公网 IP」→「公网 IP 已复制」；不传用默认文案 */
  label?: string
  /** 空值占位 */
  placeholder?: string
  /** 关闭等宽字体（默认等宽，IP / 地址都用等宽更好读） */
  mono?: boolean
  className?: string
}

export function CopyableText({
  value,
  label,
  placeholder = '-',
  mono = true,
  className,
}: CopyableTextProps) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
  }, [])

  const text = (value ?? '').trim()
  if (!text) {
    return <span className={cn('text-muted-foreground', className)}>{placeholder}</span>
  }

  const onCopy = async () => {
    const ok = await copyText(text, label ? `${label}已复制` : undefined)
    if (!ok) return
    setCopied(true)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <button
      type="button"
      onClick={onCopy}
      title={`点击复制：${text}`}
      aria-label={`复制 ${text}`}
      className={cn(
        'group inline-flex max-w-full items-center gap-1 rounded-sm text-left align-middle',
        'hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        mono && 'font-mono',
        className,
      )}
    >
      <span className="truncate">{text}</span>
      {copied ? (
        <Check className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden />
      ) : (
        <Copy
          className="h-3 w-3 shrink-0 opacity-30 transition-opacity group-hover:opacity-70"
          aria-hidden
        />
      )}
    </button>
  )
}
