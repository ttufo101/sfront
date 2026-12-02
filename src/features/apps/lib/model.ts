// 应用发布中心展示常量与提交前校验。
// 路径由后端按 app_key 推导；启动命令是应用定义的可编辑字段（release-center.md §13.16）。
// 节点身份由各应用自读 /etc/starland/node-identity，发布中心不签发、不探测、不合成。

import type { DeployBatch, DeployMode } from '@/lib/xrpc/deployer-contract'

export const SERVICE_TYPE_LABEL: Record<string, string> = {
  relay: '中转 relay',
  landing: '落地 landing',
}

/** 本机身份文件：跨应用、0600 root、由应用自读，发布中心永不写入或覆盖。 */
export const NODE_IDENTITY_PATH = '/etc/starland/node-identity'

/** 统一生命周期命令：所有应用同一形态，接口固定 start|stop|restart|status。 */
export function lifecycleScript(appKey: string): string {
  return `script:/opt/${appKey}/setup.sh`
}

export const MODE_LABEL: Record<string, string> = {
  install: '部署',
  upgrade: '升级',
  rollback: '回滚',
}

export const MODE_TONE: Record<string, 'default' | 'secondary' | 'destructive' | 'warning'> = {
  install: 'default',
  upgrade: 'secondary',
  rollback: 'warning',
}

export const DEPLOY_STATUS_LABEL: Record<string, string> = {
  healthy: '正常',
  failed: '失败',
}

export const TASK_STATUS_LABEL: Record<string, string> = {
  queued: '排队中',
  running: '进行中',
  succeeded: '成功',
  failed: '失败',
  skipped: '无需变更',
}

export const BATCH_STATUS_LABEL: Record<string, string> = {
  queued: '排队中',
  running: '进行中',
  succeeded: '已完成',
  partial: '部分失败',
  failed: '失败',
  canceled: '已取消',
}

// 唯一实现在契约层，此处 re-export 保持页面原有 import 路径不变（features -> lib 方向合法）。
export { isBatchTerminal } from '@/lib/xrpc/deployer-contract'

export function taskTone(status: string): 'success' | 'warning' | 'destructive' | 'secondary' {
  if (status === 'succeeded') return 'success'
  if (status === 'failed') return 'destructive'
  if (status === 'running' || status === 'queued') return 'warning'
  return 'secondary'
}

/** vN -> N；无版本（未安装）视为 0。 */
export function versionNo(label: string | undefined | null): number {
  if (!label) return 0
  const m = /^v(\d+)$/.exec(label.trim())
  return m ? Number(m[1]) : 0
}

export type Verdict = '无需变更 · 自动跳过' | '硬阻断' | '跨版本降级 · 需确认' | '正常执行'

export interface TargetRow {
  nodeId: string
  ip: string
  name: string
  current: string
  diff: number
  verdict: Verdict
  tone: 'green' | 'gray' | 'red' | 'orange'
  reason: string
}

export interface TargetEvaluation {
  rows: TargetRow[]
  blocked: string
  executable: number
  hasCrossVersion: boolean
}

export interface TargetNode {
  nodeId: string
  ip: string
  name: string
  current: string
}

/**
 * 提交前逐节点校验，与后端 StartDeploy 的判定保持同口径：
 * - rollback 目标高于当前 = 升级，硬阻断整批；
 * - upgrade 目标不高于当前 = 旧版请走回滚，硬阻断整批；
 * - 目标等于当前 = 跳过（全跳过则后端直接拒绝）；
 * - install 不做版本比较（首次安装 / 重复部署由界面标注）；
 * - 回滚跨版本降级只做软警告，不阻断。
 */
export function evaluateTargets(
  mode: DeployMode,
  target: string,
  nodes: TargetNode[],
): TargetEvaluation {
  const targetNo = versionNo(target)
  const rows: TargetRow[] = nodes.map((n) => {
    const cur = n.current || ''
    const diff = targetNo - versionNo(cur)
    let verdict: Verdict = '正常执行'
    let tone: TargetRow['tone'] = 'green'
    let reason = ''
    if (mode === 'rollback' && diff > 0) {
      verdict = '硬阻断'
      tone = 'red'
      reason = `目标 ${target} 高于 ${n.ip} 当前 ${cur || '未安装'}：这是升级，请走升级入口`
    } else if (mode === 'upgrade' && diff <= 0) {
      verdict = '硬阻断'
      tone = 'red'
      reason = `升级目标必须高于 ${n.ip} 当前 ${cur || '未安装'}；旧版请走回滚入口`
    } else if (diff === 0 && mode !== 'install') {
      verdict = '无需变更 · 自动跳过'
      tone = 'gray'
      reason = '已在目标版本，不会下发变更'
    } else if (mode === 'rollback' && Math.abs(diff) > 1) {
      verdict = '跨版本降级 · 需确认'
      tone = 'orange'
      reason = `从 ${cur} 一次降到 ${target}，请确认中间版本无依赖`
    }
    return { nodeId: n.nodeId, ip: n.ip, name: n.name, current: cur, diff, verdict, tone, reason }
  })
  const blocked = rows.find((r) => r.tone === 'red')?.reason ?? ''
  const executable = rows.filter((r) => r.tone !== 'red' && r.tone !== 'gray').length
  return {
    rows,
    blocked,
    executable,
    hasCrossVersion: rows.some((r) => r.tone === 'orange'),
  }
}

