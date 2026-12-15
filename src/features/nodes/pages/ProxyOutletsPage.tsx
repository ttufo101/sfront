// 出口节点（声明式）：端口是唯一主键，一个端口就是一条「客户端 → 中转 → 落地」链路。
// 编辑都在本地草稿里；点「预览变更」只做渲染 + dry-run + diff，确认前不写库、不建版本、不发批次。
// 确认发布后才落库 + 建 config_only 版本 + 发批次，随后轮询终态，最后单独上架新出口。
// 落地机下拉统一只显示 public_ip（node_id 过长会撑破容器），完整 ID 由 title 提供；选中值仍是 node_id。

import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, RefreshCw, Plus, Trash2, Eye, Rocket, Settings2, Pencil, Check, X, Network } from 'lucide-react'
import { XrpcError } from '@/lib/xrpc/types'
import { uuidV4 } from '@/lib/utils'
import type {
  ListProxyOutletsResponse,
  PreviewProxyChangeResponse,
  ProxyBatch,
  ProxyOutletSpec,
  ProxyRuntimeConfig,
} from '@/lib/xrpc/admin-contract'
import {
  getProxyRuntimeConfig,
  listProxyOutlets,
  previewProxyChange,
  publishProxyChange,
  setOutletListing,
  updateProxyRuntimeConfig,
} from '../api/outlets'
import { getDeployBatch } from '@/features/apps/api/apps'
import { PageHeader, StateBlock } from '@/components/common/PageHeader'
import { CopyableText } from '@/components/common/CopyableText'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'


// 统一简洁展示：只显示公网 IP，长度可控且天然唯一；完整 node_id 放在下拉项 title 里。
const landingLabel = (n: { node_id: string; public_ip: string }) => n.public_ip || n.node_id

type BatchState = { status: string; total: number; succeeded: number; failed: number; health: string }

// 草稿行使用稳定的本地 key（端口是主键但作为 React key 会在行排序时重挂载），
// 发送前由 toSpecs 统一剥离，不进入 RPC 请求。
type DraftOutlet = ProxyOutletSpec & { _key: string }

