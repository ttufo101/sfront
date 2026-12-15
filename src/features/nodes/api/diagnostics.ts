// 入口公网链路诊断 API：复用现有 Admin RPC，浏览器不直连 Globalping。
import { adminCall } from '@/lib/xrpc/transport'
import type { CallOptions } from '@/lib/xrpc/transport'
import type { StartNodeNetworkDiagnosticRequest } from '@/lib/xrpc/admin-contract'
import { callDeployer } from '@/lib/xrpc/deployer-contract'

export function listDiagnosticSources(options?: CallOptions) {
  return callDeployer('ListNodeAssets', { node_type: 'relay', include_deleted: false }, options)
}

export function getNetworkDiagnosticOptions() {
  return adminCall('GetNetworkDiagnosticOptions', {})
}

export function startNodeNetworkDiagnostic(params: StartNodeNetworkDiagnosticRequest, options?: CallOptions) {
  return adminCall('StartNodeNetworkDiagnostic', params, options)
}

export function getNodeNetworkDiagnostic(taskId: string, options?: CallOptions) {
  return adminCall('GetNodeNetworkDiagnostic', { task_id: taskId }, options)
}
