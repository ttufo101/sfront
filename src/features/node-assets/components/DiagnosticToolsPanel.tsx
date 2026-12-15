// 纳管工具检查仅提示安装，不自动执行；安装命令由服务端按包管理器生成。
import { useEffect, useState } from 'react'
import type { NodeDiagnosticTools } from '@/lib/xrpc/deployer-contract'
import { copyText } from '@/lib/clipboard'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { testConnection } from '../api/assets'

export function DiagnosticToolsPanel({ nodeId, tools }: { nodeId: string; tools?: NodeDiagnosticTools }) {
  const [current, setCurrent] = useState(tools)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setCurrent(tools); setError('') }, [nodeId, tools])
  const missing = current?.missing_tools ?? []
  const recheck = async () => {
    setChecking(true); setError('')
    try {
      const result = await testConnection({ node_id: nodeId })
      if (result.connected) setCurrent(result.diagnostic_tools)
      else setError(result.message || 'SSH连接失败')
    } catch (failure) { setError((failure as Error).message) }
    finally { setChecking(false) }
  }
  return <section className="space-y-3 rounded-lg border p-3 text-sm" aria-label="网络诊断工具检查">
    <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">网络诊断工具</span><Badge variant={!current?.checked || missing.length ? 'warning' : 'success'}>{!current?.checked ? '尚未完成检查' : missing.length ? '需要安装' : '工具齐全'}</Badge></div>
    {current?.os_name && <p className="text-xs text-muted-foreground">节点系统：{current.os_name}</p>}
    <p className="text-xs text-muted-foreground">{current?.message || '检查 ping、mtr、traceroute、timeout 是否可用。'}</p>
    {!!missing.length && <p className="text-sm text-warning">缺少：{missing.join('、')}</p>}
    {current?.install_command && <><pre className="overflow-x-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-3 font-mono text-xs">{current.install_command}</pre><p className="text-xs text-muted-foreground">在目标节点终端执行；只安装缺失工具，不自动安装或重启 VPN 服务。</p></>}
    {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">{current?.install_command && <Button variant="outline" size="sm" onClick={() => void copyText(current.install_command!)}>复制安装命令</Button>}<Button variant="outline" size="sm" disabled={checking} onClick={() => void recheck()}>{checking ? '检查中…' : '重新检查工具'}</Button></div>
  </section>
}
