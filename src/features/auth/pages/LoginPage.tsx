import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Eye, EyeOff, MonitorSmartphone } from 'lucide-react'
import { useAuth } from '../auth-context'
import type { BoundDevice } from '../api/login'
import {
  clearRememberedEmail,
  getRememberedEmail,
  setRememberedEmail,
} from '@/lib/auth/remember'
import { formatTimestamp } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/** 设备 ID 仅用于区分条目，展示时脱敏（保留首尾便于用户认出是哪台）。 */
function maskDeviceId(id: string): string {
  if (!id) return '未知设备'
  if (id.length <= 10) return id
  return `${id.slice(0, 4)}……${id.slice(-4)}`
}

interface DeviceLimitState {
  devices: BoundDevice[]
  maxDevices: number
}

export function LoginPage() {
  const { login, authed } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState(() => getRememberedEmail() ?? '')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(() => !!getRememberedEmail())
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  // 账号已绑定设备数达到上限时，后端不签发 token，只返回可剔除的设备列表。
  // 此状态下必须让用户先挑一台设备下线，否则永远登不进来（早期版本会把它当成登录成功，
  // 存下空 token 会话，于是整站 401 “token is missing”）。
  const [deviceLimit, setDeviceLimit] = useState<DeviceLimitState | null>(null)
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('')

  if (authed) return <Navigate to="/users" replace />

  const submit = async (replaceDeviceId?: string) => {
    setLoading(true)
    try {
      const outcome = await login(email, password, replaceDeviceId)
      if (outcome.requiresDeviceReplacement) {
        setDeviceLimit({ devices: outcome.devices, maxDevices: outcome.maxDevices })
        setSelectedDeviceId(outcome.devices[0]?.deviceId ?? '')
        toast.warning(`该账号已绑定 ${outcome.maxDevices} 台设备，请选择一台下线后再登录`)
        return
      }
      if (remember) setRememberedEmail(email)
      else clearRememberedEmail()
      setDeviceLimit(null)
      toast.success('登录成功')
      navigate('/users', { replace: true })
    } catch (err) {
      toast.error((err as Error).message || '登录失败')
    } finally {
      setLoading(false)
    }
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    await submit()
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-center text-xl">Starland 管理后台</CardTitle>
          <p className="text-center text-sm text-muted-foreground">请使用管理员账号登录</p>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="email">邮箱</Label>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">密码</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-xs text-muted-foreground">提示：登录失败时可用右侧眼睛图标切换明文，核对输入是否有误。</p>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="remember"
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="h-4 w-4 rounded border-input accent-primary"
              />
              <Label htmlFor="remember" className="cursor-pointer text-sm font-normal text-muted-foreground">
                记住账号
              </Label>
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? '登录中…' : '登录'}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* 设备数上限：选一台旧设备下线，再用同一账号密码重新登录 */}
      <Dialog
        open={!!deviceLimit}
        onOpenChange={(open) => {
          if (!open && !loading) setDeviceLimit(null)
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MonitorSmartphone className="h-4 w-4" />
              设备数量已达上限
            </DialogTitle>
            <DialogDescription>
              该账号最多绑定 {deviceLimit?.maxDevices ?? '-'} 台设备，当前已满。请选择一台要下线的设备，
              确认后该设备需重新登录，当前浏览器即可登录。
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[46vh] space-y-2 overflow-auto">
            {deviceLimit?.devices.length ? (
              deviceLimit.devices.map((d) => {
                const active = selectedDeviceId === d.deviceId
                return (
                  <button
                    key={d.deviceId}
                    type="button"
                    onClick={() => setSelectedDeviceId(d.deviceId)}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
                      active ? 'border-primary bg-primary/5' : 'hover:bg-accent',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-xs">{maskDeviceId(d.deviceId)}</span>
                      <span className="text-xs text-muted-foreground">
                        {d.deviceType || '未知平台'} · 最近登录 {formatTimestamp(d.lastLoginAt)}
                      </span>
                    </span>
                    <span
                      className={cn(
                        'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                        active ? 'border-primary bg-primary' : 'border-muted-foreground/40',
                      )}
                    >
                      {active && <span className="h-1.5 w-1.5 rounded-full bg-primary-foreground" />}
                    </span>
                  </button>
                )
              })
            ) : (
              <p className="text-sm text-muted-foreground">后端未返回可下线的设备列表，请联系管理员清理设备绑定。</p>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDeviceLimit(null)} disabled={loading}>
              取消
            </Button>
            <Button
              onClick={() => submit(selectedDeviceId)}
              disabled={loading || !selectedDeviceId}
            >
              {loading ? '处理中…' : '下线该设备并登录'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
