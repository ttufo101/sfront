// 本地秒级时钟：只为刷新「已运行 Xs」这类纯展示，不发任何网络请求。
// active=false 时不建立定时器（终态批次不需要跳动），避免列表页空转。

import { useEffect, useState } from 'react'

export function useNow(intervalMs = 1000, active = true): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs, active])
  return now
}
