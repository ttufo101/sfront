// 发布新版本页（/releases/new）：选择平台 → 选择安装包 → 计算 SHA-256/大小 → 填写版本元数据 → 上传(进度) → 调 Admin 发布。

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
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
import { publishAppVersion } from '@/features/releases/api/releases'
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
  const [platform, setPlatform] = useState('android')
  const allowedTypes = PLATFORM_PACKAGE[platform]
  const fileAccept = allowedTypes.map((t) => `.${t}`).join(',')
  const fileLabel = packageTypeLabel(allowedTypes)

  const [file, setFile] = useState<File | null>(null)
  const [sha256, setSha256] = useState('')
  const [idempotencyKey, setIdempotencyKey] = useState('')

  const [latestVersion, setLatestVersion] = useState('')
  const [buildNumber, setBuildNumber] = useState('')
  const [minimumVersion, setMinimumVersion] = useState('')
  const [updateTitle, setUpdateTitle] = useState('')
  const [updateDescription, setUpdateDescription] = useState('')

  const [progress, setProgress] = useState<number | null>(null)
  // 安装包是否已成功上传到文件服务：一旦上传完成，上传按钮即置灰，防止重复上传/重复发布。
  const [uploaded, setUploaded] = useState(false)
  const [uploadResult, setUploadResult] = useState<AppReleaseUploadResult | null>(null)
  const [uploading, setUploading] = useState(false)
  const [publishing, setPublishing] = useState(false)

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
      toast.success('安装包上传完成，可点击下方「发布版本」', {
        description: timingDesc,
      })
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
    if (!uploadResult) {
      toast.error('请先上传安装包')
      return
    }
    const actualPackageType = getPackageType(uploadResult.filename)
    if (!/^\d+\.\d+\.\d+$/.test(latestVersion.trim())) {
      toast.error('版本号格式应为 major.minor.patch，例如 1.2.3')
      return
    }
    const bn = Number(buildNumber)
    if (!Number.isInteger(bn) || bn <= 0) {
      toast.error('构建号必须为正整数')
      return
    }
    setPublishing(true)
    try {
      // 单人发布场景：后端 PublishAppRelease 已移除 expected_release_id 乐观锁校验，
      // 不再需要发布前预取"当前版本"；仅由 client_request_id 幂等 + 构建号/版本兜底保证安全。

      const res = await publishAppVersion({
        file_id: uploadResult.file_id,
        platform,
        latest_version: latestVersion.trim(),
        build_number: String(bn),
        minimum_version: minimumVersion.trim(),
        update_title: updateTitle.trim(),
        update_description: updateDescription.trim(),
        client_request_id: uuidV4(),
        expected_release_id: '', // 后端已移除发布乐观锁校验，该字段不再参与判定，传空即可
        // 文件服务不再回查，以下元信息须由前端从上传结果转发给 admin。
        // 注意：文件服务实际响应不含 package_type，须用实际文件扩展名推导。
        file_name: uploadResult.filename,
        package_size_bytes: String(uploadResult.size),
        package_sha256: uploadResult.sha256,
        package_type: actualPackageType,
      })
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
        title="发布新版本"
        description="上传客户端安装包到文件服务，并在 Admin 登记版本号/构建号/发布说明后发布为生效版本。"
        actions={
          <Button variant="outline" onClick={() => navigate('/releases')}>
            返回
          </Button>
        }
      />

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>安装包信息</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>平台 / 包类型</Label>
            <Select value={platform} onValueChange={onPlatformChange} disabled={uploading || publishing}>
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
              <Input id="release-file" type="file" accept={fileAccept} onChange={onFileChange} disabled={uploading || publishing} className="flex-1" />
              {/* 上传按钮：安装包一旦上传成功即置灰（uploaded=true），防止重复上传/重复发布；
                  上传中或发布登记中同样禁用。 */}
              <Button
                type="button"
                variant="secondary"
                onClick={onUpload}
                disabled={!file || uploading || uploaded || publishing}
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
                <div>上传完成</div>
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
                disabled={publishing}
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
                disabled={publishing}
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
                disabled={publishing}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="title">更新标题</Label>
            <Input
              id="title"
              placeholder="例如：稳定性与性能优化"
              value={updateTitle}
              onChange={(e) => setUpdateTitle(e.target.value)}
                disabled={publishing}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="desc">更新说明</Label>
            <Textarea
              id="desc"
              placeholder="本次更新的主要内容…"
              value={updateDescription}
              onChange={(e) => setUpdateDescription(e.target.value)}
              disabled={publishing}
              rows={4}
            />
          </div>

          <Button type="submit" className="w-full" disabled={!uploaded || publishing || uploading}>
            {publishing ? '发布中…' : '发布版本'}
          </Button>
          </form>
        </CardContent>
      </Card>
    </>
  )
}
