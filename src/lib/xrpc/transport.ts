// wigatewayin xrpc transport：明文 JSON Body（HTTPS 入口照旧），POST /startlandapi，解包 {code,msg,data}。
// gatewaycs /csapi 的 Body 加密仅属于 Silent C 端；此处不接入加密/握手协议。
// 页面/组件禁止直接使用 fetch；统一走 xrpcAdminCall（后台）与 xrpcLoginCall（鉴权）。

import { config } from '@/config'
import { toast } from 'sonner'
import { clearSession, getAccessToken, getValidAccessToken } from '@/lib/auth/session'
import { uuidV4 } from '@/lib/utils'
import { ADMIN_MODULE, LOGIN_MODULE, AdminContract, AdminMethod } from './admin-contract'
import { XrpcCom, XrpcEnvelope, XrpcError, XrpcResponseEnvelope } from './types'

export interface CallOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

/** 登录态失效的统一提示文案：网关的 "token is missing" 对使用者没有意义。 */
export const AUTH_EXPIRED_MESSAGE = '登录状态已失效，请重新登录'

let lastAuthToastAt = 0

/**
 * 登录态失效的统一出口。
 * 关键点：必须清掉本地会话，让 subscribeSession 通知 AuthProvider → RequireAuth 跳登录页。
 * 只清 localStorage 而不通知 React，页面会停在原地反复发空 token 请求。
 * 并发请求会一起 401，这里做 3s 去重，避免叠出一堆相同的 toast。
 */
function handleAuthExpired(): void {
  clearSession()
  const now = Date.now()
  if (now - lastAuthToastAt > 3000) {
    lastAuthToastAt = now
    toast.error(AUTH_EXPIRED_MESSAGE)
  }
}

const DEV_ID_KEY = 'starland.admin.dev_id'

function getDevId(): string {
  let id = localStorage.getItem(DEV_ID_KEY)
  if (!id) {
    id = uuidV4()
    localStorage.setItem(DEV_ID_KEY, id)
  }
  return id
}

function buildCom(jwtToken: string): XrpcCom {
  return {
    dev_id: getDevId(),
    dev_type: config.devType,
    app_ver: config.appVersion,
    os_ver: 'web',
    jwt_token: jwtToken,
  }
}

function resolveUrl(path: string): string {
  // 开发环境统一走相对路径，由 Vite dev proxy 转发到真实后端，规避浏览器跨域(CORS)
  if (import.meta.env.DEV) return path
  // 生产构建：配置了 apiBase 走绝对地址，否则同源（由网关反代 /startlandapi）
  return config.apiBase ? config.apiBase + path : path
}

/**
 * 发一次 xrpc 请求。
 * @param authFail 401 时是否按“登录态失效”处理（受保护接口 true，登录/刷新 false——
 *                 登录失败同样返回 401，但那是业务错误提示，不能顺手把页面踢回登录页）。
 */
async function postJson<T>(
  path: string,
  envelope: XrpcEnvelope,
  opts?: CallOptions,
  authFail = false,
): Promise<T> {
  const controller = new AbortController()
  const timer = opts?.timeoutMs ? setTimeout(() => controller.abort(), opts.timeoutMs) : undefined
  if (opts?.signal) {
    if (opts.signal.aborted) controller.abort()
    else opts.signal.addEventListener('abort', () => controller.abort(), { once: true })
  }
  try {
    const res = await fetch(resolveUrl(path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope),
      signal: controller.signal,
    })
    if (!res.ok) {
      // 网关会把后端业务错误以非 2xx 状态码返回，响应体通常仍是 {code,msg} 信封。
      // 先尝试读出业务消息，读不到再退回 HTTP 状态码，避免只看到干巴巴的 "HTTP 409"。
      let msg = `HTTP ${res.status}`
      try {
        const errBody = (await res.json()) as XrpcResponseEnvelope<unknown>
        if (errBody?.msg) msg = errBody.msg
      } catch {
        // 响应体非 JSON，保持 HTTP 状态码提示
      }
      // 401 = 凭证缺失/过期/被吊销。统一转成“登录态失效”，并把用户送回登录页，
      // 而不是把 "token is missing" 这种网关内部措辞丢到页面上。
      if (res.status === 401 && authFail) {
        handleAuthExpired()
        throw new XrpcError(401, AUTH_EXPIRED_MESSAGE, 'auth')
      }
      throw new XrpcError(-1, msg)
    }
    const body = (await res.json()) as XrpcResponseEnvelope<T>
    // 处理顺序：传输成功 → 业务信封 → code != 0 转业务错误 → 取 data
    // 个别链路会把 401 塞进 HTTP 200 的信封里，这里一并兜住。
    if (body.code === 401 && authFail) {
      handleAuthExpired()
      throw new XrpcError(401, AUTH_EXPIRED_MESSAGE, 'auth')
    }
    if (body.code !== 0) throw new XrpcError(body.code, body.msg || '业务错误')
    return body.data
  } catch (e) {
    if (e instanceof XrpcError) throw e
    const err = e as Error
    if (err.name === 'AbortError') {
      throw new XrpcError(-2, '请求已取消或超时', 'cancel')
    }
    throw new XrpcError(-3, err.message || '网络错误', 'network')
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function xrpcCall<T = unknown>(
  module: string,
  method: string,
  params: Record<string, unknown>,
  opts?: CallOptions,
): Promise<T> {
  // 后台受保护调用：自动保证 token 有效（过期则触发刷新）
  const jwt = await getValidAccessToken()
  if (!jwt) {
    // 无凭证说明会话已被清掉（刷新失败 / 被其它设备顶号 / 手工清缓存）。
    // 再发一次空 token 请求只会拿到 "token is missing"，直接判定登录失效并跳登录页。
    handleAuthExpired()
    throw new XrpcError(401, AUTH_EXPIRED_MESSAGE, 'auth')
  }
  const envelope: XrpcEnvelope = {
    com: buildCom(jwt),
    req: { module, method, params },
  }
  return postJson<T>(config.adminEndpoint, envelope, opts, true)
}

/** 后台管理调用（统一网关 /startlandapi，module 固定 starland.admin.com） */
export function xrpcAdminCall<T = unknown>(
  method: string,
  params: Record<string, unknown>,
  opts?: CallOptions,
): Promise<T> {
  return xrpcCall<T>(ADMIN_MODULE, method, params, opts)
}

/**
 * 登录调用（module 固定 starland.login.com）。
 * 注意：登录/刷新本身不需要（也不应等待）access token 刷新，故用同步 getAccessToken，
 * 避免 RefreshToken 请求递归触发 getValidAccessToken → 再次调用自身。
 */
export function xrpcLoginCall<T = unknown>(
  method: string,
  params: Record<string, unknown>,
  opts?: CallOptions,
): Promise<T> {
  const envelope: XrpcEnvelope = {
    com: buildCom(getAccessToken() ?? ''),
    req: { module: LOGIN_MODULE, method, params },
  }
  return postJson<T>(config.adminEndpoint, envelope, opts)
}

/** 类型安全的后台调用：请求/响应与 admin-contract 契约对齐，禁止 any */
export function adminCall<K extends AdminMethod>(
  method: K,
  params: AdminContract[K]['req'],
  opts?: CallOptions,
): Promise<AdminContract[K]['res']> {
  return xrpcAdminCall<AdminContract[K]['res']>(method, params as Record<string, unknown>, opts)
}
