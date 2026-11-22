// 服务器删除 API（Admin 模块单事务：台账软删留档 + 活跃依赖硬删，出口表不触碰）。
// 前置由后端判定：中转 scheduling_status=isolated 且无固定分配用户；落地机名下 t_proxy_outlet 声明行数=0。
// 出口「下架」只改 listing_status、行仍在，不等于满足删除条件；要删干净须走出口页草稿删行 → 预览 → 发布。
// 台账行不物理删除，只写 deleted_at 供历史页展示；历史任务/部署记录/审计日志保留。

import { adminCall } from '@/lib/xrpc/transport'
import type {
  DeleteNodeAssetRequest,
  DeleteNodeAssetResponse,
} from '@/lib/xrpc/admin-contract'

/**
 * 删除已清理依赖的服务器。
 * 返回 blocked_uids 时表示被固定分配用户（含允许回退的松散固定）阻断、本次未删除，需先在用户详情页迁移。
 */
export function deleteNodeAsset(params: DeleteNodeAssetRequest): Promise<DeleteNodeAssetResponse> {
  return adminCall('DeleteNodeAsset', params)
}
