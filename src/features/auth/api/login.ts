import { xrpcLoginCall } from '@/lib/xrpc/transport'
import { LoginBoundDevice, LoginResponse } from '@/lib/xrpc/admin-contract'
import type { SessionTokens } from '@/lib/auth/session'
import { toNumberSafe } from '@/lib/format'

/** 已绑定设备（前端视图模型；deviceId 仅用于回传给后端，展示时必须脱敏） */
export interface BoundDevice {
  deviceId: string
  deviceType: string
  lastLoginAt: number
}

/** 登录结果：要么拿到会话，要么需要用户先剔除一台旧设备。 */
export interface LoginOutcome {
  session: SessionTokens | null
  requiresDeviceReplacement: boolean
  maxDevices: number
  devices: BoundDevice[]
}

/**
 * 登录。设备数达到上限时不签发 token，返回待剔除设备列表；
 * 用户选定后带 replaceDeviceId 再调一次即可。
 */
export async function login(
  email: string,
  password: string,
  replaceDeviceId?: string,
): Promise<LoginOutcome> {
  const raw = await xrpcLoginCall<LoginResponse>(
    'Login',
    replaceDeviceId ? { email, password, replace_device_id: replaceDeviceId } : { email, password },
  )
  return normalizeLogin(raw)
}

/** 长 token 换长短 token（starland.login.com / RefreshToken）。 */
export function refreshTokenApi(refreshToken: string): Promise<LoginResponse> {
  return xrpcLoginCall<LoginResponse>('RefreshToken', { refresh_token: refreshToken })
}

/** LoginResponse → 本地会话令牌。 */
export function toSession(res: LoginResponse): SessionTokens {
  return {
    uid: res.uid,
    accessToken: res.access_token,
    refreshToken: res.refresh_token,
    accessExpireAt: Number(res.access_expire_at),
    refreshExpireAt: Number(res.refresh_expire_at),
  }
}

/** 字段兼容：protojson 输出 camelCase，但部分字段用 json_name 强制 snake_case。 */
function pick<T>(obj: Record<string, unknown>, ...keys: string[]): T | undefined {
  for (const k of keys) {
    const v = obj[k]
    if (v !== undefined && v !== null) return v as T
  }
  return undefined
}

function normalizeDevice(raw: LoginBoundDevice): BoundDevice {
  const o = raw as Record<string, unknown>
  return {
    deviceId: pick<string>(o, 'device_id', 'deviceId') ?? '',
    deviceType: pick<string>(o, 'device_type', 'deviceType') ?? '',
    lastLoginAt: toNumberSafe(pick<string | number>(o, 'last_login_at', 'lastLoginAt')),
  }
}

/**
 * 归一化登录响应。核心判断：**没有 access_token 就不是登录成功**。
 * 后端在设备上限时返回 200 + requires_device_replacement，access_token 为空，
 * 早期代码直接存了这份空会话，导致界面能进去但每个请求都是 401。
 */
export function normalizeLogin(raw: LoginResponse): LoginOutcome {
  const o = raw as unknown as Record<string, unknown>
  const requiresDeviceReplacement = pick<boolean>(o, 'requires_device_replacement', 'requiresDeviceReplacement') === true
  const maxDevices = toNumberSafe(pick<string | number>(o, 'max_devices', 'maxDevices'))
  const devices = (pick<LoginBoundDevice[]>(o, 'devices') ?? []).map(normalizeDevice)

  const hasToken = typeof raw.access_token === 'string' && raw.access_token.length > 0
  if (!hasToken) {
    if (!requiresDeviceReplacement) {
      // 既没有 token 又没有替换标记：属于契约异常，不能静默当成功
      throw new Error('登录响应缺少访问令牌，请重试或联系管理员')
    }
    return { session: null, requiresDeviceReplacement: true, maxDevices, devices }
  }

  return { session: toSession(raw), requiresDeviceReplacement: false, maxDevices, devices: [] }
}
