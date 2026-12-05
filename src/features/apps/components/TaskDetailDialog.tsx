// 批次明细：节点级日志/状态 + 「重试」与「前往已部署节点回滚」。
// 明确定稿：任务明细里不直接生成回滚批次，失败不自动回滚，交人工判断。

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useNow } from '@/lib/hooks/useNow'
import { CopyableText } from '@/components/common/CopyableText'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { getDeployBatch, retryDeployItem } from '../api/apps'
import type { DeployBatch, DeployItem } from '@/lib/xrpc/deployer-contract'
import {
  BATCH_STATUS_LABEL,
  MODE_LABEL,
  STAGE_LABEL,
  STAGE_ORDER,
  STAGE_STALE_MS,
  TASK_STATUS_LABEL,
  batchProgress,
  formatDuration,
  formatShortTime,
  isBatchTerminal,
  parseTime,
  stageIndex,
  taskTone,
} from '../lib/model'
import { XrpcError } from '@/lib/xrpc/types'

/**
 * 单机阶段条：8 格对应后端 8 个阶段，点亮到当前阶段。
 * 只有 upload 有真实百分比；其余阶段只报「在哪一步、待了多久」，
 * 不编造平滑进度——假的百分比比没有更让人焦虑。
 */
function StageCell({ it, now }: { it: DeployItem; now: number }) {
  const idx = stageIndex(it.stage)
  const running = it.status === 'running'
  const failed = it.status === 'failed'
  const pct = typeof it.progress_pct === 'number' ? it.progress_pct : -1
  const age = running ? now - parseTime(it.stage_at) : 0
  const stale = age > STAGE_STALE_MS
  return (
    <div className="min-w-[160px] space-y-1">
      <div className="flex items-center gap-0.5">
        {STAGE_ORDER.map((s, i) => (
          <span
            key={s}
            title={STAGE_LABEL[s]}
            className={`h-1 flex-1 rounded-full ${
              i < idx || (idx === i && !running && !failed)
                ? 'bg-primary'
                : idx === i && failed
                  ? 'bg-destructive'
                  : idx === i
                    ? 'bg-primary/50'
                    : 'bg-muted'
            }`}
          />
        ))}
      </div>
      <div className={`text-[11px] ${stale ? 'text-destructive' : 'text-muted-foreground'}`}>
        {it.stage ? STAGE_LABEL[it.stage] ?? it.stage : it.status === 'queued' ? '等待中' : '—'}
        {it.stage === 'upload' && pct >= 0 && ` ${pct}%`}
        {running && age > 0 && ` · 已 ${formatDuration(age)}`}
        {stale && ' · 疑似卡住'}
      </div>
    </div>
  )
}

interface Props {
  batchId: string
  onClose: () => void
}

