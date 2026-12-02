// 文件服务客户端（独立 REST，不复用 xrpc transport）：只负责「上传」。
// 文件服务已完成 OSS 改造，HTTP 下载接口全部下线；下载地址由后端签发短期 URL
// （反馈附件 attachment.url / 安装包 release.update_url / 日志 log_url），前端不拼地址、不持有服务令牌。
// 这里是 multipart/form-data + 独立错误体 {code,message,request_id}；鉴权复用管理员 JWT（Bearer 转发）。
// 开发环境走相对路径由 Vite 反代规避 CORS。

import { config } from '@/config'
import {
  getAccessTokenExpireAt,
  getAccessTokenUserId,
  getValidAccessToken,
} from '@/lib/auth/session'
import { computeSha256 } from './sha256'

/**
 * 上传成功后的返回结构。文件服务对 app-releases 会附带一个 OSS 公开地址 url，
 * 但那是**上传响应**而非发布结果；前端只取元数据提交给 Admin.PublishAppVersion，
 * 展示与下发一律以发布返回的 release.update_url 为准。
 */
export interface AppReleaseUploadResult {
  file_id: string
  file_kind: string
  filename: string
  size: number
  sha256: string
  created_at: string
  request_id: string
}

/** 上传阶段计时（毫秒时间戳），用于区分「浏览器上行」与「服务端处理」各自耗时。 */
export interface UploadTiming {
  /** 请求发出时刻（不含前置的 SHA-256 计算） */
  startedAt: number
  /** 请求体全部发完的时刻；未发完就失败时为 null */
  bodySentAt: number | null
  /** 收到响应的时刻 */
  respondedAt: number
}

export interface UploadAppReleaseOptions {
  platform: string
  packageType: string
  /** 调用方生成的 UUID v4 幂等键（api.md §1/§2） */
  idempotencyKey: string
  /** 调用方已算好的 SHA-256，传入可避免对大文件二次哈希 */
  sha256?: string
  onProgress?: (percent: number) => void
  /** 阶段计时回调：让页面能显示「上送 Xs · 服务端 Ys」，便于定位慢在哪一段 */
  onTiming?: (timing: UploadTiming) => void
  signal?: AbortSignal
}

/**
 * 单次上传的总超时。上限按 MAX_RELEASE_FILE_SIZE（500 MB）估算：
 * 慢速上行传满 500 MB 可能接近 20 分钟，故留到 30 分钟；
 * 目的是兜住「服务端无响应导致永远卡在上传中」的情况，而不是限制正常慢速上传。
 */
const UPLOAD_TIMEOUT_MS = 30 * 60 * 1000

/** 文件服务错误：归一为 {code, message, requestId}，并附带联调诊断字段。 */
export class FileUploadError extends Error {
  code: string
  requestId?: string
  /** HTTP 状态码（网络层失败时通常无） */
  status?: number
  /** 后端原始响应体（便于联调时贴给后端看） */
  responseText?: string
  /** 实际请求的 URL（开发环境为相对路径，经 Vite 反代） */
  url?: string
  /** 实际用于本次上传的 token 的 UserId（取自 JWT） */
  tokenUserId?: string | null
  /** 实际用于本次上传的 token 的过期时间（Unix 秒；用于判断“是否过期”） */
  tokenExpireAt?: number | null
  constructor(
    code: string,
    message: string,
    requestId?: string,
    extra?: {
      status?: number
      responseText?: string
      url?: string
      tokenUserId?: string | null
      tokenExpireAt?: number | null
    },
  ) {
    super(message)
    this.name = 'FileUploadError'
    this.code = code
    this.requestId = requestId
    this.status = extra?.status
    this.responseText = extra?.responseText
    this.url = extra?.url
    this.tokenUserId = extra?.tokenUserId
    this.tokenExpireAt = extra?.tokenExpireAt
  }
}

function resolveFileUrl(path: string): string {
  // 开发环境：相对路径，由 Vite dev proxy 把 /api/v1 反代到 VITE_FILE_API_BASE，规避 CORS
  if (import.meta.env.DEV) return path
  // 生产构建：配置了 fileApiBase 走绝对地址，否则同源（由网关反代 /api/v1）
  return config.fileApiBase ? config.fileApiBase + path : path
}

