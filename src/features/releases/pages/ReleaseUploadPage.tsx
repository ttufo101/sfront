// 发布新版本页（/releases/new）：选择平台 → 选择安装包 → 计算 SHA-256/大小 → 填写版本元数据 → 上传(进度) → 调 Admin 发布。

import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { computeSha256, uuidV4 } from '@/lib/upload/sha256'
import {
  AppReleaseUploadResult,
  FileUploadError,
  UploadTiming,
  uploadAppRelease,
} from '@/lib/upload/fileApi'
import { getAppVersion, publishAppVersion, savePendingAppVersion } from '@/features/releases/api/releases'
import { clearUploadRecovery, readUploadRecovery, saveUploadRecovery } from '@/features/releases/api/pendingUploadRecovery'
import type { AppVersionRelease, PublishAppVersionRequest } from '@/lib/xrpc/admin-contract'
import { XrpcError } from '@/lib/xrpc/types'
import { formatBytes } from '@/lib/format'

// 平台 -> 支持的安装包扩展名列表（与后端白名单一致；iOS/IPA 已下线）
const PLATFORM_PACKAGE: Record<string, string[]> = {
  android: ['apk'],
  windows: ['exe'],
  mac: ['dmg', 'pkg'],
}

/**
 * 把上传阶段计时格式化成一句可读说明。
 * 大包上传时「浏览器上行」和「服务端处理（落 OSS）」耗时差异很大，分开显示才能判断慢在哪一段。
 */
function describeTiming(timing: UploadTiming | null): string | undefined {
  if (!timing || timing.bodySentAt === null) return undefined
  const upSec = (timing.bodySentAt - timing.startedAt) / 1000
  const srvSec = (timing.respondedAt - timing.bodySentAt) / 1000
  return `浏览器上行 ${upSec.toFixed(1)}s · 服务端处理 ${srvSec.toFixed(1)}s`
}

function getPackageType(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return (dot < 0 ? '' : fileName.slice(dot + 1)).toLowerCase()
}

function packageTypeLabel(types: string[]): string {
  return types.map((t) => t.toUpperCase()).join('/')
}

