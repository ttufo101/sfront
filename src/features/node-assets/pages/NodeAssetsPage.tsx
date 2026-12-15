// 服务器台账 tab（统一「节点管理」/nodes?tab=assets 下）：中转/落地机器主数据 + 带外公钥纳管 + 白名单批量 SSH 操作。
// 上下架不在此页：出口节点按端口在「出口节点」tab 操作，中转下架在「入口节点」tab 改 scheduling_status。
// 台账零凭据：不录入密码、不上传私钥；deployer 用带外预置的公钥连接，主机指纹人工确认后固定。
// 删除闸门与 admin.DeleteNodeAsset 同源：落地机名下 t_proxy_outlet 声明行数=0、中转 scheduling_status=isolated，
// 且该中转机不能有任何固定分配用户（严格固定 + 允许回退的松散固定，一律先迁移）。
// 注意「出口下架」只改 listing_status、声明行仍在，不等于可以删台账；删干净须走出口页草稿删行 → 预览 → 发布。
// 删除是软删：t_node_asset 标记 deleted_at 供历史页留档，活跃依赖（接入/固定分配）事务内硬删，出口表不动。
// 依赖数据任一拉取失败时 gateReady=false，所有删除按钮统一收紧置灰，避免误判为「无出口」。
// 本期不采集资源指标，CPU/内存等监控数据后续从外部系统读取。

import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Copy, KeyRound, Loader2, Pencil, Plus, RefreshCw, ShieldCheck, Terminal, Trash2, Wifi } from 'lucide-react'
import { Link } from 'react-router-dom'
import { XrpcError } from '@/lib/xrpc/types'
import type { GetPublicKeyResponse, NodeAsset, NodeDiagnosticTools } from '@/lib/xrpc/deployer-contract'
import {
  getPublicKey,
  listNodeAssets,
  testConnection,
} from '../api/assets'
import { copyText } from '@/lib/clipboard'
import { CopyableText } from '@/components/common/CopyableText'
import { listDataPlaneNodes } from '@/features/data-plane-nodes/api/nodes'
import { deleteNodeAsset } from '@/features/nodes/api/servers'
import { listProxyOutlets } from '@/features/nodes/api/outlets'
import { PageHeader, StateBlock } from '@/components/common/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { NodeFormDialog } from '../components/NodeFormDialog'
import { DiagnosticToolsPanel } from '../components/DiagnosticToolsPanel'
import { BootstrapDialog } from '../components/BootstrapDialog'
import { OperationPanel } from '../components/OperationPanel'

interface AppliedFilter {
  node_type: string
  keyword: string
}

const EMPTY_FILTER: AppliedFilter = { node_type: '', keyword: '' }
const REFRESH_INTERVAL_MS = 30_000

function authVariant(status: string): 'success' | 'warning' | 'destructive' | 'secondary' {
  switch (status) {
    case 'ready':
      return 'success'
    case 'failed':
      return 'destructive'
    case 'pending':
      return 'warning'
    default:
      return 'secondary'
  }
}

const AUTH_LABEL: Record<string, string> = {
  ready: '已纳管',
  pending: '待纳管',
  failed: '验证失败',
}