/** 发布中心制品/统一配置模板上传（/api/v1/deployer-artifacts，独立前缀；下载由 Deployer 后端签发短期 URL）。 */
export interface DeployerArtifactUploadResult {
  file_id: string
  file_kind: string
  filename: string
  size: number
  sha256: string
  created_at: string
  request_id: string
}

/** binary = 用户直传的可执行程序；archive 仅用于兼容历史版本制品；config = 统一配置模板。 */
export type DeployerArtifactKind = 'binary' | 'archive' | 'config'

/** 与文件服务 validateFileType 的扩展名白名单保持一致。 */
const ARCHIVE_EXTS = ['.zip', '.tar.gz', '.tgz', '.gz']  // 仅用于兼容历史版本制品
const CONFIG_EXTS = ['.yaml', '.yml', '.conf', '.json', '.toml', '.ini', '.cfg', '.txt', '.env']

export function validateDeployerArtifactName(name: string, kind: DeployerArtifactKind): string | null {
  // 可执行程序常无扩展名，前端不做后缀限制；文件服务按 ELF magic (\x7fELF) 权威校验。
  if (kind === 'binary') return null
  const lower = name.toLowerCase()
  const exts = kind === 'archive' ? ARCHIVE_EXTS : CONFIG_EXTS
  if (!exts.some((e) => lower.endsWith(e))) {
    return kind === 'archive'
      ? '历史制品包只支持 .zip / .tar.gz / .tgz / .gz'
      : '配置模板只支持 .yaml / .yml / .conf / .json / .toml / .ini / .cfg / .txt / .env'
  }
  return null
}

export function deployerArtifactAccept(kind: DeployerArtifactKind): string {
  // 空串 = 文件选择器不限制扩展名，由服务端 ELF magic 判定。
  if (kind === 'binary') return ''
  return (kind === 'archive' ? ARCHIVE_EXTS : CONFIG_EXTS).join(',')
}

/**
 * 上传可执行程序或统一配置模板到文件服务。
 * 与客户端安装包不同：不传 platform / package_type，对象落在 deployer-artifacts/ 前缀；
 * 上传响应只含元数据，浏览器不保存、不展示任何部署制品访问地址。
 */
export async function uploadDeployerArtifact(
  file: File,
  kind: DeployerArtifactKind,
  opts: DeployerUploadOptions,
): Promise<DeployerArtifactUploadResult> {
  const bad = validateDeployerArtifactName(file.name, kind)
  if (bad) throw new FileUploadError('INVALID_FILE_TYPE', bad)
  return uploadDeployerFile(file, '/api/v1/deployer-artifacts', opts)
}

interface DeployerUploadOptions {
  idempotencyKey: string
  onProgress?: (percent: number) => void
  signal?: AbortSignal
}

/** deployer-artifacts/ 与 deployer-secrets/ 共用同一 multipart 上传协议，仅资源路径与对象前缀不同。 */
async function uploadDeployerFile(
  file: File,
  resourcePath: string,
  opts: DeployerUploadOptions,
): Promise<DeployerArtifactUploadResult> {
  const url = resolveFileUrl(resourcePath)
  const sha256 = await computeSha256(file)
  const token = await getValidAccessToken()
  const tokenDiag = token
    ? { userId: getAccessTokenUserId(token), expireAt: getAccessTokenExpireAt(token) }
    : null

  return new Promise<DeployerArtifactUploadResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url, true)
    // 兜底超时：制品是几十 MB 的 ELF，服务端还要校验 + 转存；没有超时会让
    // Promise 永远 pending，UI 卡在「上传中…」且「登记版本」永久置灰。
    xhr.timeout = UPLOAD_TIMEOUT_MS
    xhr.setRequestHeader('Idempotency-Key', opts.idempotencyKey)
    xhr.setRequestHeader('X-File-Size', String(file.size))
    xhr.setRequestHeader('X-File-SHA256', sha256)
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && opts.onProgress) {
        opts.onProgress(Math.round((e.loaded / e.total) * 100))
      }
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as DeployerArtifactUploadResult)
        } catch {
          reject(new FileUploadError('INVALID_RESPONSE', '响应解析失败', undefined, {
            status: xhr.status, responseText: xhr.responseText, url,
          }))
        }
        return
      }
      reject(parseError(xhr, url, tokenDiag))
    }
    xhr.onerror = () => reject(new FileUploadError('NETWORK_ERROR', '网络错误，上传失败', undefined, { url }))
    xhr.onabort = () => reject(new FileUploadError('ABORTED', '上传已取消', undefined, { url }))
    xhr.ontimeout = () =>
      reject(
        new FileUploadError(
          'TIMEOUT',
          `上传超时（${Math.round(UPLOAD_TIMEOUT_MS / 60000)} 分钟内未收到服务端响应）`,
          undefined,
          { url },
        ),
      )
    if (opts.signal) opts.signal.addEventListener('abort', () => xhr.abort(), { once: true })
    const form = new FormData()
    form.append('file', file)
    xhr.send(form)
  })
}