export function ReleaseUploadPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const releaseId = searchParams.get('release_id') ?? ''
  const [recovery] = useState(() => releaseId ? null : readUploadRecovery())
  const [platform, setPlatform] = useState(recovery?.platform ?? 'android')
  const allowedTypes = PLATFORM_PACKAGE[platform]
  const fileAccept = allowedTypes.map((t) => `.${t}`).join(',')
  const fileLabel = packageTypeLabel(allowedTypes)

  const [file, setFile] = useState<File | null>(null)
  const [sha256, setSha256] = useState('')
  const [idempotencyKey, setIdempotencyKey] = useState('')

  const [latestVersion, setLatestVersion] = useState(recovery?.latest_version ?? '')
  const [buildNumber, setBuildNumber] = useState(recovery?.build_number ?? '')
  const [minimumVersion, setMinimumVersion] = useState(recovery?.minimum_version ?? '')
  const [updateTitle, setUpdateTitle] = useState(recovery?.update_title ?? '')
  const [updateDescription, setUpdateDescription] = useState(recovery?.update_description ?? '')
  const [publishRequestId, setPublishRequestId] = useState(() => recovery?.client_request_id ?? uuidV4())
  const [pendingSaved, setPendingSaved] = useState(false)
  const [savingPending, setSavingPending] = useState(false)
  const [loadingPending, setLoadingPending] = useState(!!releaseId)
  const [loadError, setLoadError] = useState('')

  const [progress, setProgress] = useState<number | null>(null)
  // 安装包是否已成功上传到文件服务：一旦上传完成，上传按钮即置灰，防止重复上传/重复发布。
  const [uploaded, setUploaded] = useState(!!recovery)
  const [uploadResult, setUploadResult] = useState<AppReleaseUploadResult | null>(() => recovery ? {
    file_id: recovery.file_id, file_kind: 'app-release', filename: recovery.file_name,
    size: Number(recovery.package_size_bytes), sha256: recovery.package_sha256, created_at: '', request_id: '',
  } : null)
  const [uploading, setUploading] = useState(false)
  const [publishing, setPublishing] = useState(false)

  useEffect(() => {
    if (!releaseId) return
    let cancelled = false
    setLoadingPending(true)
    setLoadError('')
    getAppVersion(releaseId).then(({ release }) => {
      if (cancelled) return
      if (release.status !== 'pending') {
        toast.info('该版本已完成发布，请在列表查看')
        navigate('/releases', { replace: true })
        return
      }
      restoreRelease(release)
    }).catch((err: Error) => { if (!cancelled) setLoadError(err.message) })
      .finally(() => { if (!cancelled) setLoadingPending(false) })
    return () => { cancelled = true }
  }, [releaseId, navigate])

  function restoreRelease(release: AppVersionRelease) {
    setPlatform(release.platform)
    setLatestVersion(release.latest_version)
    setBuildNumber(String(release.build_number))
    setMinimumVersion(release.minimum_version)
    setUpdateTitle(release.update_title)
    setUpdateDescription(release.update_description)
    setPublishRequestId(release.client_request_id)
    setUploadResult({ file_id: release.file_id, file_kind: 'app-release', filename: release.file_name,
      size: Number(release.package_size_bytes), sha256: release.package_sha256, created_at: '', request_id: '' })
    setUploaded(true)
    setPendingSaved(true)
  }

  function validateVersion(): boolean {
    const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
    if (!versionPattern.test(latestVersion.trim())) {
      toast.error('请先填写版本号，例如 1.1.34')
      return false
    }
    if (!Number.isSafeInteger(Number(buildNumber)) || Number(buildNumber) <= 0) {
      toast.error('请先填写正整数构建号')
      return false
    }
    if (minimumVersion.trim() && !versionPattern.test(minimumVersion.trim())) {
      toast.error('最低版本格式应为 major.minor.patch')
      return false
    }
    return true
  }

  function makeRequest(upload: AppReleaseUploadResult): PublishAppVersionRequest {
    return {
      file_id: upload.file_id, platform, latest_version: latestVersion.trim(),
      build_number: String(Number(buildNumber)), minimum_version: minimumVersion.trim() || '0.0.0',
      update_title: updateTitle.trim(), update_description: updateDescription.trim(),
      client_request_id: publishRequestId, expected_release_id: '', file_name: upload.filename,
      package_size_bytes: String(upload.size), package_sha256: upload.sha256,
      package_type: getPackageType(upload.filename),
    }
  }

  async function persistPending(upload: AppReleaseUploadResult): Promise<void> {
    const request = makeRequest(upload)
    saveUploadRecovery(request)
    setSavingPending(true)
    try {
      const { release } = await savePendingAppVersion(request)
      setPendingSaved(true)
      clearUploadRecovery()
      navigate(`/releases/new?release_id=${encodeURIComponent(release.release_id)}`, { replace: true })
      toast.success('已保存为待发布，可稍后从版本列表继续发布')
    } catch (err) {
      toast.error(`文件已上传，但待发布登记失败：${(err as Error).message}`, {
        description: '无需重复上传，点击“重试保存待发布”。此浏览器已尽量保留上传收据。',
      })
    } finally {
      setSavingPending(false)
    }
  }

  const onFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (!f) return
    const ext = getPackageType(f.name)
    if (!allowedTypes.includes(ext)) {
      toast.error(`文件扩展名应为 .${allowedTypes.join(' 或 .')}`)
      e.target.value = ''
      return
    }
    const hash = await computeSha256(f)
    setFile(f)
    setSha256(hash)
    setIdempotencyKey(uuidV4())
    setProgress(null)
    // 重新选择文件：清空上一次的上传结果，使上传按钮恢复可用。
    setUploaded(false)
    setUploadResult(null)
  }

  const onPlatformChange = (p: string) => {
    setPlatform(p)
    // 平台切换后扩展名要求变化，已选文件可能不再匹配，提示重新选择
    const nextAllowed = PLATFORM_PACKAGE[p]
    if (file && !nextAllowed.includes(getPackageType(file.name))) {
      toast.warning('平台已切换，请重新选择对应安装包')
      setFile(null)
      setSha256('')
      setIdempotencyKey('')
    }
    // 平台变化会影响包类型，已上传的安装包不再适用，重置上传态。
    setUploaded(false)
    setUploadResult(null)
    setProgress(null)
  }

  // 步骤一：仅上传安装包到文件服务。上传成功后即置灰上传按钮，避免重复上传/重复发布。
  const onUpload = async () => {
    if (!validateVersion()) return
    if (!file) {
      toast.error('请先选择安装包文件')
      return
    }
    const actualPackageType = getPackageType(file.name)
    if (!PLATFORM_PACKAGE[platform].includes(actualPackageType)) {
      toast.error('安装包扩展名与所选平台不匹配')
      return
    }
    setUploading(true)
    setProgress(0)
    // 用对象容器承接回调里的计时结果：setState 是异步的，await 之后读不到最新值
    const timingBox: { value: UploadTiming | null } = { value: null }
    try {
      // 文件服务按 idempotencyKey 去重：同一文件重复点击上传不会生成重复对象。
      const upload = await uploadAppRelease(file, {
        platform,
        packageType: actualPackageType,
        idempotencyKey,
        // 选文件时已算过 SHA-256，直接复用，避免对几十 MB 的包再哈希一遍
        sha256,
        onProgress: setProgress,
        onTiming: (t) => {
          timingBox.value = t
        },
      })
      setUploadResult(upload)
      setUploaded(true)
      const timingDesc = describeTiming(timingBox.value)
      toast.success('安装包上传完成，正在保存待发布记录', {
        description: timingDesc,
      })
      await persistPending(upload)
    } catch (err) {
      // 上传失败：保持未上传态，允许重试；进度条一并清掉，避免残留半截进度
      setUploaded(false)
      setUploadResult(null)
      setProgress(null)
      if (err instanceof FileUploadError) {
        // 联调诊断：把 HTTP 状态码 / 请求 URL / 后端原始响应全打到 toast，便于贴给后端
        const parts: string[] = [`code=${err.code}`]
        if (err.status != null) parts.push(`HTTP ${err.status}`)
        if (err.url) parts.push(`URL: ${err.url}`)
        // token 诊断：直接判断“是否过期 / 剩余时长”，一眼确认是不是 token 问题
        if (err.tokenExpireAt != null) {
          const remainSec = err.tokenExpireAt - Math.floor(Date.now() / 1000)
          const tag =
            remainSec > 0
              ? `剩余 ${Math.floor(remainSec / 60)}分${remainSec % 60}秒`
              : `已过期 ${-Math.floor(remainSec / 60)}分`
          parts.push(`Token:${tag}`)
        } else {
          parts.push('Token:无')
        }
        if (err.tokenUserId) parts.push(`UID:${err.tokenUserId}`)
        const raw = err.responseText?.trim()
        if (raw) parts.push(`响应: ${raw.length > 240 ? raw.slice(0, 240) + '…' : raw}`)
        if (err.requestId) parts.push(`reqId: ${err.requestId}`)
        toast.error(`上传失败：${err.message}`, { description: parts.join('  ·  ') })
      } else {
        toast.error('上传失败，请重试')
      }
    } finally {
      setUploading(false)
    }
  }

  // 步骤二：登记并发布已上传的安装包。仅当上传完成后可用。
  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!uploadResult || !pendingSaved) {
      toast.error('请先上传安装包并保存待发布记录')
      return
    }
    if (!validateVersion()) return
    setPublishing(true)
    try {
      // 单人发布场景：后端 PublishAppRelease 已移除 expected_release_id 乐观锁校验，
      // 不再需要发布前预取"当前版本"；仅由 client_request_id 幂等 + 构建号/版本兜底保证安全。

      const res = await publishAppVersion(makeRequest(uploadResult))
      clearUploadRecovery()
      toast.success(`已发布 ${res.release.latest_version}（${res.release.platform}）`)
      navigate('/releases')
    } catch (err) {
      if (err instanceof XrpcError) {
        toast.error(`发布失败：${err.message}`)
      } else {
        toast.error('操作失败，请重试')
      }
    } finally {
      setPublishing(false)
    }
  }

  // 请求体发完后浏览器只剩「等服务端响应」（落 OSS 通常还要数十秒），
  // 这里单独给一个状态文案，避免用户以为卡住却只看到「上传中…」。
  const bodySent = uploading && progress !== null && progress >= 100
  const uploadButtonLabel = uploading
    ? bodySent
      ? '处理中…'
      : '上传中…'
    : uploaded
      ? '已上传'
      : '上传安装包'

  return (
    <>
      <PageHeader
        title={uploaded ? '继续发布版本' : '发布新版本'}
        description="填写版本号和构建号后上传，上传成功自动保存为待发布；确认发布后才对客户端生效。"
        actions={
          <Button variant="outline" disabled={uploading || savingPending || publishing} onClick={() => navigate('/releases')}>
            返回
          </Button>
        }
      />

      {loadingPending || loadError ? (
        <Card className="max-w-2xl"><CardContent className="pt-6 text-sm">
          {loadingPending ? '正在恢复待发布版本…' : `恢复失败：${loadError}。请返回列表重试。`}
        </CardContent></Card>
      ) : <>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>安装包信息</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>平台 / 包类型</Label>
            <Select value={platform} onValueChange={onPlatformChange} disabled={uploaded || uploading || publishing || savingPending}>
              <SelectTrigger>
                <SelectValue placeholder="选择平台" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="android">Android（apk）</SelectItem>
                <SelectItem value="windows">Windows（exe）</SelectItem>
                <SelectItem value="mac">macOS（dmg/pkg）</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="release-file">安装包文件（{fileLabel}）</Label>
            <div className="flex items-center gap-3">
              <Input id="release-file" type="file" accept={fileAccept} onChange={onFileChange} disabled={uploaded || uploading || publishing || savingPending} className="flex-1" />
              {/* 上传按钮：安装包一旦上传成功即置灰（uploaded=true），防止重复上传/重复发布；
                  上传中或发布登记中同样禁用。 */}
              <Button
                type="button"
                variant="secondary"
                onClick={onUpload}
                disabled={!file || uploading || uploaded || publishing || savingPending}
              >
                {uploadButtonLabel}
              </Button>
            </div>
            {file && (
              <div className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground">
                <div>文件名：{file.name}</div>
                <div>大小：{formatBytes(file.size)}</div>
                <div className="break-all">SHA-256：{sha256 || '计算中…'}</div>
                <div className="break-all">幂等键：{idempotencyKey}</div>
              </div>
            )}
            {/* 进度条在「已发送完毕、等服务端响应」期间保持 100% 并给出说明，
                不能像以前那样一到 100% 就隐藏——那会让用户看到进度条消失却仍在等待。 */}
            {progress !== null && !uploaded && (
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded bg-muted">
                  <div
                    className={`h-full bg-primary transition-all ${bodySent ? 'animate-pulse' : ''}`}
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <div className="text-xs text-muted-foreground">
                  {bodySent
                    ? '文件已发送完毕，正在等待服务端校验并写入存储（大包通常需要 1 分钟左右）…'
                    : `上传中 ${progress}%`}
                </div>
              </div>
            )}
            {uploaded && (
              <div className="space-y-0.5 text-xs text-success">
                <div>{pendingSaved ? '待发布：文件已保存，尚未对客户端生效' : savingPending ? '上传完成，正在保存待发布记录…' : '文件已上传，待发布记录尚未保存'}</div>
                {uploadResult && <div>{uploadResult.filename} · {formatBytes(uploadResult.size)}</div>}
                {!pendingSaved && !savingPending && uploadResult && (
                  <Button type="button" variant="outline" size="sm" onClick={() => { if (validateVersion()) void persistPending(uploadResult) }}>
                    重试保存待发布
                  </Button>
                )}
                {uploadResult?.request_id && (
                  <div className="break-all text-muted-foreground">request_id：{uploadResult.request_id}</div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="version">版本号（major.minor.patch）</Label>
              <Input
                id="version"
                placeholder="1.2.3"
                value={latestVersion}
                onChange={(e) => setLatestVersion(e.target.value)}
                disabled={publishing || uploading || savingPending}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="build">构建号（同平台严格递增）</Label>
              <Input
                id="build"
                type="number"
                min={1}
                placeholder="1042"
                value={buildNumber}
                onChange={(e) => setBuildNumber(e.target.value)}
                disabled={publishing || uploading || savingPending}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="minVersion">最低版本（低于此版本强制升级，可选）</Label>
            <Input
              id="minVersion"
              placeholder="1.0.0"
              value={minimumVersion}
              onChange={(e) => setMinimumVersion(e.target.value)}
                disabled={publishing || uploading || savingPending}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="title">更新标题</Label>
            <Input
              id="title"
              placeholder="例如：稳定性与性能优化"
              value={updateTitle}
              onChange={(e) => setUpdateTitle(e.target.value)}
                disabled={publishing || uploading || savingPending}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="desc">更新说明</Label>
            <Textarea
              id="desc"
              placeholder="本次更新的主要内容…"
              value={updateDescription}
              onChange={(e) => setUpdateDescription(e.target.value)}
              disabled={publishing || uploading || savingPending}
              rows={4}
            />
          </div>

          <Button type="submit" className="w-full" disabled={!pendingSaved || publishing || uploading || savingPending}>
            {publishing ? '发布中…' : '发布版本'}
          </Button>
          </form>
        </CardContent>
      </Card>
      </>}
    </>
  )
}