export function NodeAssetsPage() {
  const [nodes, setNodes] = useState<NodeAsset[]>([])
  const [loading, setLoading] = useState(true)
  const [banner, setBanner] = useState<string | null>(null)

  const [publicKey, setPublicKey] = useState<GetPublicKeyResponse | null>(null)
  const [pkError, setPkError] = useState<string | null>(null)

  const [typeDraft, setTypeDraft] = useState('all')
  const [keywordDraft, setKeywordDraft] = useState('')
  const [applied, setApplied] = useState<AppliedFilter>(EMPTY_FILTER)

  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [formOpen, setFormOpen] = useState(false)
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create')
  const [formNode, setFormNode] = useState<NodeAsset | null>(null)
  const [bootstrapNode, setBootstrapNode] = useState<NodeAsset | null>(null)
  const [toolCheck, setToolCheck] = useState<{ nodeId: string; tools?: NodeDiagnosticTools } | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  // 中转「下架接入」写在 t_dataplane_node.scheduling_status（台账 relay 永远 listed），单独拉取用于删除闸门。
  const [relayScheduling, setRelayScheduling] = useState<Record<string, string>>({})
  // 后端删除闸门按「该 node_id 名下 t_proxy_outlet 行数」判定，这里同源缓存每台落地机的声明条数。
  const [outletCounts, setOutletCounts] = useState<Record<string, number>>({})
  // 三个依赖接口全部成功才允许判定闸门；任一失败统一收紧，避免接口异常时误放开删除。
  const [gateReady, setGateReady] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<NodeAsset | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [blockedUids, setBlockedUids] = useState<string[] | null>(null)

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      try {
        const [res, relayRes, outletRes] = await Promise.all([
          listNodeAssets(applied),
          listDataPlaneNodes().catch(() => null),
          listProxyOutlets().catch(() => null),
        ])
        setNodes(res.nodes ?? [])
        if (relayRes && outletRes) {
          const map: Record<string, string> = {}
          for (const n of relayRes.nodes ?? []) map[n.node_id] = n.scheduling_status
          setRelayScheduling(map)
          const counts: Record<string, number> = {}
          for (const o of outletRes.outlets ?? []) {
            counts[o.node_id] = (counts[o.node_id] ?? 0) + 1
          }
          setOutletCounts(counts)
          setGateReady(true)
        } else {
          // 任何一项依赖数据拉取失败，删除条件无法确认 → 全部置灰。
          setGateReady(false)
        }
        setBanner(null)
      } catch (e) {
        // 静默刷新失败保留最后一次成功数据，只做非阻塞顶部提示。
        setBanner((e as XrpcError).message || '加载节点清单失败')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [applied],
  )

  const loadPublicKey = useCallback(async () => {
    try {
      const res = await getPublicKey()
      setPublicKey(res)
      setPkError(null)
    } catch (e) {
      setPkError((e as XrpcError).message || '读取 deployer 公钥失败（密钥可能尚未导入）')
    }
  }, [])

  useEffect(() => {
    void load(false)
  }, [load])

  useEffect(() => {
    void loadPublicKey()
  }, [loadPublicKey])

  // 30 秒静默刷新：纳管确认、测试连接由其他管理员触发时也能看到状态变化。
  useEffect(() => {
    const timer = window.setInterval(() => void load(true), REFRESH_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [load])

  const selectedNodes = useMemo(
    () => nodes.filter((n) => selectedIds.includes(n.node_id)),
    [nodes, selectedIds],
  )
  const allSelected = nodes.length > 0 && nodes.every((n) => selectedIds.includes(n.node_id))

  // 删除闸门与 admin.DeleteNodeAsset 同源：落地看出口声明行数=0，中转看 isolated。
  // 出口「下架」只改 listing_status、声明行仍在，所以不能用「是否还有 listed 出口」判断。
  const canDelete = (n: NodeAsset) =>
    gateReady &&
    (n.node_type === 'relay'
      ? relayScheduling[n.node_id] === 'isolated'
      : (outletCounts[n.node_id] ?? 0) === 0)

  const deleteHint = (n: NodeAsset) => {
    if (!gateReady) return '删除条件暂时无法确认（依赖数据加载失败），请刷新页面重试'
    if (canDelete(n)) return '删除该服务器（不可恢复）'
    if (n.node_type === 'relay') return '请先在「入口节点」下架接入，并迁移全部固定分配用户，再删除'
    const count = outletCounts[n.node_id] ?? 0
    return `该机名下还有 ${count} 条出口声明，请先在「出口节点」删行并发布（草稿删行 → 预览 → 发布），再删除`
  }

  // 置灰原因必须直接可见：只放 title 时用户看到的是一个不可点的按钮，不知道卡在哪。
  const blockReason = (n: NodeAsset): { text: string; to?: string; label?: string } | null => {
    if (canDelete(n)) return null
    if (!gateReady) return { text: '依赖数据加载失败，无法判定删除条件' }
    if (n.node_type === 'relay') {
      const isolated = relayScheduling[n.node_id] === 'isolated'
      return {
        text: isolated ? '仍有固定分配用户未迁移' : '未下架接入',
        to: '/nodes?tab=relay',
        label: '去入口节点',
      }
    }
    const count = outletCounts[n.node_id] ?? 0
    return {
      text: `还有 ${count} 条出口声明（下架不等于删除）`,
      to: '/nodes?tab=outlets',
      label: '去出口节点',
    }
  }

  const onDeleteConfirm = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      const res = await deleteNodeAsset({ node_id: deleteTarget.node_id })
      if (res.blocked_uids?.length) {
        setBlockedUids(res.blocked_uids)
        setDeleteTarget(null)
        return
      }
      // 出口声明在发布阶段已删净，deleted_outlets 恒为 0，不再展示以免误导。
      toast.success(
        `已删除 ${deleteTarget.node_id}，主数据已留档至「历史服务器」` +
          (res.deleted_assignments ? `（清理固定分配 ${res.deleted_assignments} 条）` : ''),
      )
      setSelectedIds((ids) => ids.filter((id) => id !== deleteTarget.node_id))
      setDeleteTarget(null)
      await load(true)
    } catch (e) {
      toast.error((e as XrpcError).message || '删除失败（请先在所属 tab 清理依赖，再删除）')
    } finally {
      setDeleting(false)
    }
  }

  const onSearch = () => {
    setApplied({
      node_type: typeDraft === 'all' ? '' : typeDraft,
      keyword: keywordDraft.trim(),
    })
    setSelectedIds([])
  }

  const onReset = () => {
    setTypeDraft('all')
    setKeywordDraft('')
    setApplied(EMPTY_FILTER)
    setSelectedIds([])
  }

  const openCreate = () => {
    setFormMode('create')
    setFormNode(null)
    setFormOpen(true)
  }

  const openEdit = (n: NodeAsset) => {
    setFormMode('edit')
    setFormNode(n)
    setFormOpen(true)
  }

  const onTest = async (n: NodeAsset) => {
    setTestingId(n.node_id)
    try {
      const res = await testConnection({ node_id: n.node_id })
      if (res.connected) { toast.success(`${n.node_id}：公钥连接正常`); setToolCheck({ nodeId: n.node_id, tools: res.diagnostic_tools }) }
      else toast.error(`${n.node_id}：连接失败 - ${res.message}`)
      await load(true)
    } catch (e) {
      toast.error((e as XrpcError).message || '测试连接失败')
    } finally {
      setTestingId(null)
    }
  }

  return (
    <div>
      <PageHeader
        title="节点运维台"
        description="入口 / 出口节点台账、带外公钥纳管与白名单批量运维操作；出口服务器需先删净出口声明、入口需先下架接入，才能删除台账。"
        actions={
          <>
            <Button variant="outline" onClick={() => void load(false)} disabled={loading}>
              <RefreshCw className="h-4 w-4" />
              刷新
            </Button>
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              录入节点
            </Button>
          </>
        }
      />

      {banner && (
        <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {banner}
        </div>
      )}

      {/* deployer 认证公钥：只读展示，供带外预置使用；接口永不返回私钥。 */}
      <Card className="mb-6">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-primary" />
            Deployer 认证公钥
            {publicKey && <Badge variant="secondary">key_version {publicKey.key_version}</Badge>}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {pkError ? (
            <p className="text-sm text-destructive">{pkError}</p>
          ) : publicKey ? (
            <>
              <div className="flex items-start gap-2">
                <Textarea readOnly rows={2} className="font-mono text-xs" value={publicKey.public_key} />
                <Button variant="outline" size="sm" onClick={() => void copyText(publicKey.public_key)}>
                  <Copy className="h-4 w-4" />
                  复制
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                该公钥需带外写入每台目标节点对应 SSH 用户的 authorized_keys（可在下方「纳管」中一键生成命令）。
                私钥由管理员用 ssh-keygen 生成后导入 deployer，AES-256-GCM 加密落库，绝不下发到浏览器。
              </p>
              <DeployerAccountGuide pubkey={publicKey.public_key} />
            </>
          ) : (
            <Skeleton className="h-12 w-full" />
          )}
        </CardContent>
      </Card>

      {/* 筛选 */}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-[160px] space-y-1.5">
          <Label>节点类型</Label>
          <Select value={typeDraft} onValueChange={setTypeDraft}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部类型</SelectItem>
              <SelectItem value="relay">入口节点</SelectItem>
              <SelectItem value="landing">出口节点</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-[220px] flex-1 space-y-1.5">
          <Label>关键词（节点 ID / 名称 / IP）</Label>
          <Input
            value={keywordDraft}
            onChange={(e) => setKeywordDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onSearch()}
            placeholder="输入后点查询或回车"
          />
        </div>
        <Button onClick={onSearch}>查询</Button>
        <Button variant="outline" onClick={onReset}>重置</Button>
      </div>

      {/* 节点清单 */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-2 p-6">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : nodes.length === 0 ? (
            <StateBlock
              title="暂无节点"
              description="点击右上角「录入节点」登记第一台入口或出口节点，随后完成公钥纳管。"
              action={
                <Button size="sm" onClick={openCreate}>
                  <Plus className="h-4 w-4" />
                  录入节点
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={allSelected}
                        onChange={() => setSelectedIds(allSelected ? [] : nodes.map((n) => n.node_id))}
                        aria-label="全选"
                      />
                    </TableHead>
                    <TableHead>节点</TableHead>
                    <TableHead>类型</TableHead>
                    <TableHead>位置</TableHead>
                    <TableHead>SSH 连接</TableHead>
                    <TableHead>主机指纹</TableHead>
                    <TableHead>纳管状态</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {nodes.map((n) => (
                    <TableRow key={n.node_id} className={selectedIds.includes(n.node_id) ? 'bg-primary/5' : undefined}>
                      <TableCell>
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-primary"
                          checked={selectedIds.includes(n.node_id)}
                          onChange={() =>
                            setSelectedIds((ids) =>
                              ids.includes(n.node_id) ? ids.filter((id) => id !== n.node_id) : [...ids, n.node_id],
                            )
                          }
                          aria-label={`选择 ${n.node_id}`}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="font-mono text-xs font-medium">{n.node_id}</div>
                        <div className="text-xs text-muted-foreground">{n.display_name || '-'}</div>
                      </TableCell>
                      <TableCell className="text-xs">
                        {n.node_type === 'relay' ? '入口节点' : n.node_type === 'landing' ? '出口节点' : n.node_type}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {[n.region, n.idc, n.isp].filter(Boolean).join(' / ') || '-'}
                        <div>
                          <CopyableText value={n.public_ip || n.private_ip} label="IP " className="text-foreground" />
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        <CopyableText
                          value={`${n.ssh_user}@${n.ssh_host}:${n.ssh_port}`}
                          label="SSH 地址"
                        />
                        {n.last_probe_at && (
                          <div className="text-[11px] text-muted-foreground">最近探测 {n.last_probe_at}</div>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[150px] truncate font-mono text-[11px] text-muted-foreground" title={n.host_key_fingerprint}>
                        {n.host_key_fingerprint || '未固定'}
                      </TableCell>
                      <TableCell>
                        <Badge variant={authVariant(n.auth_status)}>
                          {AUTH_LABEL[n.auth_status] ?? n.auth_status ?? '未知'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex justify-end gap-1">
                            <Button variant="outline" size="sm" onClick={() => setBootstrapNode(n)}>
                              <ShieldCheck className="h-3.5 w-3.5" />
                              纳管
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => void onTest(n)} disabled={testingId === n.node_id}>
                              {testingId === n.node_id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5" />}
                              测试
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => openEdit(n)}>
                              <Pencil className="h-3.5 w-3.5" />
                              编辑
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-destructive hover:text-destructive"
                              disabled={!canDelete(n)}
                              title={deleteHint(n)}
                              onClick={() => setDeleteTarget(n)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              删除
                            </Button>
                          </div>
                          {blockReason(n) && (
                            <div className="flex items-center gap-1 text-[11px] leading-tight text-amber-700">
                              <span>{blockReason(n)!.text}</span>
                              {blockReason(n)!.to && (
                                <Link to={blockReason(n)!.to!} className="underline">
                                  {blockReason(n)!.label}
                                </Link>
                              )}
                            </div>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <OperationPanel selected={selectedNodes} onClearSelection={() => setSelectedIds([])} />

      <Dialog open={!!toolCheck} onOpenChange={open => { if (!open) setToolCheck(null) }}>
        <DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>连接与工具检查 · {toolCheck?.nodeId}</DialogTitle><DialogDescription>公钥连接验证通过，网络诊断工具缺失不影响纳管。</DialogDescription></DialogHeader>
          {toolCheck && <DiagnosticToolsPanel nodeId={toolCheck.nodeId} tools={toolCheck.tools} />}
          <DialogFooter><Button variant="outline" onClick={() => setToolCheck(null)}>关闭</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <NodeFormDialog
        open={formOpen}
        mode={formMode}
        node={formNode}
        onClose={() => setFormOpen(false)}
        onSaved={() => void load(true)}
      />
      <BootstrapDialog
        node={bootstrapNode}
        onClose={() => setBootstrapNode(null)}
        onConfirmed={() => void load(true)}
      />

      {/* 删除确认：闸门按出口声明行数 / isolated 判定，后端仍按类型做二次校验与固定用户阻断 */}
      <Dialog open={!!deleteTarget} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除服务器 {deleteTarget?.node_id}？</DialogTitle>
            <DialogDescription>
              {deleteTarget?.node_type === 'relay' ? (
                <>
                  删除后这台入口服务器主数据会留档到「历史服务器」只读列表，并从「入口节点」「服务器台账」中移除；
                  接入记录与全部固定分配（含允许回退的松散固定）会在事务内清除，操作不可撤销。
                  当前必须先下架接入（isolated）并迁移所有固定分配用户。
                </>
              ) : (
                <>
                  删除后这台出口服务器主数据会留档到「历史服务器」只读列表，并从「出口节点」「服务器台账」中移除；
                  其名下出口声明已提前通过发布流程删净，本次不再改动出口表，操作不可撤销。
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>取消</Button>
            <Button variant="destructive" onClick={() => void onDeleteConfirm()} disabled={deleting}>
              {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 固定分配用户阻断：严格与松散固定一律先迁移，不做自动解绑 */}
      <Dialog open={!!blockedUids} onOpenChange={(v) => !v && setBlockedUids(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>请先迁移固定分配用户</DialogTitle>
            <DialogDescription>
              这些用户被固定分配在该入口节点（包含允许回退的松散固定），下架或删除都不会自动解绑。
              请逐个修改其固定分配，完成后再执行操作；本次未做任何变更。
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-48 space-y-1 overflow-y-auto rounded border p-2">
            {blockedUids?.map((uid) => (
              <Link key={uid} to={`/users/entry/${uid}`} className="block font-mono text-xs text-primary underline">
                {uid}
              </Link>
            ))}
          </div>
          <DialogFooter>
            <Button onClick={() => setBlockedUids(null)}>知道了</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  )
}

// 纳管账号规范：把「用哪个账号、要什么权限、缺了会怎样」固化成页面上的可复制清单，
// 避免每次新机器都靠口头约定，也避免在 root 上执行命令导致公钥写进 /root 却用 deployer 登录。
function DeployerAccountGuide({ pubkey }: { pubkey: string }) {
  const script = `set -eu
PUB='${pubkey}'

# 1) sshd 必须允许公钥认证（00- 前缀：sshd 关键字首次出现生效，99- 会被前面的 drop-in 覆盖）
mkdir -p /etc/ssh/sshd_config.d
printf '%s\\n' 'PubkeyAuthentication yes' > /etc/ssh/sshd_config.d/00-starland-pubkey.conf
sshd -t && (systemctl reload ssh 2>/dev/null || systemctl reload sshd)

# 2) 建 deployer：必须是 bash，且 HOME 必须是 /home/deployer（sshd 按 passwd 里的 HOME 找 authorized_keys）
id deployer >/dev/null 2>&1 || useradd -m -s /bin/bash deployer
usermod -s /bin/bash deployer
[ "$(getent passwd deployer | cut -d: -f6)" = /home/deployer ] || usermod -d /home/deployer -m deployer
install -d -m 700 -o deployer -g deployer /home/deployer/.ssh
grep -qxF "$PUB" /home/deployer/.ssh/authorized_keys 2>/dev/null || printf '%s\\n' "$PUB" >> /home/deployer/.ssh/authorized_keys
chown -R deployer:deployer /home/deployer/.ssh && chmod 600 /home/deployer/.ssh/authorized_keys

# 3) 免密 sudo：远端所有命令统一走 sudo -n sh -c，缺 NOPASSWD 会在第一条命令就失败
printf '%s\\n' 'deployer ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/90-starland-deployer
chmod 440 /etc/sudoers.d/90-starland-deployer && visudo -cf /etc/sudoers.d/90-starland-deployer

# 4) 禁用口令，只留公钥
passwd -l deployer >/dev/null 2>&1 || true

# 5) 自验：pubkeyauthentication 必须是 yes；sudo 输出必须含 NOPASSWD
sshd -T | grep -Ei '^(pubkeyauthentication|permitrootlogin)'
sudo -l -U deployer | tail -2`

  return (
    <details className="rounded-lg border bg-muted/30 [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-medium">
        <Terminal className="h-4 w-4 text-primary" />
        纳管账号规范（deployer）：新建节点前必须满足的 4 个条件
      </summary>
      <div className="space-y-3 border-t px-3 py-3">
        <p className="text-xs text-muted-foreground">
          deployer 服务以非 root 进程驱动远端：SSH 登录账号为
          <span className="mx-1 font-mono text-foreground">t_node_asset.ssh_user</span>
          指定的用户（统一用 <span className="font-mono text-foreground">deployer</span>），
          远端命令一律包装成 <span className="font-mono text-foreground">sudo -n sh -c '&lt;cmd&gt;'</span>。
          因此该账号必须有<strong>免密 sudo</strong>，否则第一条命令就会因要密码而中断。整个流程不收集、不保存任何节点口令。
        </p>

        <div className="flex items-center justify-between">
          <span className="text-xs font-medium">在目标机以 root 身份执行（幂等，可重复跑）</span>
          <Button variant="outline" size="sm" onClick={() => void copyText(script)}>
            <Copy className="h-3.5 w-3.5" />
            复制脚本
          </Button>
        </div>
        <Textarea readOnly rows={10} className="font-mono text-[11px] leading-relaxed" value={script} />

        <div className="space-y-1.5">
          <span className="text-xs font-medium">验收标准（4 条全满足才算纳管账号就绪）</span>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[180px]">检查项</TableHead>
                <TableHead>要求</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="text-xs">登录方式</TableCell>
                <TableCell className="text-xs">
                  <span className="font-mono">PublicKeyAuthentication yes</span>，账号口令禁用（<span className="font-mono">passwd -l</span>）
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="text-xs">公钥落点</TableCell>
                <TableCell className="text-xs">
                  <span className="font-mono">/home/deployer/.ssh/authorized_keys</span>，owner deployer、权限 600、目录 700
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="text-xs">Shell 与 HOME</TableCell>
                <TableCell className="text-xs">
                  <span className="font-mono">/bin/bash</span> + <span className="font-mono">HOME=/home/deployer</span>
                  （nologin 或 HOME 错位都会表现为「公钥写对了仍认证失败」）
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="text-xs">提权</TableCell>
                <TableCell className="text-xs">
                  <span className="font-mono">deployer ALL=(ALL) NOPASSWD: ALL</span>：部署要写 <span className="font-mono">/opt/&lt;app&gt;</span>、
                  改 systemd unit、重启服务，全部经 <span className="font-mono">sudo -n</span>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs font-medium">失败特征对照（纳管回执里的报错 → 该修哪一条）</span>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[260px]">现象</TableHead>
                <TableHead className="w-[150px]">根因</TableHead>
                <TableHead>处理</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="font-mono text-[11px]">attempted methods [none]</TableCell>
                <TableCell className="text-xs">sshd 未提供公钥方式</TableCell>
                <TableCell className="text-xs">第 1 步；用 <span className="font-mono">sshd -T | grep pubkey</span> 确认回 yes</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-mono text-[11px]">attempted methods [publickey], no supported methods remain</TableCell>
                <TableCell className="text-xs">公钥不在目标用户的 authorized_keys，或权限/属主不对</TableCell>
                <TableCell className="text-xs">第 2 步；核对 HOME、owner 与 600/700</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-mono text-[11px]">sudo: a password is required</TableCell>
                <TableCell className="text-xs">缺免密 sudo</TableCell>
                <TableCell className="text-xs">第 3 步；<span className="font-mono">sudo -l -U deployer</span> 应出现 NOPASSWD</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-mono text-[11px]">This account is currently not available</TableCell>
                <TableCell className="text-xs">登录 shell 是 nologin</TableCell>
                <TableCell className="text-xs"><span className="font-mono">usermod -s /bin/bash deployer</span></TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-mono text-[11px]">host key / fingerprint mismatch</TableCell>
                <TableCell className="text-xs">回执指纹与实机不符</TableCell>
                <TableCell className="text-xs">重新带外核对，不要直接确认；系统不做 TOFU</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </div>
    </details>
  )
}
