// 入口网络诊断：服务器与探针位置独立选择，协议由测试类型约束，不读取业务端口。
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useXrpcQuery } from '@/lib/xrpc/hooks'
import { uuidV4 } from '@/lib/utils'
import type { DiagnosticLocation, DiagnosticProtocol, DiagnosticTestType } from '@/lib/xrpc/admin-contract'
import { PageHeader, StateBlock } from '@/components/common/PageHeader'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { countryLabel } from '../lib/countryLabel'
import { EntryLandingDiagnostics } from '../components/EntryLandingDiagnostics'
import { DiagnosticResults } from '../components/DiagnosticResults'
import { useNetworkDiagnostic } from '../lib/useNetworkDiagnostic'

interface LocationRow extends DiagnosticLocation { key: string }
export function NetworkDiagnosticsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const direction = searchParams.get('direction') === 'entry_landing' ? 'entry_landing' : 'global_entry'
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2" role="group" aria-label="测试方向">{([
      ['global_entry', '全球探针 → 入口'], ['entry_landing', '入口 → 落地'],
    ] as const).map(([value, label]) => <Button key={value} variant={direction === value ? 'default' : 'outline'} onClick={() => {
      const next = new URLSearchParams(searchParams); next.set('direction', value); setSearchParams(next, { replace: true })
    }}>{label}</Button>)}</div>
    {direction === 'entry_landing' ? <EntryLandingDiagnostics /> : <GlobalNetworkDiagnostics />}
  </div>
}

