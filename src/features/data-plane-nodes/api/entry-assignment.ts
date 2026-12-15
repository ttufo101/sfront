// 用户固定入口节点分配 API（Admin 模块）：读取与设置用户固定节点关系。
// 对齐 admin.proto §14：GetUserEntryAssignment 读取、SetUserEntryAssignment 保存或清除（node_id 空串=清除）。

import { adminCall } from '@/lib/xrpc/transport'
import {
  GetUserEntryAssignmentRequest,
  GetUserEntryAssignmentResponse,
  SetUserEntryAssignmentRequest,
  SetUserEntryAssignmentResponse,
} from '@/lib/xrpc/admin-contract'

/** 按 UID 读取用户当前的入口节点固定分配 */
export function getUserEntryAssignment(
  params: GetUserEntryAssignmentRequest,
): Promise<GetUserEntryAssignmentResponse> {
  return adminCall('GetUserEntryAssignment', params)
}

/** 保存或清除用户固定节点：node_id 传空字符串表示清除固定分配 */
export function setUserEntryAssignment(
  params: SetUserEntryAssignmentRequest,
): Promise<SetUserEntryAssignmentResponse> {
  return adminCall('SetUserEntryAssignment', params)
}