export function formatShortTime(v: string | undefined): string {
  if (!v) return '-'
  // 后端用 DATE_FORMAT 返回 'YYYY-MM-DD HH:mm:ss'，直接展示；ISO 也做兜底。
  return v.replace('T', ' ').slice(0, 19)
}

// ---- 单机部署阶段 ----
// 字面量与后端 executor.Stage* 常量、proto DeployItem.stage 一一对应；
// 顺序即执行顺序，前端阶段条按它渲染，后端只能追加在 health 之后。

export const STAGE_ORDER = [
  'prepare',
  'probe',
  'config',
  'cert',
  'upload',
  'install',
  'restart',
  'health',
] as const

export const STAGE_LABEL: Record<string, string> = {
  prepare: '准备',
  probe: '基线探测',
  config: '下发配置',
  cert: '下发证书',
  upload: '上传制品',
  install: '安装',
  restart: '重启',
  health: '健康检查',
}

/** 当前阶段在阶段条里的下标；空串/未知一律返回 -1（一格都不点亮）。 */
export function stageIndex(stage: string | undefined | null): number {
  if (!stage) return -1
  return STAGE_ORDER.indexOf(stage as (typeof STAGE_ORDER)[number])
}

/** 单个阶段停留超过这个时长就提示「疑似卡住」——不是硬超时，只是给个视觉信号。 */
export const STAGE_STALE_MS = 5 * 60 * 1000

export function shortSha(v: string | undefined): string {
  if (!v) return '-'
  return v.length <= 14 ? v : `${v.slice(0, 8)}…${v.slice(-4)}`
}

// ---- 批次进度（前端可算，不依赖后端新增字段）----
// 口径：done = succeeded + failed + skipped，与后端 RecomputeBatch 一致；
// 排队中的项不计入完成，所以 pct 只反映「已落地」的比例，不会虚高。

/** 后端时间串是 'YYYY-MM-DD HH:mm:ss(.SSS)'；换成 ISO 可解析形态再 Date.parse。 */
export function parseTime(v: string | undefined | null): number {
  if (!v) return 0
  const t = Date.parse(v.replace(' ', 'T'))
  return Number.isNaN(t) ? 0 : t
}

/** 时长展示：<1min 显示秒，<1h 显示 m ss，再长显示 h m。 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s'
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m${String(s).padStart(2, '0')}s`
  return `${s}s`
}

export interface BatchProgress {
  done: number
  total: number
  pct: number
  remaining: number
  /** 已完成项的平均单台耗时（ms）；没有样本时为 0。 */
  avgMs: number
  /** 预计剩余毫秒；样本不足时为 0（前端据此不展示 ETA）。 */
  etaMs: number
}

export function batchProgress(b: DeployBatch | null | undefined): BatchProgress {
  const total = b?.total ?? 0
  const done = (b?.succeeded ?? 0) + (b?.failed ?? 0) + (b?.skipped ?? 0)
  const items = b?.items ?? []
  // 只取「真正跑过」的项做样本：跳过项没有 started_at/finished_at。
  const samples = items
    .filter((it) => it.started_at && it.finished_at)
    .map((it) => parseTime(it.finished_at) - parseTime(it.started_at))
    .filter((d) => d > 0)
  const avgMs = samples.length ? samples.reduce((a, c) => a + c, 0) / samples.length : 0
  const remaining = Math.max(0, total - done)
  const conc = Math.max(1, b?.concurrency || 1)
  // 并发下剩余墙钟 ≈ 单台均值 × 剩余台数 ÷ 并发；样本为 0 时不给估算，避免瞎猜。
  const etaMs = avgMs > 0 && remaining > 0 ? Math.ceil((avgMs * remaining) / conc) : 0
  return {
    done,
    total,
    pct: total ? Math.round((done / total) * 100) : 0,
    remaining,
    avgMs,
    etaMs,
  }
}

