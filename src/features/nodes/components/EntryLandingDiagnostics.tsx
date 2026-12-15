// 从已纳管入口宿主机发起ICMP测试；目标只选择登记出口，不接受地址或端口输入。
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useXrpcQuery } from '@/lib/xrpc/hooks'
import type { DiagnosticTestType } from '@/lib/xrpc/admin-contract'
import type { NodeAsset } from '@/lib/xrpc/deployer-contract'
import { listDiagnosticSources } from '../api/diagnostics'
import { PageHeader, StateBlock } from '@/components/common/PageHeader'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useNetworkDiagnostic } from '../lib/useNetworkDiagnostic'
import { DiagnosticResults } from './DiagnosticResults'

export function EntryLandingDiagnostics() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [sourceData, setSourceData] = useState<NodeAsset[] | null>(null)
  const [sourceError, setSourceError] = useState('')
  const [sourceLoading, setSourceLoading] = useState(true)
  const [sourceRefresh, setSourceRefresh] = useState(0)
  const outletsQuery = useXrpcQuery('ListProxyOutlets', {})
  const [nodeId, setNodeId] = useState(searchParams.get('node_id') ?? '')
  const [outletPort, setOutletPort] = useState('')
  const [testType, setTestType] = useState<DiagnosticTestType>('ping')
  const diagnostic = useNetworkDiagnostic()
  const nodes = sourceData ?? []
  const outlets = outletsQuery.data?.outlets ?? []
  const source = nodes.find(node => node.node_id === nodeId)
  const target = outlets.find(outlet => String(outlet.port) === outletPort)
  const busy = diagnostic.submitting || diagnostic.waiting
  const sourceReady = source?.auth_status === 'ready' && source.listing_status === 'listed' && !source.deleted_at

  useEffect(() => {
    const controller = new AbortController()
    setSourceLoading(true); setSourceError('')
    listDiagnosticSources({ signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setSourceData(data.nodes)
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setSourceError(error.message)
    }).finally(() => { if (!controller.signal.aborted) setSourceLoading(false) })
    return () => controller.abort()
  }, [sourceRefresh])
  const refresh = () => { setSourceRefresh(value => value + 1); outletsQuery.refetch() }

  useEffect(() => {
    if (!nodeId && nodes.length) setNodeId(nodes.find(node => node.auth_status === 'ready' && node.listing_status === 'listed')?.node_id ?? nodes[0].node_id)
  }, [nodes, nodeId])
  useEffect(() => {
    if (!outletPort && outlets.length) setOutletPort(String(outlets[0].port))
  }, [outlets, outletPort])

  const run = () => {
    if (busy || !sourceReady || !target?.public_ip) return
    void diagnostic.start({ direction: 'entry_landing', node_id: nodeId, outlet_port: target.port, test_type: testType, protocol: 'ICMP', locations: [] })
  }

  return <>
    <PageHeader title="入口到落地网络诊断" description="由入口宿主机直接测试落地公网地址，通过现有纳管通道执行，不经过 VPN 隧道。" />
    {sourceLoading && !sourceData || outletsQuery.loading && !outletsQuery.data ? <StateBlock title="加载入口和出口节点…" /> : sourceError || outletsQuery.error ? (
      <StateBlock title="诊断选项加载失败" description={sourceError || outletsQuery.error?.message} action={<Button variant="outline" onClick={refresh}>重试</Button>} />
    ) : <Card><CardContent className="space-y-5 pt-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-2"><Label>入口节点</Label><Select value={nodeId} disabled={busy} onValueChange={value => {
          setNodeId(value); setSearchParams({ tab: 'diagnostics', direction: 'entry_landing', node_id: value }, { replace: true })
        }}><SelectTrigger><SelectValue placeholder="选择入口节点" /></SelectTrigger><SelectContent>
          {nodes.map(node => <SelectItem key={node.node_id} value={node.node_id}>{node.display_name || node.node_id} · {node.listing_status !== 'listed' ? '已下架' : node.auth_status === 'ready' ? '已纳管' : '未纳管'}</SelectItem>)}
        </SelectContent></Select><p className="text-xs text-muted-foreground">{source?.public_ip || '未配置入口公网地址'}</p></div>
        <div className="space-y-2"><Label>出口节点</Label><Select value={outletPort} disabled={busy} onValueChange={setOutletPort}><SelectTrigger><SelectValue placeholder="选择已登记出口节点" /></SelectTrigger><SelectContent>
          {outlets.map(outlet => <SelectItem key={outlet.port} value={String(outlet.port)}>{outlet.region || outlet.node_id} · {outlet.public_ip || '未配置公网地址'}</SelectItem>)}
        </SelectContent></Select><p className="text-xs text-muted-foreground">{target?.public_ip || '未配置落地公网地址'}</p></div>
      </div>
      <div className="space-y-2"><Label>测试类型</Label><div className="flex flex-wrap gap-2">{(['ping', 'mtr', 'traceroute'] as const).map(kind => <Button key={kind} disabled={busy} variant={testType === kind ? 'default' : 'outline'} onClick={() => setTestType(kind)}>{kind === 'ping' ? 'Ping' : kind === 'mtr' ? 'MTR' : 'Traceroute'}</Button>)}</div></div>
      <p className="text-xs text-muted-foreground">通过 ICMP 测试入口到落地公网地址的网络链路，无需端口。出口节点上下架状态不影响本次测试。</p>
      {source && !sourceReady && <p className="text-sm text-warning">入口尚未纳管或已下架，暂时不能发起测试。</p>}
      {!nodes.length && <p className="text-sm text-muted-foreground">没有已登记的入口节点。</p>}
      {!outlets.length && <p className="text-sm text-muted-foreground">没有已登记的出口节点。</p>}
      {target && !target.public_ip && <p className="text-sm text-warning">出口节点缺少公网地址，请先完善服务器台账。</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"><Button variant="outline" disabled={busy} onClick={refresh}>刷新状态</Button><div className="flex gap-2">
        {diagnostic.waiting && <Button variant="outline" onClick={diagnostic.stop}>停止等待</Button>}
        {!busy && diagnostic.task?.status === 'running' && <Button variant="outline" onClick={diagnostic.resume}>继续等待</Button>}
        <Button disabled={busy || !sourceReady || !target?.public_ip} onClick={run}>{diagnostic.submitting ? '提交中…' : diagnostic.waiting ? '测试中…' : '开始测试'}</Button>
      </div></div>
    </CardContent></Card>}
    {diagnostic.error && <div className="my-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive" role="alert">{diagnostic.error}（已有结果保留）</div>}
    {diagnostic.task && <div className="mt-6"><DiagnosticResults task={diagnostic.task} waiting={diagnostic.waiting} /></div>}
    <p className="mt-4 text-xs text-muted-foreground">ICMP 无响应或中间跳丢包不一定代表链路故障，应结合目标响应判断。停止等待不会取消纳管任务。</p>
  </>
}
