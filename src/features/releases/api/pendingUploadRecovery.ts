// 仅保留“文件已上传，但登记待发布失败”的收据；正常待发布记录以服务端为准。
import { getSession } from '@/lib/auth/session'
import type { PublishAppVersionRequest } from '@/lib/xrpc/admin-contract'

function key(): string {
  return `starland.admin.pending-upload.${getSession()?.uid ?? 'anonymous'}`
}

export function readUploadRecovery(): PublishAppVersionRequest | null {
  try {
    const value = JSON.parse(localStorage.getItem(key()) ?? 'null') as PublishAppVersionRequest | null
    return value && typeof value.file_id === 'string' && typeof value.client_request_id === 'string'
      && typeof value.file_name === 'string' && typeof value.package_sha256 === 'string' ? value : null
  } catch {
    return null
  }
}

export function saveUploadRecovery(request: PublishAppVersionRequest): void {
  try { localStorage.setItem(key(), JSON.stringify(request)) } catch { /* 服务端登记仍会继续 */ }
}

export function clearUploadRecovery(): void {
  try { localStorage.removeItem(key()) } catch { /* 不影响发布结果 */ }
}
