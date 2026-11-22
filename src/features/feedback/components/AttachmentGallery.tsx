import { useEffect, useRef, useState } from 'react'
import { Download, ImageOff, Loader2, RefreshCw, ZoomIn } from 'lucide-react'
import { formatBytes } from '@/lib/format'
import type { FeedbackAttachment } from '@/lib/xrpc/admin-contract'

/**
 * 反馈附件展示：GetFeedbackDetail 为每个附件签发短期 OSS URL（attachment.url）。
 * 列表接口不签发 URL，因此本组件只在详情页使用，且只用 url 直接渲染原图，
 * 不再拼任何 /api/v1/feedback-files/{file_id} 之类的旧下载地址。
 *
 * url 为空或加载失败时保留文件名 / 尺寸 / 类型占位；短期 URL 过期（常见为 403）
 * 时重新请求一次 GetFeedbackDetail 换新 URL，最多自动刷新一次，避免死循环。
 * 浏览器 <img onError> 拿不到 HTTP 状态码，统一按「加载失败」处理即可。
 *
 * 附件状态以父页面为唯一数据源：刷新后父组件用新 ticket（以及灯的 zoom）下发新 url，
 * 本组件不自行保存 URL 副本，缩略图与灯箱天然一致。
 */

/** 重新拉取详情并返回同一 file_id 的新附件；失败或无新 URL 时返回 null。 */
type RefreshAttachment = (fileId: string) => Promise<FeedbackAttachment | null>

type ImgState = 'loading' | 'loaded' | 'failed'

function Placeholder({
  att,
  reason,
  onRefresh,
}: {
  att: FeedbackAttachment
  reason: string
  onRefresh?: () => void
}) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-muted/80 px-2 text-center text-xs text-muted-foreground">
      <ImageOff className="h-5 w-5" />
      <span className="max-w-full truncate" title={att.file_name}>{att.file_name || '附件'}</span>
      <span className="text-[11px]">{att.mime_type || '未知类型'} · {formatBytes(att.size_bytes)}</span>
      <span className="text-[11px]">{reason}</span>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          className="mt-1 inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-[11px] hover:bg-muted"
        >
          <RefreshCw className="h-3 w-3" /> 重新获取
        </button>
      )}
    </div>
  )
}

function Thumbnail({
  att,
  onZoom,
  onRefresh,
}: {
  att: FeedbackAttachment
  onZoom: (a: FeedbackAttachment) => void
  onRefresh?: RefreshAttachment
}) {
  const [state, setState] = useState<ImgState>(att.url ? 'loading' : 'failed')
  // 自动刷新次数只在「换附件」时重置；父页面下发新 url 不重置，杜绝 403 死循环。
  const autoRefreshes = useRef(0)

  useEffect(() => {
    setState(att.url ? 'loading' : 'failed')
    autoRefreshes.current = 0
  }, [att.file_id])

  // 详情刷新带回新 url（含灯箱触发的刷新）：key 变化使 <img> 重新挂载，状态回到 loading。
  useEffect(() => {
    if (att.url) setState('loading')
  }, [att.url])

  const refresh = async (manual = false) => {
    if (!onRefresh) {
      setState('failed')
      return
    }
    if (!manual) {
      if (autoRefreshes.current >= 1) {
        setState('failed')
        return
      }
      autoRefreshes.current += 1
    }
    const next = await onRefresh(att.file_id)
    // 拿到新 url 时由父页面 setDetail 下发，att.url effect 接管；没拿到新 url 才落到占位。
    if (!next?.url || next.url === att.url) setState('failed')
  }

  return (
    <div className="group relative aspect-square overflow-hidden rounded-md border bg-muted/40">
      {state === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center bg-muted/60">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      )}
      {state !== 'failed' && att.url && (
        <img
          key={att.url}
          src={att.url}
          alt={att.file_name}
          className="h-full w-full cursor-zoom-in object-cover"
          onLoad={() => setState('loaded')}
          onError={() => void refresh()}
          onClick={() => onZoom(att)}
        />
      )}
      {state === 'failed' && (
        <Placeholder
          att={att}
          reason={att.url ? '图片加载失败' : '暂无访问地址'}
          onRefresh={onRefresh ? () => void refresh(true) : undefined}
        />
      )}
      {state === 'loaded' && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-opacity group-hover:bg-black/30 group-hover:opacity-100">
          <ZoomIn className="h-6 w-6 text-white" />
        </div>
      )}
    </div>
  )
}

