import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { login as loginApi, refreshTokenApi, toSession, type LoginOutcome } from './api/login'
import {
  clearSession,
  getSession,
  isAdmin as sessionIsAdmin,
  saveSession,
  setRefreshHandler,
  subscribeSession,
  type SessionTokens,
} from '@/lib/auth/session'

// 注册 token 刷新实现：后续 getValidAccessToken() 在过期时自动调 Login.RefreshToken 换新。
setRefreshHandler(async (refreshToken: string) => {
  const res = await refreshTokenApi(refreshToken)
  return toSession(res)
})

interface AuthContextValue {
  authed: boolean
  admin: boolean
  uid: string | null
  /** 返回登录结果：设备数超限时不落会话，由调用方引导用户剔除旧设备后重登录。 */
  login: (email: string, password: string, replaceDeviceId?: string) => Promise<LoginOutcome>
  logout: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionTokens | null>(() => getSession())

  // 订阅会话变化：刷新失败、token 被服务端吊销、其它标签页登出都会走到这里，
  // 立刻把 authed 置为 false，交给 RequireAuth 跳登录页（否则页面会卡在
  // “加载失败：token is missing” 这种无解状态）。
  useEffect(() => subscribeSession(setSession), [])

  const login = async (email: string, password: string, replaceDeviceId?: string) => {
    const outcome = await loginApi(email, password, replaceDeviceId)
    if (outcome.session) {
      saveSession(outcome.session)
      setSession(outcome.session)
    }
    return outcome
  }

  const logout = () => {
    clearSession()
    setSession(null)
  }

  const value: AuthContextValue = {
    authed: !!session,
    admin: session ? sessionIsAdmin(session.accessToken) : false,
    uid: session?.uid ?? null,
    login,
    logout,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return ctx
}
