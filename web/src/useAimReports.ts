import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cancelJob, loadReport, reportUrl, request } from './api'
import type { Job, Match, Report, Scope } from './types'

export type AimSource = { side: number; match: Match; scope: Scope }
type Entry = { report?: Report; error?: string }
type Batch = { cancelled: boolean; job?: Job; cancelling?: string }
type Progress = { source: AimSource; index: number; total: number; job?: Job; cancelling?: boolean }

function stop(batch: Batch) {
  batch.cancelled = true
  const job = batch.job
  if (!job || batch.cancelling === job.id || !['pending', 'working'].includes(job.state)) return
  batch.cancelling = job.id
  void cancelJob(job).catch(() => {
    // No later reports in this batch will be submitted, even if the current one has already finished.
  })
}

// A 202 from GET is a cache miss. Only the explicit generation action may start analysis.
export function useAimReports(sources: AimSource[], shared: boolean) {
  const [cache, setCache] = useState(() => new Map<string, Entry>())
  const [progress, setProgress] = useState<Progress | null>(null)
  const running = useRef<Batch | null>(null)
  const inputs = useMemo(() => sources.map((source) => ({ ...source, key: reportUrl(source.scope) })), [sources])
  const unread = useMemo(() => inputs.filter((entry) => !cache.has(entry.key)), [inputs, cache])
  useEffect(() => {
    if (!unread.length) return
    const controller = new AbortController()
    const read = async ({ key }: (typeof inputs)[number]): Promise<[string, Entry]> => {
      try {
        const result = await request<Report | { cached: false }>(key, { signal: controller.signal })
        return [key, 'cached' in result ? {} : { report: result }]
      } catch (e) {
        return [key, { error: (e as Error).message }]
      }
    }
    void Promise.all(unread.slice(0, 4).map(read)).then((batch) => {
      if (controller.signal.aborted) return
      setCache((previous) => new Map([...previous, ...batch]))
    })
    return () => controller.abort()
  }, [unread])

  const { pending, ready, included } = useMemo(() => {
    const pending = inputs.filter(({ key }) => !cache.get(key)?.report)
    const ready = inputs.flatMap((source) => {
      const report = cache.get(source.key)?.report
      return report ? [{ ...source, report }] : []
    })
    if (!shared) return { pending, ready, included: ready }
    // Shared matches request one report per player. A single miss excludes the entire match.
    const incomplete = new Set(pending.map(({ match }) => match.id))
    const included = ready.filter(({ match }) => !incomplete.has(match.id))
    return { pending, ready, included }
  }, [inputs, cache, shared])

  useLayoutEffect(() => {
    setProgress(null)
    return () => {
      // Detach the old batch before a new selection can submit or display progress.
      running.current = null
    }
  }, [inputs, shared])

  async function generate() {
    if (running.current || unread.length || !pending.length) return
    const task: Batch = { cancelled: false }
    running.current = task
    try {
      for (const [index, source] of pending.entries()) {
        if (running.current !== task || task.cancelled) break
        task.job = undefined
        const status = { source, index, total: pending.length }
        setProgress(status)
        let entry: Entry
        try {
          const report = await loadReport(source.scope, (job) => {
            task.job = job
            if (task.cancelled) stop(task)
            else if (running.current === task) setProgress({ ...status, job })
          })
          entry = { report }
        } catch (e) {
          entry = { error: (e as Error).message }
        }
        if (running.current === task && !task.cancelled)
          setCache((previous) => new Map(previous).set(source.key, entry))
      }
    } finally {
      if (running.current === task) {
        running.current = null
        setProgress(null)
      }
    }
  }
  function cancel() {
    if (!running.current) return
    stop(running.current)
    setProgress((status) => status && { ...status, cancelling: true })
  }
  return {
    included,
    ready: ready.length,
    checking: unread.length > 0,
    errors: pending.flatMap(({ key, match, side }) => {
      const message = cache.get(key)?.error
      return message ? [{ key, side, match, message }] : []
    }),
    generate,
    cancel,
    progress,
  }
}
