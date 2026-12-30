import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Layers, LoaderCircle } from 'lucide-react'
import { cancelJob, loadReport, reportUrl, request } from './api'
import MatchFilter from './MatchFilter'
import type { Burst, Job, Library, Match, Player, Report } from './types'
import { Empty, Modal, Warn } from './ui'
import './spray-scope.css'

export type SpraySource = { match: Match; groups: Burst[]; impactCount: number }
type ScopeProps = {
  library: Library
  match: Match
  player: Player
  report: Report
  selection: ReadonlySet<string> | null
  setSelection: (ids: Set<string>) => void
  openMatch: (mid: string) => void
  children: (sources: SpraySource[]) => ReactNode
}

function sprayData(report: Report) {
  return { groups: report.groups, impactCount: report.summary.impactCount }
}

function playerMatches(library: Library, pid: string) {
  const matches = library.matches
    .filter((m) => m.players.some((p) => p.id === pid))
    .sort((a, b) => a.modified - b.modified)
  // Platform demos often share a generic label such as “TEAM A vs TEAM B”.
  const counts = new Map<string, number>()
  for (const match of matches) counts.set(match.label, (counts.get(match.label) ?? 0) + 1)
  return matches.map((match) => {
    if (counts.get(match.label) === 1) return match
    const stamp =
      match.modified > 0
        ? new Date(match.modified).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
        : match.filename
    return { ...match, label: `${match.score.join(':')} · ${stamp} · ${match.label}` }
  })
}

function ScopePanel({
  library,
  match,
  player,
  report,
  selection,
  setSelection,
  openMatch,
  children,
}: ScopeProps) {
  const [draft, setDraft] = useState<Set<string> | null>(null)
  const [loaded, setLoaded] = useState(new Map<string, ReturnType<typeof sprayData> | string>())
  const [generate, setGenerate] = useState(false)
  const [paused, setPaused] = useState(false)
  const [job, setJob] = useState<Job | null>(null)
  const cancelCurrent = useRef<(() => void) | null>(null)
  const matches = useMemo(() => playerMatches(library, player.id), [library, player.id])
  const chosen = useMemo(
    () => matches.filter((m) => (selection ? selection.has(m.id) : m.id === match.id)),
    [matches, match.id, selection],
  )
  const sources = useMemo(
    () =>
      chosen.flatMap((m) => {
        const data = m.id === report.mid ? sprayData(report) : loaded.get(m.id)
        return data && typeof data !== 'string' ? [{ match: m, ...data }] : []
      }),
    [chosen, report, loaded],
  )
  const failed = chosen.filter((m) => typeof loaded.get(m.id) === 'string')
  const pending = chosen.find((m) => m.id !== report.mid && !loaded.has(m.id))
  const currentOnly = chosen.length === 1 && chosen[0].id === match.id
  const apply = (ids: Set<string>) => {
    setDraft(null)
    setPaused(false)
    setGenerate(true)
    setLoaded(
      (previous) => new Map([...previous].filter(([id, value]) => ids.has(id) && typeof value !== 'string')),
    )
    setSelection(ids)
  }

  // Read one extra report at a time. Returning from replay can reuse caches without restarting cancelled work.
  const mid = pending?.id
  const { aspect, ignoreMap } = report
  useEffect(() => {
    if (!mid || paused) return
    let stale = false
    let cancelled = false
    let activeJob: Job | null = null
    let cancelling = false
    const scope = { mid, pid: player.id, aspect, ignoreMap }
    setJob(null)
    const cancel = () => {
      cancelled = true
      if (!activeJob || cancelling || !['pending', 'working'].includes(activeJob.state)) return
      cancelling = true
      void cancelJob(activeJob).catch(() => {
        // The report may finish in the background. The rest of this batch stays paused.
      })
    }
    cancelCurrent.current = cancel
    const onJob = (next: Job) => {
      activeJob = next
      if (cancelled) cancel()
      else if (!stale) setJob(next)
    }
    const load = async () => {
      let result: ReturnType<typeof sprayData> | string
      try {
        const doc = generate
          ? await loadReport(scope, onJob)
          : await request<Report | { cached: false }>(reportUrl(scope))
        result = 'cached' in doc ? '尚未生成报告' : sprayData(doc)
      } catch (e) {
        result = e instanceof Error ? e.message : '读取报告失败'
      }
      if (!stale && !cancelled) setLoaded((previous) => new Map(previous).set(mid, result))
    }
    void load()
    return () => {
      stale = true
      cancelCurrent.current = null
    }
  }, [mid, player.id, aspect, ignoreMap, generate, paused])

  return (
    <>
      <div className="page-heading spray-scope-heading">
        <div>
          <span className="eyebrow">SPRAY ANALYSIS　/　{player.name}</span>
          <h1>枪械分析</h1>
        </div>
        <div className="row wrap spray-scope-tools">
          <span role="status" className="spray-scope-count">
            已统计 {sources.length} / {chosen.length} 局
            {!currentOnly && chosen.length === 1 && ` · ${chosen[0].label}`}
          </span>
          <button className="secondary" onClick={() => setDraft(new Set(chosen.map((m) => m.id)))}>
            <Layers size={16} /> 选择对局
          </button>
          {!currentOnly && (
            <button className="text-btn" onClick={() => apply(new Set([match.id]))}>
              仅当前对局
            </button>
          )}
        </div>
      </div>
      {pending && !paused && (
        <div className="row spread wrap spray-scope-progress">
          <span className="row" role="status">
            <LoaderCircle size={16} className="spin lime" />
            {pending.label} · {job ? `${job.message} ${Math.round(job.fraction * 100)}%` : '正在读取录像报告'}
          </span>
          <button
            className="text-btn"
            onClick={() => {
              cancelCurrent.current?.()
              setPaused(true)
            }}
          >
            取消统计
          </button>
        </div>
      )}
      {(!!failed.length || paused) && (
        <div className="spray-scope-message">
          <Warn>
            <div>
              {paused && <p>统计已暂停。下方仅汇总已完成的对局。</p>}
              {!!failed.length && (
                <details>
                  <summary>{failed.length} 局报告未就绪，查看详情</summary>
                  {failed.map((m) => (
                    <p key={m.id}>
                      {m.label} · {loaded.get(m.id) as string}
                    </p>
                  ))}
                </details>
              )}
              <button className="text-btn" onClick={() => apply(new Set(chosen.map((m) => m.id)))}>
                重试未完成对局
              </button>
            </div>
          </Warn>
        </div>
      )}
      {draft && (
        <Modal wide title="选择枪械分析对局" close={() => setDraft(null)}>
          <div className="spray-match-picker">
            <MatchFilter
              matches={matches}
              playerId={player.id}
              current={match.id}
              selected={draft}
              onSelectionChange={setDraft}
              openMatch={(mid) => {
                setDraft(null)
                openMatch(mid)
              }}
            />
            <div className="spray-scope-footer">
              <p className="fine">
                只列出 {player.name}（{player.id}）参赛的录像。应用后会依次生成缺少的报告。
              </p>
              <div className="row wrap">
                <button className="text-btn" onClick={() => setDraft(new Set([match.id]))}>
                  仅当前对局
                </button>
                <button className="primary" disabled={!draft.size} onClick={() => apply(draft)}>
                  应用选择
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}
      {sources.length ? children(sources) : !pending && <Empty title="当前范围没有可用的录像报告" />}
    </>
  )
}

export default function SprayScope(props: ScopeProps) {
  const { mid, pid, aspect, ignoreMap } = props.report
  return <ScopePanel key={[mid, pid, aspect, !!ignoreMap].join(':')} {...props} />
}