export function AttachmentGallery({
  attachments,
  onZoom,
  onRefresh,
}: {
  attachments?: FeedbackAttachment[]
  onZoom?: (a: FeedbackAttachment) => void
  onRefresh?: RefreshAttachment
}) {
  if (!attachments || attachments.length === 0) return null
  const missingId = attachments.some((a) => !a.file_id)

  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <p className="font-medium">图片附件（{attachments.length}）</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {attachments.map((att) =>
          att.file_id ? (
            <div key={att.file_id} className="space-y-1">
              <Thumbnail att={att} onZoom={onZoom ?? (() => {})} onRefresh={onRefresh} />
              <p className="truncate text-xs" title={att.file_name}>
                {att.file_name}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {att.mime_type} · {att.width || '-'}×{att.height || '-'} ·{' '}
                {formatBytes(att.size_bytes)}
              </p>
            </div>
          ) : (
            <div
              key={att.sha256 || att.file_name}
              className="flex aspect-square flex-col items-center justify-center gap-1 rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground"
            >
              <ImageOff className="h-5 w-5" />
              <span>缺少 file_id</span>
            </div>
          ),
        )}
      </div>
      {missingId && (
        <p className="text-xs text-muted-foreground">
          提示：部分附件缺少 file_id，无法定位图片源，已以占位显示。
        </p>
      )}
    </div>
  )
}

export function Lightbox({
  att,
  onClose,
  onRefresh,
}: {
  att: FeedbackAttachment | null
  onClose: () => void
  onRefresh?: RefreshAttachment
}) {
  const [state, setState] = useState<ImgState>(att?.url ? 'loading' : 'failed')
  const autoRefreshes = useRef(0)

  useEffect(() => {
    setState(att?.url ? 'loading' : 'failed')
    autoRefreshes.current = 0
  }, [att?.file_id])

  useEffect(() => {
    if (att?.url) setState('loading')
  }, [att?.url])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const refresh = async (manual = false) => {
    if (!onRefresh || !att) {
      setState('failed')
      return
    }
    if (!manual) {
      if (autoRefreshes.current >= 1) {
        setState('failed')
        return
      }
      autoRefreshes.current += 1
    }
    const next = await onRefresh(att.file_id)
    if (!next?.url || next.url === att.url) setState('failed')
  }

  if (!att) return null

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div className="relative max-h-[90vh] max-w-[90vw]" onClick={(e) => e.stopPropagation()}>
        {state === 'loading' && (
          <div className="flex h-64 w-96 items-center justify-center rounded-lg bg-neutral-900">
            <Loader2 className="h-6 w-6 animate-spin text-neutral-300" />
          </div>
        )}
        {state !== 'failed' && att.url && (
          <img
            key={att.url}
            src={att.url}
            alt={att.file_name}
            className="max-h-[90vh] max-w-[90vw] rounded-lg object-contain"
            onLoad={() => setState('loaded')}
            onError={() => void refresh()}
          />
        )}
        {state === 'failed' && (
          <div className="flex h-64 w-96 flex-col items-center justify-center gap-2 rounded-lg bg-neutral-900 px-6 text-center text-sm text-neutral-300">
            <ImageOff className="h-6 w-6" />
            <span>{att.url ? '图片加载失败或访问地址已过期' : '暂无访问地址'}</span>
            <span className="text-xs text-neutral-400">
              {att.file_name} · {att.mime_type || '未知类型'} · {formatBytes(att.size_bytes)}
            </span>
            {onRefresh && (
              <button
                type="button"
                onClick={() => void refresh(true)}
                className="mt-1 inline-flex items-center gap-1 rounded bg-neutral-800 px-2 py-1 text-xs text-neutral-200 hover:bg-neutral-700"
              >
                <RefreshCw className="h-3 w-3" /> 重新获取
              </button>
            )}
          </div>
        )}
        <div className="mt-2 text-center text-xs text-neutral-300">
          {att.file_name} · {att.mime_type} · {att.width || '-'}×{att.height || '-'} ·{' '}
          {formatBytes(att.size_bytes)}
        </div>
        <div className="mt-2 flex justify-center gap-3">
          <a
            href={att.url || undefined}
            download={att.file_name || att.file_id}
            target="_blank"
            rel="noreferrer"
            aria-disabled={!att.url || state === 'failed'}
            className={`inline-flex items-center gap-1 rounded bg-neutral-800 px-3 py-1 text-xs text-neutral-200 hover:bg-neutral-700 ${
              !att.url || state === 'failed' ? 'pointer-events-none opacity-50' : ''
            }`}
          >
            <Download className="h-3.5 w-3.5" /> 下载原图
          </a>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded bg-neutral-800 px-3 py-1 text-xs text-neutral-200 hover:bg-neutral-700"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