export function TaskDetailDialog({ batchId, onClose }: Props) {
  const navigate = useNavigate()
  const [batch, setBatch] = useState<DeployBatch | null>(null)
  const [loading, setLoading] = useState(true)
  const [retrying, setRetrying] = useState<string | null>(null)
  // 只有还有未终态的项时才走本地时钟，终态批次不空转。
  const active = !!batch && !isBatchTerminal(batch.status)
  const now = useNow(1000, active)
  const progress = batchProgress(batch)

  /** 单台耗时：已结束用 finished-started，运行中用本地时钟递增（不需要额外请求）。 */
  const elapsedOf = (it: DeployItem): string => {
    const start = parseTime(it.started_at)
    if (!start) return it.status === 'queued' ? '排队中' : '—'
    const end = parseTime(it.finished_at)
    return formatDuration((end || now) - start)
  }

  const load = () => {
    getDeployBatch(batchId)
      .then((r) => setBatch(r.batch))
      .catch((e) => toast.error(e instanceof XrpcError ? e.message : '加载批次失败'))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
    // 未进入终态时持续轮询，到终态停止。
    const timer = setInterval(() => {
      getDeployBatch(batchId).then((r) => {
        setBatch(r.batch)
        if (isBatchTerminal(r.batch.status)) clearInterval(timer)
      }).catch(() => clearInterval(timer))
    }, 3000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchId])

  const onRetry = async (nodeId: string) => {
    setRetrying(nodeId)
    try {
      const res = await retryDeployItem({ batch_id: batchId, node_id: nodeId })
      toast.success(res.message || '已重新入队')
      load()
    } catch (e) {
      toast.error(e instanceof XrpcError ? e.message : '重试失败')
    } finally {
      setRetrying(null)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>批次明细 · {batchId}</DialogTitle>
          <DialogDescription>
            {batch
              ? `${MODE_LABEL[batch.mode] ?? batch.mode} → ${batch.target_version} · ${BATCH_STATUS_LABEL[batch.status] ?? batch.status} · 成功 ${batch.succeeded} / 失败 ${batch.failed} / 跳过 ${batch.skipped}`
              : '加载中…'}
          </DialogDescription>
        </DialogHeader>

        {batch && (
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-muted-foreground">批次进度</span>
              <span className="font-mono tabular-nums">
                {progress.done}/{progress.total} 台 · {progress.pct}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full rounded-full transition-[width] duration-500 ${
                  progress.done > 0 && (batch.failed ?? 0) > 0 ? 'bg-destructive' : 'bg-primary'
                }`}
                style={{ width: `${progress.pct}%` }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {!active
                ? '批次已结束，明细保留用于重试与回滚判断。'
                : progress.etaMs > 0
                  ? `按已完成 ${progress.done} 台的平均耗时 ${formatDuration(progress.avgMs)} 估算，还需约 ${formatDuration(progress.etaMs)}（并发 ${batch.concurrency || 1}）`
                  : '首台完成后开始估算剩余时间；单台约需 1~5 分钟，取决于制品大小。'}
            </p>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载中…
          </div>
        ) : (
          <div className="max-h-80 overflow-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>服务器 IP</TableHead>
                  <TableHead>从 → 到</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>阶段</TableHead>
                  <TableHead>耗时</TableHead>
                  <TableHead>健康检查</TableHead>
                  <TableHead>错误 / 日志</TableHead>
                  <TableHead>时间</TableHead>
                  <TableHead>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(batch?.items ?? []).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={9} className="py-8 text-center text-sm text-muted-foreground">
                      暂无节点明细
                    </TableCell>
                  </TableRow>
                )}
                {(batch?.items ?? []).map((it) => (
                  <TableRow key={it.task_id}>
                    <TableCell className="font-mono text-xs">
                      <CopyableText value={it.public_ip || it.node_id} label="节点地址" />
                    </TableCell>
                    <TableCell className="text-xs">{it.from_version || '—'} → {it.to_version}</TableCell>
                    <TableCell>
                      <Badge variant={taskTone(it.status)}>
                        {TASK_STATUS_LABEL[it.status] ?? it.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <StageCell it={it} now={now} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                      {elapsedOf(it)}
                    </TableCell>
                    <TableCell className="text-xs">{it.health_result || '—'}</TableCell>
                    <TableCell className="max-w-xs whitespace-pre-wrap break-all text-xs text-muted-foreground">
                      {it.error || '—'}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatShortTime(it.started_at)}
                    </TableCell>
                    <TableCell>
                      {it.status === 'failed' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={retrying === it.node_id}
                          onClick={() => void onRetry(it.node_id)}
                        >
                          {retrying === it.node_id ? '重试中…' : '重试'}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <div className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground">
          失败不自动回滚。台账已如实记为本次目标版本 + status=failed，请到「已部署节点」人工判断后发起回滚。
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>关闭</Button>
          {batch?.app_id && (
            <Button
              onClick={() => {
                onClose()
                navigate(`/apps/${batch.app_id}?tab=deployments`)
              }}
            >
              前往已部署节点回滚
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
