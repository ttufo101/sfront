// 统一「节点管理」壳：/nodes?tab=relay|outlets|assets|history|diagnostics。
// 复用入口、出口、台账和历史页面；诊断按独立 tab 管理请求生命周期。
// 注意：React Router 只改 query 时不会重挂载组件，tab 必须用 useEffect 与 searchParams 同步，
// 否则通过浏览器前进/后退或直接改地址栏时，高亮与内容会不一致。

import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DataPlaneNodesPage } from '@/features/data-plane-nodes/pages/DataPlaneNodesPage'
import { NodeAssetsPage } from '@/features/node-assets/pages/NodeAssetsPage'
import { ProxyOutletsPage } from './ProxyOutletsPage'
import { HistoryServersPage } from './HistoryServersPage'
import { NetworkDiagnosticsPage } from './NetworkDiagnosticsPage'

type Tab = 'relay' | 'outlets' | 'assets' | 'history' | 'diagnostics'

const TABS: { key: Tab; label: string; hint: string }[] = [
  { key: 'relay', label: '入口节点', hint: '心跳状态与下架接入' },
  { key: 'outlets', label: '出口节点', hint: '按机器上下架与归属绑定' },
  { key: 'assets', label: '服务器台账', hint: '公钥纳管、批量运维与删除' },
  { key: 'history', label: '历史服务器', hint: '已删除服务器只读留档' },
  { key: 'diagnostics', label: '网络诊断', hint: '全球探针到入口、入口到落地的链路测试' },
]

function isTab(v: string | null): v is Tab {
  return v === 'relay' || v === 'outlets' || v === 'assets' || v === 'history' || v === 'diagnostics'
}

export function NodesPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [tab, setTab] = useState<Tab>(() => {
    const v = searchParams.get('tab')
    return isTab(v) ? v : 'relay'
  })

  useEffect(() => {
    const v = searchParams.get('tab')
    setTab(isTab(v) ? v : 'relay')
  }, [searchParams])

  const switchTab = (next: Tab) => {
    setTab(next)
    setSearchParams({ tab: next })
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 border-b pb-3">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => switchTab(t.key)}
            className={
              tab === t.key
                ? 'rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground'
                : 'rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground'
            }
          >
            {t.label}
          </button>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">{TABS.find((t) => t.key === tab)?.hint}</span>
      </div>

      {/* 故障节点仍展示；只有人工下架才会让客户端列表不再出现对应节点/出口 */}
      {tab === 'relay' && <DataPlaneNodesPage />}
      {tab === 'outlets' && <ProxyOutletsPage />}
      {tab === 'assets' && <NodeAssetsPage />}
      {tab === 'history' && <HistoryServersPage />}
      {tab === 'diagnostics' && <NetworkDiagnosticsPage />}
    </div>
  )
}
