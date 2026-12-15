// 按探针保留全部结果；逐跳统计与原始输出按需展开，不把无响应解释为节点故障。
import { useEffect, useState } from 'react'
import type { DiagnosticProbeResult, DiagnosticStats, NodeNetworkDiagnostic } from '@/lib/xrpc/admin-contract'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CopyableText } from '@/components/common/CopyableText'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { countryLabel } from '../lib/countryLabel'
import { formatTimestamp } from '@/lib/format'

const TASK_LABEL = { running: '进行中', finished: '已完成', partial: '部分完成', failed: '执行失败', timed_out: '等待超时' }
const PROBE_LABEL: Record<string, string> = {
  running: '进行中', finished: '已完成', unreachable: '目标无响应', failed: '执行失败', offline: '探针离线',
}
function ms(value?: number): string { return value == null ? '—' : `${value.toFixed(1)} ms` }
function loss(value?: number): string { return value == null ? '—' : `${value.toFixed(1)}%` }
function targetStats(result: DiagnosticProbeResult, task: NodeNetworkDiagnostic): DiagnosticStats | undefined {
  if (task.test_type === 'ping') return result.stats
  const last = result.hops?.[result.hops.length - 1]
  return last?.ip === task.target ? last.stats : undefined
}

export function DiagnosticResults({ task, waiting }: { task: NodeNetworkDiagnostic; waiting: boolean }) {
  const [expanded, setExpanded] = useState<number | null>(null)
  useEffect(() => setExpanded(task.direction === 'entry_landing' && task.test_type !== 'ping' && task.results?.length ? 0 : null), [task.task_id, task.direction, task.test_type, task.results?.length])
  const results = task.results ?? []
  const selected = expanded == null ? null : results[expanded]
  const isEntry = task.direction === 'entry_landing'
  const originLabel = (result: DiagnosticProbeResult) => isEntry ? task.source_name || task.node_id : `${countryLabel(result.country)} · ${result.city || '未知城市'}`
  const isPing = task.test_type === 'ping'
  return (
    <section className="space-y-3" aria-label="网络诊断结果">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">诊断结果 · {isEntry && `${task.source_name || task.node_id} → ${task.target_name || task.target} · `}{task.test_type.toUpperCase()} / {task.protocol}</h2>
        <Badge variant={task.status === 'failed' ? 'destructive' : task.status === 'finished' ? 'success' : 'warning'}>
          {task.status === 'running' && !waiting ? '已停止等待' : TASK_LABEL[task.status]}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>{isEntry ? '入口 →' : '探针 →'} <CopyableText value={task.target} label="测试地址" className="text-xs" /></span>
        <span>{formatTimestamp(task.created_at)}</span>
        <span aria-live="polite">{isEntry ? ((task.completed_probes ?? 0) > 0 ? '执行结果已返回' : '等待纳管任务执行') : `已返回 ${task.completed_probes ?? 0} / ${task.allocated_probes ?? 0} 个探针（请求 ${task.requested_probes} 个地点）`}</span>
      </div>
      {(task.allocated_probes ?? 0) < task.requested_probes && <p className="text-xs text-warning">部分地点未匹配到探针：实际分配数量少于请求数量，不代表入口故障。</p>}
      {task.error && <p className="text-sm text-destructive" role="alert">{task.error}</p>}
      {results.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">{task.status === 'running' ? (isEntry ? '等待入口返回测试结果…' : '等待探针返回结果…') : '没有收到测试结果'}</p> : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader><TableRow>
              <TableHead>{isEntry ? '入口节点' : '探针地点'}</TableHead>{!isEntry && <TableHead>网络</TableHead>}
              <TableHead>{isPing ? '平均延迟' : '目标平均延迟'}</TableHead>
              {isPing && <><TableHead>最小 / 最大</TableHead><TableHead>接收 / 发送</TableHead></>}
              <TableHead>目标丢包</TableHead><TableHead>状态</TableHead><TableHead className="text-right">操作</TableHead>
            </TableRow></TableHeader>
            <TableBody>{results.map((result, index) => {
              const stats = targetStats(result, task)
              const reached = isPing || result.hops?.[result.hops.length - 1]?.ip === task.target
              return <TableRow key={`${task.task_id}-${index}`}>
                <TableCell className="whitespace-nowrap">{originLabel(result)}</TableCell>
                {!isEntry && <TableCell><div className="max-w-xs break-words text-xs">{result.network || '—'}{result.asn ? ` · AS${result.asn}` : ''}</div></TableCell>}
                <TableCell className="whitespace-nowrap tabular-nums">{ms(stats?.avg_ms)}</TableCell>
                {isPing && <><TableCell className="whitespace-nowrap tabular-nums">{ms(stats?.min_ms)} / {ms(stats?.max_ms)}</TableCell><TableCell>{result.stats ? result.stats.received ?? 0 : '—'} / {result.stats ? result.stats.sent ?? 0 : '—'}</TableCell></>}
                <TableCell>{loss(stats?.loss_pct)}</TableCell>
                <TableCell><Badge variant={result.status === 'finished' ? 'success' : 'warning'} className="whitespace-nowrap">
                  {result.status === 'finished' && !reached ? '未确认到达目标' : PROBE_LABEL[result.status] ?? result.status}
                </Badge>{result.error && <p className="mt-1 text-xs text-muted-foreground">{result.error}</p>}</TableCell>
                <TableCell className="text-right whitespace-nowrap"><Button variant="link" size="sm" onClick={() => setExpanded(expanded === index ? null : index)}>
                  {expanded === index ? '收起' : isPing ? '原始结果' : '逐跳详情'}
                </Button></TableCell>
              </TableRow>
            })}</TableBody>
          </Table>
        </div>
      )}
      {selected && <div className="space-y-3 rounded-lg border p-4">
        <h3 className="text-sm font-medium">{originLabel(selected)} · {isPing ? '原始结果' : '逐跳详情'}</h3>
        {!isPing && (selected.hops?.length ?? 0) > 0 && <div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>跳数</TableHead><TableHead>地址 / 主机</TableHead><TableHead>ASN</TableHead><TableHead>网络名称</TableHead>
            {task.test_type === 'mtr' ? <><TableHead>丢包</TableHead><TableHead>发送</TableHead><TableHead>平均 / 最小 / 最大</TableHead></> : <TableHead>RTT（ms）</TableHead>}
          </TableRow></TableHeader>
          <TableBody>{selected.hops?.map(hop => <TableRow key={hop.hop}>
            <TableCell>{hop.hop}</TableCell><TableCell><CopyableText value={hop.ip} placeholder="*" label="路由地址" className="text-xs" />
              {hop.hostname && <div className="text-xs text-muted-foreground">{hop.hostname}</div>}
            </TableCell>
            <TableCell className="whitespace-nowrap text-xs">{[...new Set([...(hop.asns ?? []), ...(hop.networks ?? []).map(network => network.asn)])].filter(asn => asn > 0).map(asn => `AS${asn}`).join(' / ') || '—'}</TableCell>
            <TableCell className="min-w-[160px] max-w-xs break-words text-xs">{hop.networks?.length ? hop.networks.map(network => <div key={network.asn}>{hop.networks!.length > 1 && <span className="text-muted-foreground">AS{network.asn} · </span>}{network.name || '—'}</div>) : '—'}</TableCell>
            {task.test_type === 'mtr' ? <><TableCell>{loss(hop.stats?.loss_pct)}</TableCell><TableCell>{hop.stats?.sent ?? '—'}</TableCell><TableCell className="whitespace-nowrap tabular-nums">{ms(hop.stats?.avg_ms)} / {ms(hop.stats?.min_ms)} / {ms(hop.stats?.max_ms)}</TableCell></> : <TableCell className="tabular-nums">{hop.rtts_ms?.join(' / ') || '*'}</TableCell>}
          </TableRow>)}</TableBody>
        </Table></div>}
        {!isPing && <p className="text-xs text-muted-foreground">中间跳无响应或高丢包不一定意味着转发异常；应结合后续跳和目标结果判断。</p>}
        {!isPing && <p className="text-xs text-muted-foreground">ASN 与网络名称表示公网 IP 的归属组织，不代表实际线路服务商或地理位置；归属查询失败、私网和无响应跳显示“—”。</p>}
        {selected.raw_output && <details className="text-xs"><summary className="cursor-pointer text-primary">原始输出</summary><pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-3">{selected.raw_output}</pre></details>}
      </div>}
    </section>
  )
}