// ---- 应用级 TLS 证书对：独立机密前缀 deployer-secrets/ ----

/** 机密制品上传结果结构与普通制品一致；接口不回传证书 / 私钥内容，页面也没有回读入口。 */
export type DeployerSecretUploadResult = DeployerArtifactUploadResult
export type DeployerSecretRole = 'cert' | 'key'

const SECRET_EXTS = ['.crt', '.key', '.pem']
/** 与 nginx client_max_body_size 11m 对齐；证书远小于此，提前拦截无意义的超大上传。 */
const SECRET_MAX_BYTES = 10 * 1024 * 1024

export function deployerSecretAccept(): string {
  return SECRET_EXTS.join(',')
}

/**
 * 与文件服务 validateFileType 的 FileKindDeployerSecret 分支保持同口径：
 * 扩展名 + PEM 头 + 纯文本三重校验，并按上传栏位区分证书 / 私钥，防止传反。
 * 只读取前 512 字节用于判定，不把私钥内容留在内存或日志里。
 */
export async function validateDeployerSecretFile(
  file: File,
  role: DeployerSecretRole,
): Promise<string | null> {
  const lower = file.name.toLowerCase()
  if (!SECRET_EXTS.some((e) => lower.endsWith(e))) {
    return '证书只支持 .crt / .key / .pem 的 PEM 文本文件'
  }
  if (file.size === 0) return '文件为空'
  if (file.size > SECRET_MAX_BYTES) return '证书文件不能超过 10 MB'
  let head: string
  try {
    head = await file.slice(0, 512).text()
  } catch {
    return '无法读取文件内容'
  }
  for (let i = 0; i < head.length; i++) {
    const c = head.charCodeAt(i)
    if (c === 0 || (c < 0x20 && c !== 9 && c !== 10 && c !== 13)) {
      return '不是合法的 PEM 文本（含不可打印字符）'
    }
  }
  const isCert = head.includes('-----BEGIN CERTIFICATE-----')
  const isKey = head.includes('PRIVATE KEY-----')
  if (lower.endsWith('.crt') && !isCert) return '.crt 文件必须包含 -----BEGIN CERTIFICATE-----'
  if (lower.endsWith('.key') && !isKey) return '.key 文件必须包含 PRIVATE KEY 头'
  if (lower.endsWith('.pem') && !isCert && !isKey) return '.pem 文件必须是证书或私钥 PEM 文本'
  if (role === 'cert' && !isCert) return '证书栏请上传证书，不要上传私钥'
  if (role === 'key' && !isKey) return '私钥栏请上传私钥，不要上传证书'
  return null
}

/**
 * 上传应用级证书 / 私钥到独立的 deployer-secrets/ 前缀。
 * 上传走管理员 JWT；短期 URL 只由 Deployer 后端获取，页面永不读取私钥内容、不展示密钥 URL。
 */
export async function uploadDeployerSecret(
  file: File,
  role: DeployerSecretRole,
  opts: DeployerUploadOptions,
): Promise<DeployerSecretUploadResult> {
  const bad = await validateDeployerSecretFile(file, role)
  if (bad) throw new FileUploadError('INVALID_FILE_TYPE', bad)
  return uploadDeployerFile(file, '/api/v1/deployer-secrets', opts)
}