function GlobalNetworkDiagnostics() {
  const [searchParams, setSearchParams] = useSearchParams()
  const nodesQuery = useXrpcQuery('ListDataPlaneNodes', {})
  const optionsQuery = useXrpcQuery('GetNetworkDiagnosticOptions', {})
  const [nodeId, setNodeId] = useState(searchParams.get('node_id') ?? '')
  const [testType, setTestType] = useState<DiagnosticTestType>('ping')
  const [protocol, setProtocol] = useState<DiagnosticProtocol>('ICMP')
  const [locations, setLocations] = useState<LocationRow[]>([])
  const diagnostic = useNetworkDiagnostic()
  const busy = diagnostic.submitting || diagnostic.waiting
  const options = optionsQuery.data
  const inventory = options?.locations ?? []
  const nodes = nodesQuery.data?.nodes ?? []
  const countries = useMemo(() => [...new Set((options?.locations ?? []).map(l => l.country))].sort(), [options])
  const selectedNode = nodes.find(node => node.node_id === nodeId)
  const maxLocations = options?.max_locations ?? 10
  const duplicate = new Set(locations.map(l => `${l.country}|${l.city ?? ''}|${l.asn ?? 0}`)).size !== locations.length
  const quotaInsufficient = options?.quota_available && (options.quota_remaining ?? 0) < locations.length
  const canRun = !busy && !!selectedNode?.advertise_host?.trim() && locations.length > 0 && !duplicate && !quotaInsufficient

  useEffect(() => {
    const fromUrl = searchParams.get('node_id')
    if (fromUrl) setNodeId(fromUrl)
  }, [searchParams])
  useEffect(() => {
    if (!nodeId && nodesQuery.data?.nodes.length) setNodeId(nodesQuery.data.nodes[0].node_id)
  }, [nodesQuery.data, nodeId])
  useEffect(() => {
    if (!countries.length) return
    setLocations(current => {
      if (current.length) return current
      const suggested = ['HK', 'JP', 'US'].filter(cc => countries.includes(cc))
      const defaults = [...suggested, ...countries.filter(cc => !suggested.includes(cc))].slice(0, 3)
      return defaults.map(country => ({ key: uuidV4(), country }))
    })
  }, [countries])

  const updateLocation = (key: string, update: Partial<DiagnosticLocation>) => {
    setLocations(current => current.map(l => l.key === key ? { ...l, ...update } : l))
  }
  const onRun = async () => {
    if (!canRun) return
    await diagnostic.start({ node_id: nodeId, test_type: testType, protocol,
      locations: locations.map(l => ({ country: l.country, city: l.city || '', asn: l.asn || 0 })) })
    optionsQuery.refetch()
  }

  return <>
    <PageHeader title="网络诊断" description="测试探针 → 入口公网地址的延迟、丢包和路径；用于网络链路诊断，不检测 VPN 服务。" />
    {nodesQuery.loading && !nodesQuery.data || optionsQuery.loading && !options ? <StateBlock title="加载诊断选项…" /> : nodesQuery.error || optionsQuery.error ? (
      <StateBlock title="诊断选项加载失败" description={nodesQuery.error?.message ?? optionsQuery.error?.message} action={<Button variant="outline" onClick={() => { nodesQuery.refetch(); optionsQuery.refetch() }}>重试</Button>} />
    ) : <Card><CardContent className="space-y-5 pt-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[2fr_1fr_1fr]">
        <div className="space-y-2"><Label>入口服务器</Label><Select value={nodeId} disabled={busy} onValueChange={value => {
          setNodeId(value); setSearchParams({ tab: 'diagnostics', node_id: value }, { replace: true })
        }}><SelectTrigger><SelectValue placeholder="选择入口服务器" /></SelectTrigger><SelectContent>
          {nodes.map(node => <SelectItem key={node.node_id} value={node.node_id}>{node.display_name || node.node_id} · {node.advertise_host || '未配置公网地址'}</SelectItem>)}
        </SelectContent></Select></div>
        <div className="space-y-2"><Label>测试类型</Label><Select value={testType} disabled={busy} onValueChange={value => {
          setTestType(value as DiagnosticTestType); if (value === 'ping' && protocol === 'UDP') setProtocol('ICMP')
        }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
          <SelectItem value="ping">Ping</SelectItem><SelectItem value="mtr">MTR</SelectItem><SelectItem value="traceroute">Traceroute</SelectItem>
        </SelectContent></Select></div>
        <div className="space-y-2"><Label>协议</Label><Select value={protocol} disabled={busy} onValueChange={value => setProtocol(value as DiagnosticProtocol)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
          <SelectItem value="ICMP">ICMP</SelectItem><SelectItem value="TCP">TCP</SelectItem>{testType !== 'ping' && <SelectItem value="UDP">UDP</SelectItem>}
        </SelectContent></Select></div>
      </div>
      <p className="text-xs text-muted-foreground">{protocol === 'ICMP' ? 'ICMP 不使用端口。' : '使用测试工具默认端口，不读取入口的业务监听配置；结果不代表 VPN 服务可用性。'}</p>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3"><Label>探针地点</Label><Button variant="outline" size="sm" disabled={busy || !countries.length || locations.length >= maxLocations} onClick={() => {
          const country = countries.find(cc => !locations.some(l => l.country === cc)) ?? countries[0]
          setLocations(current => [...current, { key: uuidV4(), country }])
        }}>添加地点</Button></div>
        {locations.map(location => {
          const cities = [...new Set(inventory.filter(l => l.country === location.country && l.city).map(l => l.city!))].sort()
          const networks = new Map(inventory.filter(l => l.country === location.country && (!location.city || l.city === location.city) && l.asn).map(l => [l.asn!, l.network]))
          return <div key={location.key} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_1fr_1.4fr_auto]">
            <div className="space-y-1"><Label>国家 / 地区</Label><Select value={location.country} disabled={busy} onValueChange={country => updateLocation(location.key, { country, city: '', asn: 0 })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{countries.map(cc => <SelectItem key={cc} value={cc}>{countryLabel(cc)}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1"><Label>城市</Label><Select value={location.city || '__any'} disabled={busy} onValueChange={city => updateLocation(location.key, { city: city === '__any' ? '' : city, asn: 0 })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="__any">任意城市</SelectItem>{cities.map(city => <SelectItem key={city} value={city}>{city}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1"><Label>运营商 / ASN</Label><Select value={String(location.asn || '__any')} disabled={busy} onValueChange={asn => updateLocation(location.key, { asn: asn === '__any' ? 0 : Number(asn) })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="__any">任意网络</SelectItem>{[...networks].sort((a, b) => a[0] - b[0]).map(([asn, network]) => <SelectItem key={asn} value={String(asn)}>AS{asn} · {network || '未知网络'}</SelectItem>)}</SelectContent></Select></div>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setLocations(current => current.filter(l => l.key !== location.key))}>移除</Button>
          </div>
        })}
        {!countries.length && <p className="text-sm text-warning">当前没有可用探针。</p>}
        {duplicate && <p className="text-sm text-destructive" role="alert">探针地点和网络组合重复，请调整或移除。</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <div className="space-y-1 text-xs text-muted-foreground"><p>{locations.length} 个地点 · 每地 1 个探针 · 预计消耗 {locations.length} 次测试</p>
          <p>{options?.quota_available ? `当前额度剩余 ${options.quota_remaining ?? 0} / ${options.quota_limit ?? 0} 次` : '暂时无法获取剩余额度，实际以上游返回为准'}{options?.authenticated ? ' · 账号额度' : ' · 服务端匿名额度'}</p>
        </div>
        <div className="flex gap-2">
          {diagnostic.waiting && <Button variant="outline" onClick={diagnostic.stop}>停止等待</Button>}
          {!diagnostic.waiting && !diagnostic.submitting && diagnostic.task?.status === 'running' && <Button variant="outline" onClick={diagnostic.resume}>继续等待</Button>}
          <Button disabled={!canRun} onClick={() => void onRun()}>{diagnostic.submitting ? '提交中…' : diagnostic.waiting ? '测试中…' : '开始测试'}</Button>
        </div>
      </div>
      {quotaInsufficient && <p className="text-sm text-warning">剩余额度不足，请减少探针数量或稍后重试。</p>}
      {selectedNode && !selectedNode.advertise_host?.trim() && <p className="text-sm text-warning">此入口尚未配置公网地址，请先在入口节点页完善。</p>}
      {nodes.length === 0 && <p className="text-sm text-muted-foreground">没有已登记的入口服务器。</p>}
    </CardContent></Card>}
    {diagnostic.error && <div className="my-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive" role="alert">{diagnostic.error}（已有结果保留）</div>}
    {diagnostic.task && <div className="mt-6"><DiagnosticResults task={diagnostic.task} waiting={diagnostic.waiting} /></div>}
  </>
}