export function ProxyOutletsPage() {
  const [data, setData] = useState<ListProxyOutletsResponse | null>(null)
  const [runtime, setRuntime] = useState<ProxyRuntimeConfig | null>(null)
  const [draft, setDraft] = useState<DraftOutlet[]>([])
  const [loading, setLoading] = useState(true)
  const [banner, setBanner] = useState<string | null>(null)
  const [preview, setPreview] = useState<PreviewProxyChangeResponse | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [changeNote, setChangeNote] = useState('')
  const [reason, setReason] = useState('')
  const [batches, setBatches] = useState<ProxyBatch[]>([])
  const [batchStates, setBatchStates] = useState<Record<string, BatchState>>({})
  const [runtimeOpen, setRuntimeOpen] = useState(false)
  // 有未发布改动时，刷新会丢掉整个草稿（含改名/新增/删除），必须先确认。
  const [refreshConfirmOpen, setRefreshConfirmOpen] = useState(false)
  // 行内编辑：默认整行只读，点「编辑」才进入表单态。编辑过程走独立临时表单，
  // 不直接改 draft，取消时天然无损、也不会让「有未发布改动」徽标提前变红。
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<{
    node_id: string; region: string; sni: string; listing_status: string
  } | null>(null)

  // 新增出口的本地表单
  const [newPort, setNewPort] = useState('')
  const [newNode, setNewNode] = useState('')
  const [newRegion, setNewRegion] = useState('')
  const [newSni, setNewSni] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [list, rt] = await Promise.all([listProxyOutlets(), getProxyRuntimeConfig()])
      setData(list)
      setRuntime(rt.config)
      setDraft(
        (list.outlets ?? []).map((o) => ({
          port: o.port, node_id: o.node_id, region: o.region,
          sni: o.sni, listing_status: o.listing_status,
          _key: uuidV4(),
        })),
      )
      setEditingKey(null)
      setEditForm(null)
      setNewNode(list.landing_nodes?.[0]?.node_id ?? '')
      setBanner(null)
    } catch (e) {
      setBanner((e as XrpcError).message || '加载出口清单失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // 批次轮询：发布后每 3s 拉一次终态，全部结束自动停。
  useEffect(() => {
    if (batches.length === 0) return
    const allDone = batches.every((b) => {
      const s = batchStates[b.batch_id]?.status
      return s && s !== 'running' && s !== 'queued' && s !== 'unknown'
    })
    if (allDone) return
    const timer = window.setInterval(async () => {
      const next: Record<string, BatchState> = {}
      await Promise.all(
        batches.map(async (b) => {
          try {
            const res = await getDeployBatch(b.batch_id)
            const batch = res.batch
            const items = batch?.items ?? []
            const health = items.every((i) => i.health_result === 'passed') ? 'passed' : 'partial'
            next[b.batch_id] = {
              status: batch?.status ?? 'unknown',
              total: batch?.total ?? 0,
              succeeded: batch?.succeeded ?? 0,
              failed: batch?.failed ?? 0,
              health,
            }
          } catch {
            next[b.batch_id] = { status: 'unknown', total: 0, succeeded: 0, failed: 0, health: 'unknown' }
          }
        }),
      )
      setBatchStates((prev) => ({ ...prev, ...next }))
    }, 3000)
    return () => window.clearInterval(timer)
  }, [batches, batchStates])

  // 按 port 归一化后比较：草稿新增行追加在尾部、删行后顺序也会变，
  // 直接用顺序敏感的序列化比较会把「仅顺序不同」误判成有改动。
  const dirty = useMemo(() => {
    if (!data) return false
    const norm = (rows: ProxyOutletSpec[]) =>
      [...rows]
        .map((o) => `${o.port}|${o.node_id}|${o.region}|${o.sni}|${o.listing_status}`)
        .sort()
    return norm(data.outlets ?? []).join('\n') !== norm(draft).join('\n')
  }, [data, draft])

  // 草稿相对线上声明的增删统计：删行不会立即落库，必须让「待删除」在页面上可见，
  // 否则用户会以为点垃圾桶就已经删掉了（这正是 26020 JP:japan 反复「复活」的原因）。
  const basePorts = useMemo(() => new Set((data?.outlets ?? []).map((o) => o.port)), [data])
  const draftPorts = useMemo(() => new Set(draft.map((o) => o.port)), [draft])
  const removedPorts = useMemo(
    () => [...basePorts].filter((p) => !draftPorts.has(p)).sort((a, b) => a - b),
    [basePorts, draftPorts],
  )
  const addedCount = useMemo(
    () => draft.filter((o) => !basePorts.has(o.port)).length,
    [draft, basePorts],
  )

  const pool = useMemo(() => {
    if (!data) return [] as number[]
    const out: number[] = []
    for (let p = data.pool_start; p <= data.pool_end; p++) out.push(p)
    return out
  }, [data])

  // 是否真的会建配置批次，以服务端摘要为准：声明与「已发布配置」不一致才有批次。
  // 中转配置由「端口集合 + 每端口 node_id」决定：上下架不改规则（下架端口仍指向落地机），
  // 因此不建批次；只有端口增删或改归属落地机才会改摘要。
  // 不用「草稿 vs 声明」比较：上下架是直接写库的，写完两边就相等了，看不出配置是否落后。
  const willCreateBatch = useMemo(() => {
    if (!preview?.ok) return false
    if (!runtime) return true // 拿不到已发布摘要时按保守口径提示
    return (
      preview.relay_digest !== runtime.last_relay_digest ||
      preview.landing_digest !== runtime.last_landing_digest
    )
  }, [preview, runtime])

  const usedPorts = useMemo(() => new Set(draft.map((o) => o.port)), [draft])

  // 台账被软删后，历史声明可能仍指向该节点。把这类 node_id 兜底补进下拉并标注，
  // 否则 Select 匹配不到 item 会显示为空白，看起来像数据丢了。
  const nodeOptions = useMemo(() => {
    const list = [...(data?.landing_nodes ?? [])]
    const known = new Set(list.map((n) => n.node_id))
    for (const o of draft) {
      if (o.node_id && !known.has(o.node_id)) {
        list.push({ node_id: o.node_id, public_ip: '台账已删除', display_name: o.node_id })
        known.add(o.node_id)
      }
    }
    return list
  }, [data, draft])
  const freePorts = useMemo(() => pool.filter((p) => !usedPorts.has(p)), [pool, usedPorts])

  // 端口输入框默认带出当前最小空闲接入端口：少一次心算，也避免和已声明端口撞号。
  useEffect(() => {
    if (!newPort && freePorts.length > 0) setNewPort(String(freePorts[0]))
  }, [freePorts, newPort])
  const allTerminal = batches.length > 0 && batches.every((b) => {
    const s = batchStates[b.batch_id]?.status
    return s && s !== 'running' && s !== 'queued'
  })
  const allHealthy = batches.length > 0 && batches.every(
    (b) => batchStates[b.batch_id]?.status === 'succeeded' && batchStates[b.batch_id]?.health === 'passed',
  )

  const updateRow = (key: string, patch: Partial<ProxyOutletSpec>) =>
    setDraft((rows) => rows.map((r) => (r._key === key ? { ...r, ...patch } : r)))

  const nodeIpOf = (nodeId: string) =>
    nodeOptions.find((n) => n.node_id === nodeId)?.public_ip || nodeId

  const startEdit = (o: DraftOutlet) => {
    setEditingKey(o._key)
    setEditForm({ node_id: o.node_id, region: o.region, sni: o.sni, listing_status: o.listing_status })
  }

  const cancelEdit = () => {
    setEditingKey(null)
    setEditForm(null)
  }

  // 保存只写回本地草稿：先校验必填，再落到 draft，仍要「预览变更」→「确认发布」才写库。
  const saveEdit = (o: DraftOutlet) => {
    if (!editForm) return
    if (!editForm.region.trim()) return toast.error('展示名不能为空（客户端节点名）')
    if (!editForm.sni.trim()) return toast.error('SNI 不能为空')
    if (!editForm.node_id) return toast.error('请选择落地机')
    updateRow(o._key, {
      node_id: editForm.node_id,
      region: editForm.region.trim(),
      sni: editForm.sni.trim(),
      listing_status: editForm.listing_status,
    })
    cancelEdit()
  }

  // 删除是草稿动作，不落库：必须显式告知「还要预览 + 发布」，并且已上架的出口要额外提示影响。
  // 端口从声明里删掉后，该端口不再进中转规则表，由末尾 MATCH,REJECT 兜底，所以发布时会创建一个纯配置批次。
  const removeRow = (o: DraftOutlet) => {
    setDraft((rows) => rows.filter((r) => r._key !== o._key))
    toast.info(`端口 ${o.port}（${o.region}）已从草稿移除`, {
      description:
        o.listing_status === 'listed'
          ? '它当前是「已上架」，发布前客户端仍在用这条链路。需点「预览变更」→「确认发布」才会真正删除；直接刷新会还原。'
          : '需点「预览变更」→「确认发布」才会真正删除；直接刷新会还原。',
      duration: 8000,
    })
  }

  const addOutlet = () => {
    const port = Number(newPort)
    if (!Number.isInteger(port) || port < (data?.pool_start ?? 0) || port > (data?.pool_end ?? 0)) {
      toast.error(`端口必须在 ${data?.pool_start}-${data?.pool_end} 内`)
      return
    }
    const holder = draft.find((o) => o.port === port)
    if (holder) {
      toast.error(`接入端口 ${port} 已被「${holder.region}」占用`, {
        description:
          '接入端口在整条链路上全局唯一：中转侧每个端口只能有一条 IN-PORT 路由指向一台落地机。要给另一台落地机建链路，请换一个接入端口；落地侧端口由「运行参数」统一固定，不需要在这里填。',
        duration: 9000,
      })
      return
    }
    if (!newNode) return toast.error('请选择归属落地机')
    if (!newRegion.trim()) return toast.error('请填写展示名（如 SG:Singapore）')
    if (!newSni.trim()) return toast.error('请填写 SNI')
    setDraft((rows) => [
      ...rows,
      { port, node_id: newNode, region: newRegion.trim(), sni: newSni.trim(), listing_status: 'delisted', _key: uuidV4() },
    ])
    setNewPort('')
    setNewRegion('')
    setNewSni('')
  }

  // 发往后端前剥掉本地 _key：protojson 遇到未知字段会报错。
  const toSpecs = (): ProxyOutletSpec[] =>
    draft.map((r) => ({
      port: r.port, node_id: r.node_id, region: r.region,
      sni: r.sni, listing_status: r.listing_status,
    }))

  const doPreview = async () => {
    if (editingKey) {
      toast.error('有正在编辑的行，请先「保存」或「取消」')
      return
    }
    setPreviewing(true)
    setPreview(null)
    try {
      const res = await previewProxyChange({ outlets: toSpecs() })
      setPreview(res)
      setPreviewOpen(true)
      if (!res.ok) toast.error(res.errors?.[0] || 'dry-run 未通过')
    } catch (e) {
      toast.error((e as XrpcError).message || '预览失败')
    } finally {
      setPreviewing(false)
    }
  }

  const doPublish = async () => {
    if (!preview?.ok || !preview.digest) return
    if (!reason.trim()) return toast.error('请填写操作原因')
    setPublishing(true)
    try {
      const res = await publishProxyChange({
        outlets: toSpecs(),
        expected_digest: preview.digest,
        change_note: changeNote.trim(),
        client_request_id: uuidV4(),
        operation_reason: reason.trim(),
      })
      setBatches(res.batches ?? [])
      setBatchStates({})
      setPreviewOpen(false)
      setPreview(null)
      toast.success(
        res.batches?.length
          ? `已创建 ${res.batches.length} 个纯配置批次`
          : '声明已保存，客户端新订阅立即生效（本次无配置批次）',
      )
      await load()
    } catch (e) {
      toast.error((e as XrpcError).message || '发布失败')
    } finally {
      setPublishing(false)
    }
  }

  const toggleListing = async (o: ProxyOutletSpec) => {
    const next = o.listing_status === 'listed' ? 'delisted' : 'listed'
    try {
      await setOutletListing({ port: o.port, listing_status: next })
      toast.success(`端口 ${o.port} 已${next === 'listed' ? '上架' : '下架'}`, {
        description:
          next === 'listed'
            ? '新订阅立刻能看到；链路一直保留，老用户本来就在用，无需发布。'
            : '新订阅立刻看不到；已装客户端的老用户仍可继续用，链路不会断。要真正停用请删除这个端口。',
        duration: 9000,
      })
      await load()
    } catch (e) {
      toast.error((e as XrpcError).message || '操作失败')
    }
  }

  const saveRuntime = async (form: FormData) => {
    if (!runtime) return
    try {
      await updateProxyRuntimeConfig({
        port_pool_start: Number(form.get('pool_start')),
        port_pool_end: Number(form.get('pool_end')),
        landing_port: Number(form.get('landing_port')),
        landing_password: String(form.get('password') ?? ''),
        relay_base: String(form.get('relay_base') ?? ''),
        expected_revision: runtime.revision,
        client_request_id: uuidV4(),
        operation_reason: String(form.get('reason') ?? ''),
      })
      toast.success('运行参数已保存；下次变更会按新参数渲染')
      setRuntimeOpen(false)
      await load()
    } catch (e) {
      toast.error((e as XrpcError).message || '保存失败')
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="出口节点"
        description="一个接入端口就是一条「客户端 → 中转 → 落地」链路。接入端口全局唯一，落地端口全局固定；编辑只改本地草稿，预览 dry-run 通过后才可确认发布。"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setRuntimeOpen(true)} disabled={!runtime}>
              <Settings2 className="h-4 w-4" /> 运行参数
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => (dirty ? setRefreshConfirmOpen(true) : void load())}
              disabled={loading}
            >
              <RefreshCw className="h-4 w-4" /> 刷新
            </Button>
          </>
        }
      />

      {banner && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">{banner}</div>
      )}

      <PortPlaneGuide
        poolStart={data?.pool_start ?? 0}
        poolEnd={data?.pool_end ?? 0}
        landingPort={data?.landing_port ?? 0}
      />

      <ListingLifecycleGuide landingPort={data?.landing_port ?? 0} />

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="outline">端口池 {data?.pool_start}-{data?.pool_end}</Badge>
            <Badge variant="outline">已声明 {draft.length}</Badge>
            <Badge variant="outline">空闲 {freePorts.length}</Badge>
            <Badge variant={dirty ? 'warning' : 'secondary'}>{dirty ? '有未发布改动' : '与线上一致'}</Badge>
            {removedPorts.length > 0 && (
              <Badge variant="destructive">待删除 {removedPorts.length}</Badge>
            )}
            {addedCount > 0 && <Badge variant="warning">待新增 {addedCount}</Badge>}
            <span className="text-xs text-muted-foreground">落地固定端口 {data?.landing_port} · 明文口令不回传</span>
          </div>
          {removedPorts.length > 0 && (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              草稿里已移除端口 {removedPorts.join('、')}，但<strong>尚未发布</strong>——线上声明仍在，刷新或离开页面会还原。
              需点「预览变更」并「确认发布」才会真正删除；发布后这些端口会从中转规则表里移除，落到末尾兜底规则上被拒绝，并创建一个纯配置批次。
            </div>
          )}
          <div className="flex flex-wrap items-end gap-2 border-t pt-3">
            <div className="w-[110px] space-y-1">
              <Label className="text-xs" title="客户端实际连接的端口，必须在端口池内且全局唯一">
                接入端口
              </Label>
              <Input className="h-8" placeholder={String(freePorts[0] ?? '')} value={newPort} onChange={(e) => setNewPort(e.target.value)} />
            </div>
            <div className="w-[210px] space-y-1">
              <Label className="text-xs">归属落地机（IP）</Label>
              <Select value={newNode} onValueChange={setNewNode}>
                <SelectTrigger className="h-8 w-full"><SelectValue className="min-w-0 truncate" placeholder="选择落地机" /></SelectTrigger>
                <SelectContent>
                  {(data?.landing_nodes ?? []).map((n) => (
                    <SelectItem key={n.node_id} value={n.node_id} title={`${n.node_id} · ${n.public_ip}`}>
                      {landingLabel(n)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-[180px] space-y-1">
              <Label className="text-xs">展示名</Label>
              <Input className="h-8" placeholder="SG:Singapore" value={newRegion} onChange={(e) => setNewRegion(e.target.value)} />
            </div>
            <div className="w-[220px] space-y-1">
              <Label className="text-xs">SNI</Label>
              <Input className="h-8" placeholder="www.example.com" value={newSni} onChange={(e) => setNewSni(e.target.value)} />
            </div>
            <Button size="sm" variant="outline" onClick={addOutlet}><Plus className="h-4 w-4" /> 加入草稿</Button>
            <span className="text-xs text-muted-foreground">
              新增默认「已下架」：先发布写入声明（此时中转规则已就位），再上架才对 C 端可见；上架后立刻可用，不需要再发布。
            </span>
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t pt-3">
            <Button variant="outline" onClick={() => void doPreview()} disabled={previewing || loading}>
              {previewing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
              预览变更（dry-run + diff）
            </Button>
            <Button variant="outline" onClick={() => {
              setDraft((data?.outlets ?? []).map((o) => ({
                port: o.port, node_id: o.node_id, region: o.region, sni: o.sni, listing_status: o.listing_status,
                _key: uuidV4(),
              })))
              setEditingKey(null)
              setEditForm(null)
            }} disabled={!dirty}>
              放弃草稿
            </Button>
            <span className="text-xs text-muted-foreground">
              预览只做内存渲染，不写库、不建版本、不发批次。
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <div className="border-b px-4 py-2 text-xs text-muted-foreground">
            默认整行只读，点行内<strong>「编辑」</strong>修改展示名 / 落地机 / SNI / 状态，「保存」后写入<strong>本地草稿</strong>。
            <strong>接入端口</strong>是客户端连中转时用的链路编号，全局唯一，改它等价于删一条再建一条；
            <strong>落地端口</strong>是中转连落地机时用的端口，由「运行参数」全局固定（当前 {data?.landing_port ?? '—'}），
            所有落地机共用同一个值，<strong>不随单条出口变化，也永远不会冲突</strong>。
            草稿必须点「预览变更」→「确认发布」才写库；<strong>上下架 / 展示名 / SNI 都不创建配置批次</strong>（只影响订阅可见性），
            只有<strong>端口增删</strong>或<strong>改归属落地机</strong>才重渲染中转并建批次。
            配置批次走<strong>热重载</strong>——只让进程重新读配置，不重启进程、已连接的客户端不会掉线。
            <strong>下架只隐藏、不断链</strong>，真正停用请删除该端口。
          </div>
          {loading ? (
            <StateBlock title="正在加载出口声明" />
          ) : draft.length === 0 ? (
            <StateBlock title="暂无出口声明" description="从端口池里新增一个出口开始。" />
          ) : (
            <div className="overflow-x-auto">
              <Table className="table-fixed min-w-[900px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[80px]">接入端口</TableHead>
                    <TableHead className="w-[80px]">落地端口</TableHead>
                    <TableHead className="w-[200px]">展示名（客户端节点名）</TableHead>
                    <TableHead className="w-[150px]">落地机 IP</TableHead>
                    <TableHead className="w-[180px]">SNI</TableHead>
                    <TableHead className="w-[80px]">状态</TableHead>
                    <TableHead className="w-[150px]">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...draft].sort((a, b) => a.port - b.port).map((o) => {
                    const editing = editingKey === o._key
                    return (
                      <TableRow key={o._key} className={editing ? 'bg-muted/40' : undefined}>
                        <TableCell className="font-mono text-xs font-medium">{o.port}</TableCell>
                        <TableCell
                          className="font-mono text-xs text-muted-foreground"
                          title="落地机 hysteria2 实际监听的端口，由「运行参数 → 落地端口」全局固定，所有落地机共用同一个值"
                        >
                          {data?.landing_port ?? '—'}
                        </TableCell>
                        {editing && editForm ? (
                          <>
                            <TableCell>
                              <Input
                                className="h-8"
                                value={editForm.region}
                                placeholder="US:United States"
                                onChange={(e) => setEditForm({ ...editForm, region: e.target.value })}
                              />
                            </TableCell>
                            <TableCell>
                              <Select value={editForm.node_id} onValueChange={(v) => setEditForm({ ...editForm, node_id: v })}>
                                <SelectTrigger className="h-8 w-full min-w-0"><SelectValue className="min-w-0 truncate" /></SelectTrigger>
                                <SelectContent>
                                  {nodeOptions.map((n) => (
                                    <SelectItem key={n.node_id} value={n.node_id} title={`${n.node_id} · ${n.public_ip}`}>
                                      {landingLabel(n)}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell>
                              <Input
                                className="h-8"
                                value={editForm.sni}
                                placeholder="www.example.com"
                                onChange={(e) => setEditForm({ ...editForm, sni: e.target.value })}
                              />
                            </TableCell>
                            <TableCell>
                              <Select
                                value={editForm.listing_status}
                                onValueChange={(v) => setEditForm({ ...editForm, listing_status: v })}
                              >
                                <SelectTrigger className="h-8 w-full"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="listed">已上架</SelectItem>
                                  <SelectItem value="delisted">已下架</SelectItem>
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell>
                              <div className="flex gap-1">
                                <Button size="sm" onClick={() => saveEdit(o)}>
                                  <Check className="h-3.5 w-3.5" /> 保存
                                </Button>
                                <Button size="sm" variant="ghost" onClick={cancelEdit}>
                                  <X className="h-3.5 w-3.5" /> 取消
                                </Button>
                              </div>
                            </TableCell>
                          </>
                        ) : (
                          <>
                            <TableCell className="truncate" title={o.region}>{o.region}</TableCell>
                            <TableCell className="max-w-[180px] text-xs" title={o.node_id}>
                              <CopyableText value={nodeIpOf(o.node_id)} label="落地 IP " />
                            </TableCell>
                            <TableCell className="truncate font-mono text-xs" title={o.sni}>{o.sni}</TableCell>
                            <TableCell>
                              <Badge variant={o.listing_status === 'listed' ? 'success' : 'secondary'} className="whitespace-nowrap">
                                {o.listing_status === 'listed' ? '已上架' : '已下架'}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <div className="flex gap-1">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={editingKey !== null}
                                  onClick={() => startEdit(o)}
                                  title="编辑展示名 / 落地机 / SNI / 状态（保存后仍是草稿，需发布才写库）"
                                >
                                  <Pencil className="h-3.5 w-3.5" /> 编辑
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  title={dirty
                                    ? '草稿有未发布改动：先发布或放弃草稿，再用这个开关'
                                    : o.listing_status === 'listed'
                                      ? '下架 = 只停止对外展示：新订阅看不到，老用户仍可继续用（链路保留），不会建批次'
                                      : '上架 = 恢复对外展示：新订阅立刻可见，链路本来就通，不会建批次'}
                                  onClick={() => void toggleListing(o)}
                                  disabled={dirty || editingKey !== null}
                                >
                                  {o.listing_status === 'listed' ? '下架' : '上架'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  title="从草稿移除（需预览 + 发布才真正删除）"
                                  disabled={editingKey !== null}
                                  onClick={() => removeRow(o)}
                                >
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                              </div>
                            </TableCell>
                          </>
                        )}
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {batches.length > 0 && (
        <Card>
          <CardContent className="space-y-2 pt-4">
            <div className="text-sm font-medium">本次发布批次</div>
            {batches.map((b) => {
              const s = batchStates[b.batch_id]
              return (
                <div key={b.batch_id} className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono">{b.app_key} {b.version_label}</span>
                  <span className="font-mono text-muted-foreground">{b.batch_id}</span>
                  <Badge variant={s?.status === 'succeeded' ? 'success' : s?.status === 'failed' ? 'destructive' : 'secondary'}>
                    {s?.status ?? '查询中'}
                  </Badge>
                  <span className="text-muted-foreground">
                    {s ? `${s.succeeded}/${s.total} 成功 · 失败 ${s.failed} · 健康检查 ${s.health}` : ''}
                  </span>
                </div>
              )
            })}
            {allTerminal && (
              <p className={`text-xs ${allHealthy ? 'text-emerald-600' : 'text-destructive'}`}>
                {allHealthy
                  ? '全部批次成功且健康检查通过。新增出口默认下架，确认无异常后可在上表逐个「上架」。'
                  : '存在未成功批次，请先到发布中心查看任务详情或回滚上一版，不要上架新出口。'}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* diff 预览：唯一的人工确认点 */}
      <Dialog open={previewOpen} onOpenChange={(v) => !v && setPreviewOpen(false)}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>变更预览（确认后才写库并发批次）</DialogTitle>
            <DialogDescription>
              {preview?.ok
                ? `dry-run 通过 · digest ${preview.digest.slice(0, 16)}… · 三份配置已生成`
                : 'dry-run 未通过，发布已禁用'}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] space-y-3 overflow-y-auto">
            {preview?.errors?.length ? (
              <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
                {preview.errors.map((e, i) => <div key={i}>{e}</div>)}
              </div>
            ) : null}
            {preview?.ok && !willCreateBatch && (
              <div className="rounded-md border border-emerald-500/40 bg-emerald-500/5 p-3 text-xs">
                本次只涉及展示名 / SNI / 上下架状态（或声明无变化），中转与落地配置摘要不变：<strong>不会创建配置批次</strong>。
                下架只是让新订阅看不到，<strong>老用户的链路仍然保留</strong>；要断链请删除该端口。
              </div>
            )}
            {preview?.ok && willCreateBatch && (
              <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                本次涉及端口增删或归属落地机变更，中转配置会重新渲染；确认发布后将创建纯配置批次并下发到全部中继。
                <strong>被删除的端口会从规则表里移除</strong>（不再写任何一行，命中末尾 <span className="font-mono">MATCH,REJECT</span>），
                发布后持旧订阅的客户端立即连不上——这是唯一会断链的动作。
              </div>
            )}
            <div>
              <Label className="text-xs">声明差异（+ 新增 / - 删除 / ~ 修改）</Label>
              <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">{preview?.diff || '（无变化）'}</pre>
            </div>
            <div>
              <Label className="text-xs">中转 mihomo 配置（渲染产物）</Label>
              <pre className="mt-1 max-h-52 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">{preview?.relay_config}</pre>
            </div>
            <div>
              <Label className="text-xs">落地 hysteria 配置</Label>
              <pre className="mt-1 max-h-28 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">{preview?.landing_config}</pre>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">变更说明</Label>
                <Input value={changeNote} onChange={(e) => setChangeNote(e.target.value)} placeholder="如：新增 26025 出口" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">操作原因 <span className="text-destructive">*</span></Label>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="必填，写入审计" />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreviewOpen(false)}>返回修改</Button>
            <Button onClick={() => void doPublish()} disabled={!preview?.ok || publishing || !reason.trim()}>
              {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
              确认发布
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 有未发布改动时的刷新保护：草稿是唯一待发布内容，刷新即丢弃 */}
      <Dialog open={refreshConfirmOpen} onOpenChange={(v) => !v && setRefreshConfirmOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>刷新会丢弃未发布的改动</DialogTitle>
            <DialogDescription>
              当前草稿与线上声明不一致
              {removedPorts.length > 0 && `（待删除 ${removedPorts.join('、')}）`}
              {addedCount > 0 && `（待新增 ${addedCount} 条）`}
              。刷新会重新从服务端加载声明，这些改动全部丢失。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRefreshConfirmOpen(false)}>返回继续编辑</Button>
            <Button
              variant="destructive"
              onClick={() => {
                setRefreshConfirmOpen(false)
                void load()
              }}
            >
              丢弃改动并刷新
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 运行参数 */}
      <Dialog open={runtimeOpen} onOpenChange={(v) => !v && setRuntimeOpen(false)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>出口渲染运行参数</DialogTitle>
            <DialogDescription>端口池、落地固定端口、共享口令与中转基础模板。修改后下一次变更按新参数渲染。</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => { e.preventDefault(); void saveRuntime(new FormData(e.currentTarget)) }}
            className="space-y-3"
          >
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1"><Label className="text-xs">端口池起</Label><Input name="pool_start" defaultValue={runtime?.port_pool_start} /></div>
              <div className="space-y-1"><Label className="text-xs">端口池止</Label><Input name="pool_end" defaultValue={runtime?.port_pool_end} /></div>
              <div className="space-y-1"><Label className="text-xs">落地端口</Label><Input name="landing_port" defaultValue={runtime?.landing_port} /></div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">落地共享口令（留空保持不变；当前{runtime?.landing_password_set ? '已设置' : '未设置'}）</Label>
              <Input name="password" type="password" placeholder="留空 = 不修改" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">中转基础模板（静态段，勿写 proxies / listeners / rules）</Label>
              <Textarea name="relay_base" defaultValue={runtime?.relay_base} className="h-40 font-mono text-xs" spellCheck={false} />
            </div>
            <div className="space-y-1"><Label className="text-xs">操作原因 <span className="text-destructive">*</span></Label><Input name="reason" placeholder="必填" /></div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRuntimeOpen(false)}>取消</Button>
              <Button type="submit">保存</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// 端口规范：把「哪一层端口唯一、哪一层可以重复」直接写在页面上。
// 出口行里填的是接入端口（客户端实际连接的端口），它必须全局唯一；
// 落地端口是每台落地机本地的监听端口，由「运行参数」统一固定，天然可以在多台机器上相同。
// 上下架与删除的语义：这三个动作容易被当成同义词，实际是三个强度完全不同的操作。
// 「下架」只停止对外展示、链路保留（给存量用户过渡期）；「删除」才是唯一断链动作。
// 这段说明直接摊在页面上，避免再出现「下架了为什么还能连」的疑问。
function ListingLifecycleGuide({ landingPort }: { landingPort: number }) {
  return (
    <details className="rounded-lg border bg-muted/30 [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-medium">
        <Eye className="h-4 w-4 text-primary" />
        状态语义：下架 ≠ 停用，删除才是清理。三者生效时机不同
      </summary>
      <div className="space-y-3 border-t px-3 py-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[190px]">动作</TableHead>
              <TableHead className="w-[150px]">新订阅（C 端）</TableHead>
              <TableHead className="w-[190px]">已装客户端的老用户</TableHead>
              <TableHead>中转规则 / 是否建批次</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell className="text-xs font-medium">
                上架<br />
                <span className="font-mono text-[11px] text-muted-foreground">SetOutletListing</span>
              </TableCell>
              <TableCell className="text-xs text-emerald-600">立刻可见</TableCell>
              <TableCell className="text-xs">不受影响（链路本来就通）</TableCell>
              <TableCell className="text-xs">
                不变，仍指向落地机<br />
                <span className="text-muted-foreground">不建批次</span>
              </TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="text-xs font-medium">
                下架<br />
                <span className="font-mono text-[11px] text-muted-foreground">SetOutletListing</span>
              </TableCell>
              <TableCell className="text-xs text-amber-600">立刻看不到</TableCell>
              <TableCell className="text-xs">
                <strong>仍可继续用</strong>（链路保留，直到删除）
              </TableCell>
              <TableCell className="text-xs">
                不变，仍转发到落地机<br />
                <span className="text-muted-foreground">不建批次</span>
              </TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="text-xs font-medium">
                删除<br />
                <span className="font-mono text-[11px] text-muted-foreground">草稿删行 → 预览 → 发布</span>
              </TableCell>
              <TableCell className="text-xs text-destructive">看不到</TableCell>
              <TableCell className="text-xs text-destructive">发布后立刻连不上（命中兜底 REJECT）</TableCell>
              <TableCell className="text-xs">
                该端口<strong>从规则表里移除</strong>（不再写行）<br />
                <span className="text-muted-foreground">由末尾 MATCH,REJECT 兜底拒绝</span><br />
                <span className="text-muted-foreground">建纯配置批次，下发全部中继</span>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>

        <div className="space-y-1 text-xs text-muted-foreground">
          <p>
            <strong className="text-foreground">标准生命周期：</strong>
            新增（默认下架）→ 预览 + 发布 → 上架 → 运营 → 下架（等存量用户自然退去）→ 删除 → 预览 + 发布。
            <strong className="text-foreground">「下架 → 删除」之间留一段观察期是刻意的</strong>，不是流程冗余。
          </p>
          <p>
            <strong className="text-foreground">为什么下架不断链：</strong>
            客户端把订阅配置存在本地，服务端没有推送通道去改它。下架只让新订阅不再出现该节点，
            老用户的配置里仍留着这条链路——如果下架即断，等于让所有存量用户在无提示的情况下掉线。
            因此「下架」定位为<strong className="text-foreground">暂停对外展示</strong>，「停用」必须走删除。
          </p>
          <p>
            <strong className="text-foreground">生效时机为什么不一样：</strong>
            上下架只写数据库一列，订阅由 <span className="font-mono">GetLinks</span> 每次请求现渲染（无缓存、无 revision），
            所以服务端是<strong>立刻</strong>生效，但「用户什么时候看到」取决于客户端何时刷新订阅；
            删除要重新渲染中转配置并发批次到全部中继，是一个<strong className="text-foreground">精确时刻</strong>，
            该端口会从规则表里整行消失，落到末尾 <span className="font-mono">MATCH,REJECT</span>（连接被拒，不是超时）。
          </p>
          <p>
            <strong className="text-foreground">规则表只写已声明的端口：</strong>
            中转规则是「已分配出口各一行 + 末尾一条兜底」，不再为池内每个空闲端口写 <span className="font-mono">REJECT</span> 占位。
            所以新增 / 删除出口就是这一行出现或消失，动作和结果一一对应，不会留下一堆拒绝规则干扰排查。
            兜底刻意用 <span className="font-mono">REJECT</span> 而不是 <span className="font-mono">DIRECT</span>：
            中转机只做端口转发，任何没被声明的入端口都必须拒绝，否则会成为开放直连出口。
          </p>
          <p>
            <strong className="text-foreground">落地端口 {landingPort || '—'} 与这件事无关：</strong>
            上下架与删除只影响接入端口所在的那条 <span className="font-mono">IN-PORT</span> 路由，
            所有落地机始终监听同一个 {landingPort || '—'} 端口，不会被单个出口的增删改动。
          </p>
          <p>
            <strong className="text-foreground">删除前请自查：</strong>
            ① 该端口已下架并观察足够久；② 确认没有存量用户还在连（可看中转连接数 / 流量）；
            ③ 删除后端口归还池子，未来可重新分配给别的落地机，但历史日志里的旧端口号不会自动对应回新用途。
          </p>
        </div>
      </div>
    </details>
  )
}

function PortPlaneGuide({
  poolStart,
  poolEnd,
  landingPort,
}: {
  poolStart: number
  poolEnd: number
  landingPort: number
}) {
  return (
    <details className="rounded-lg border bg-muted/30 [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-medium">
        <Network className="h-4 w-4 text-primary" />
        端口使用规范：接入端口 / 落地端口 / 管理面，三层各管一段
      </summary>
      <div className="space-y-3 border-t px-3 py-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[150px]">平面</TableHead>
              <TableHead className="w-[210px]">端口</TableHead>
              <TableHead className="w-[240px]">作用域</TableHead>
              <TableHead>能否跨机复用</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell className="text-xs font-medium">接入端口<br /><span className="text-muted-foreground">客户端 → 中转 anytls</span></TableCell>
              <TableCell className="font-mono text-xs">{poolStart}–{poolEnd} 中的单个端口</TableCell>
              <TableCell className="text-xs">全局唯一：所有中转渲染同一份配置</TableCell>
              <TableCell className="text-xs text-destructive">否，一个端口只能对应一条链路</TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="text-xs font-medium">落地端口<br /><span className="text-muted-foreground">中转 → 落地 hysteria2</span></TableCell>
              <TableCell className="font-mono text-xs">{landingPort || '—'}</TableCell>
              <TableCell className="text-xs">每台落地机本地监听，全局固定同一值</TableCell>
              <TableCell className="text-xs text-emerald-600">是，所有落地机天然相同</TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="text-xs font-medium">管理面<br /><span className="text-muted-foreground">SSH / 网关 / 文件</span></TableCell>
              <TableCell className="font-mono text-xs">各机自定义</TableCell>
              <TableCell className="text-xs">每台机器独立</TableCell>
              <TableCell className="text-xs text-emerald-600">是</TableCell>
            </TableRow>
          </TableBody>
        </Table>

        <div className="space-y-1 text-xs text-muted-foreground">
          <p>
            <strong className="text-foreground">为什么接入端口必须唯一：</strong>
            中转侧渲染出来的是一张 <span className="font-mono">IN-PORT,&lt;端口&gt;,&lt;落地 outbound&gt;</span> 规则表，
            同一个端口只能出现一次。两个出口抢同一个端口，客户端连到该端口时无法判定该走哪台落地机，
            后写的那条会直接覆盖前一条——所以这里按全局校验，不是按落地机校验。
          </p>
          <p>
            <strong className="text-foreground">为什么落地端口不在这里填：</strong>
            中转对每台落地机都用同一个 <span className="font-mono">landing_port</span> 建 hysteria2 出站，
            落地侧的 <span className="font-mono">listen</span> 也统一是该值。它属于「运行参数」这一层，
            改一次对所有落地机同时生效，因此不存在「这台机器 26019、那台 26022」的配置。
          </p>
          <p>
            <strong className="text-foreground">多台落地机怎么规划：</strong>
            把 {poolEnd - poolStart + 1} 个接入端口按落地机分段（例如每台 20 个），段位写进节点台账备注，
            之后只在本机段内取号；{landingPort ? `${landingPort} 本身是落地端口，建议不要拿来当接入端口` : '落地端口建议不要拿来当接入端口'}，
            否则日志与抓包里两种 26019 会互相干扰。
          </p>
        </div>
      </div>
    </details>
  )
}
