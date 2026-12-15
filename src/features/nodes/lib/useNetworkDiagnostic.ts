// 诊断提交与串行轮询：保留部分结果，停止等待只取消浏览器请求，不取消远端探测。
import { useCallback, useEffect, useRef, useState } from 'react'
import { XrpcError } from '@/lib/xrpc/types'
import { uuidV4 } from '@/lib/utils'
import type { NodeNetworkDiagnostic, StartNodeNetworkDiagnosticRequest } from '@/lib/xrpc/admin-contract'
import { getNodeNetworkDiagnostic, startNodeNetworkDiagnostic } from '../api/diagnostics'

export function useNetworkDiagnostic() {
  const [task, setTask] = useState<NodeNetworkDiagnostic | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const controller = useRef<AbortController | null>(null)
  const submittingRef = useRef(false)

  const cancel = useCallback(() => {
    generation.current++
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    controller.current?.abort()
    controller.current = null
  }, [])

  const beginPolling = useCallback((taskId: string) => {
    const current = generation.current
    let failures = 0
    const beganAt = Date.now()
    setWaiting(true)
    const poll = async () => {
      if (current !== generation.current) return
      if (Date.now() - beganAt > 210_000) {
        setWaiting(false)
        setError('等待超时，已保留当前结果；可以继续等待或重新测试。')
        return
      }
      controller.current = new AbortController()
      try {
        const result = await getNodeNetworkDiagnostic(taskId, { signal: controller.current.signal, timeoutMs: 12_000 })
        if (current !== generation.current) return
        failures = 0
        setTask(result)
        setError('')
        if (result.status !== 'running') { setWaiting(false); return }
      } catch (err) {
        if (current !== generation.current) return
        const failure = err as Error
        setError(failure.message)
        if (err instanceof XrpcError && err.kind === 'auth') { setWaiting(false); return }
        failures++
        if (failures >= 3) {
          setWaiting(false)
          setError(`${failure.message}；查询连续失败，已停止等待并保留结果。`)
          return
        }
      }
      timer.current = setTimeout(() => void poll(), failures ? 3000 : 1000)
    }
    timer.current = setTimeout(() => void poll(), 1000)
  }, [])

  const start = useCallback(async (params: Omit<StartNodeNetworkDiagnosticRequest, 'client_request_id'>) => {
    if (submittingRef.current) return
    cancel()
    const current = generation.current
    submittingRef.current = true
    setSubmitting(true)
    setWaiting(false)
    setError('')
    // 保留上一次任务直到新任务创建成功；结果标题始终取任务快照，而非当前表单。
    controller.current = new AbortController()
    try {
      const result = await startNodeNetworkDiagnostic({ ...params, client_request_id: uuidV4() }, {
        signal: controller.current.signal, timeoutMs: 12_000,
      })
      if (current !== generation.current) return
      setTask(result)
      if (result.status === 'running') beginPolling(result.task_id)
    } catch (err) {
      if (current === generation.current) setError((err as Error).message)
    } finally {
      submittingRef.current = false
      if (current === generation.current) setSubmitting(false)
    }
  }, [cancel, beginPolling])

  const stop = useCallback(() => { cancel(); setWaiting(false) }, [cancel])
  const resume = useCallback(() => {
    if (!task || task.status !== 'running') return
    cancel()
    setError('')
    beginPolling(task.task_id)
  }, [task, cancel, beginPolling])

  useEffect(() => cancel, [cancel])
  return { task, submitting, waiting, error, start, stop, resume }
}