export async function uploadAppRelease(
  file: File,
  opts: UploadAppReleaseOptions,
): Promise<AppReleaseUploadResult> {
  const url = resolveFileUrl('/api/v1/app-releases')
  // 页面选文件时已算过 SHA-256，这里优先复用，避免对几十 MB 的包二次哈希（既慢又挡不住用户点击）
  const sha256 = opts.sha256 || (await computeSha256(file))
  const token = await getValidAccessToken()
  const tokenDiag = token
    ? { userId: getAccessTokenUserId(token), expireAt: getAccessTokenExpireAt(token) }
    : null

  return new Promise<AppReleaseUploadResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const startedAt = Date.now()
    // 请求体发完的时刻：body 发完后浏览器只剩「等服务端响应」，此时进度条会停在 100%
    let bodySentAt: number | null = null
    const reportTiming = () =>
      opts.onTiming?.({ startedAt, bodySentAt, respondedAt: Date.now() })

    xhr.open('POST', url, true)
    // 兜底超时：否则服务端不回包时 Promise 永远 pending，UI 会一直显示「上传中…」
    xhr.timeout = UPLOAD_TIMEOUT_MS
    xhr.setRequestHeader('Idempotency-Key', opts.idempotencyKey)
    xhr.setRequestHeader('X-File-Size', String(file.size))
    xhr.setRequestHeader('X-File-SHA256', sha256)
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && opts.onProgress) {
        const percent = Math.round((e.loaded / e.total) * 100)
        if (percent >= 100 && bodySentAt === null) bodySentAt = Date.now()
        opts.onProgress(percent)
      }
    }
    xhr.onload = () => {
      reportTiming()
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as AppReleaseUploadResult)
        } catch {
          // 2xx 但响应体非 JSON：仍把原始响应带出，便于排查
            reject(
              new FileUploadError('INVALID_RESPONSE', '响应解析失败', undefined, {
                status: xhr.status,
                responseText: xhr.responseText,
                url,
                tokenUserId: tokenDiag?.userId ?? null,
                tokenExpireAt: tokenDiag?.expireAt ?? null,
              }),
            )
        }
      } else {
        reject(parseError(xhr, url, tokenDiag))
      }
    }
    // 网络层失败（如网关 connection: close 断连、CORS、代理未命中）：附上请求 URL 便于定位
    xhr.onerror = () => {
      reportTiming()
      reject(
        new FileUploadError('NETWORK_ERROR', '网络错误，上传失败', undefined, {
          url,
          tokenUserId: tokenDiag?.userId ?? null,
          tokenExpireAt: tokenDiag?.expireAt ?? null,
        }),
      )
    }
    // 超时：服务端迟迟不回包时给出确定结论，而不是让按钮一直停在「上传中」
    xhr.ontimeout = () => {
      reportTiming()
      reject(
        new FileUploadError(
          'TIMEOUT',
          `上传超时（${Math.round(UPLOAD_TIMEOUT_MS / 60000)} 分钟内未收到服务端响应）`,
          undefined,
          {
            url,
            tokenUserId: tokenDiag?.userId ?? null,
            tokenExpireAt: tokenDiag?.expireAt ?? null,
          },
        ),
      )
    }
    xhr.onabort = () => {
      reportTiming()
      reject(
        new FileUploadError('ABORTED', '上传已取消', undefined, {
          url,
          tokenUserId: tokenDiag?.userId ?? null,
          tokenExpireAt: tokenDiag?.expireAt ?? null,
        }),
      )
    }
    if (opts.signal) {
      opts.signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }

    const form = new FormData()
    form.append('file', file)
    form.append('platform', opts.platform)
    form.append('package_type', opts.packageType)
    xhr.send(form)
  })
}

function parseError(
  xhr: XMLHttpRequest,
  url?: string,
  tokenDiag?: { userId: string | null; expireAt: number | null } | null,
): FileUploadError {
  let code = `HTTP_${xhr.status}`
  let message = xhr.statusText || '上传失败'
  let requestId: string | undefined
  try {
    const body = JSON.parse(xhr.responseText) as {
      code?: string
      message?: string
      request_id?: string
    }
    if (body.code) code = body.code
    if (body.message) message = body.message
    if (body.request_id) requestId = body.request_id
  } catch {
    // 非 JSON 响应体，保留默认 code/message
  }
  return new FileUploadError(code, message, requestId, {
    status: xhr.status,
    responseText: xhr.responseText,
    url,
    tokenUserId: tokenDiag?.userId ?? null,
    tokenExpireAt: tokenDiag?.expireAt ?? null,
  })
}

