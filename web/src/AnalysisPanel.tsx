import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Clock3,
  Gauge,
  ListChecks,
  Pause,
  Play,
  RefreshCw,
  Search,
  Shield,
  Square,
  Trophy,
  UserRound,
} from 'lucide-react'
import type { Aspect, Library, Match } from './types'
import { request, send } from './api'
import { scopeOptions, scopeRows, type Coverage, type ScopeKind } from './analysisScope'
import { mapTitle } from './format'
import { Toggle, Warn } from './ui'
import './analysis-panel.css'

const queueUrl = '/api/analysis/queue'
const aspects: Aspect[] = ['16:9', '4:3']
type Mode = 'idle' | 'now'
type Batch = {
  id: string
  state: 'empty' | 'running' | 'paused' | 'cancelled' | 'done'
  name: string
  total: number
  done: number
  failed: number
  mode: Mode
  message: string
  current: { mid: string; label: string; count: number; fraction: number; message: string } | null
  failures: { mid: string; label: string; count: number; reason: string }[]
}
type Plan = { name: string; targets: { mid: string; pids: string[] }[]; aspects: Aspect[]; mode: Mode }
type Action = 'pause' | 'resume' | 'cancel' | 'retry' | Mode
const busy = (b?: Batch) => b?.state === 'running' || b?.state === 'paused'

export function useAnalysis(library: Library, open: boolean) {
  const [coverage, setCoverage] = useState<Coverage>()
  const [batch, setBatch] = useState<Batch>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [refresh, reload] = useState(0)
  const version = useRef(0)
  const refreshStatus = () => reload((v) => v + 1)
  const completed = batch?.done ?? 0
  const failed = batch?.failed ?? 0
  const cancelled = batch?.state === 'cancelled'
  // Poll only the small queue record while a match is in progress. Read the
  // coverage index again after a match finishes, not on every progress tick.
  useEffect(() => {
    let stale = false
    request<Coverage>('/api/analysis/coverage')
      .then((data) => {
        if (!stale) setCoverage(data)
      })
      .catch((e: Error) => {
        if (!stale) setError(e.message)
      })
    return () => {
      stale = true
    }
  }, [library, completed, failed, cancelled, refresh])
  useEffect(() => {
    let stale = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      const checked = version.current
      let delay = 12000
      try {
        const data = await request<Batch>(queueUrl)
        if (!stale && checked === version.current) setBatch(data)
        if (busy(data)) delay = open ? 1100 : 3200
      } catch (e) {
        if (!stale) setError((e as Error).message)
      } finally {
        if (!stale) timer = setTimeout(poll, delay)
      }
    }
    if (!pending) void poll()
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [open, pending, refresh])

  async function change(command: Plan | Action) {
    if (pending) return
    version.current++
    setPending(true)
    setError('')
    try {
      const data =
        typeof command === 'string'
          ? await send<Batch>(queueUrl, { id: batch?.id, action: command })
          : await send<Batch>(queueUrl, command, 'POST')
      setBatch(data)
    } catch (e) {
      setError((e as Error).message)
      refreshStatus()
    } finally {
      setPending(false)
    }
  }
  return {
    coverage,
    batch,
    error,
    pending,
    change,
    refreshStatus: () => {
      setError('')
      refreshStatus()
    },
  }
}

type Analysis = ReturnType<typeof useAnalysis>

export function ReportCounts({ match, info, open }: { match: Match; info: Coverage[string]; open: () => void }) {
  return (
    <button className="lib-coverage" title="查看这场比赛的报告进度" onClick={open}>
      选手报告
      {aspects.map((a) => {
        const n = info.ready[a].length
        return (
          <span key={a} data-complete={n === match.players.length}>
            {a}{' '}
            <b>
              {n}/{match.players.length}
            </b>
          </span>
        )
      })}
    </button>
  )
}

function QueueSummary({ analysis }: { analysis: Analysis }) {
  const { batch: b, change, pending } = analysis
  if (!b || b.state === 'empty') return null
  const current = b.current
  const paused = b.state === 'paused'
  const label = paused
    ? current
      ? '本场结束后暂停'
      : '已暂停'
    : b.state === 'cancelled'
      ? '已取消'
      : b.state === 'done'
        ? b.failed
          ? '部分失败'
          : '任务完成'
        : current
          ? '正在分析'
          : '正在等待'
  const amount = b.done + b.failed + (current ? current.fraction * current.count : 0)
  return (
    <section className="pane aq-queue" aria-label="后台任务">
      <div className="row spread wrap">
        <div className="row wrap">
          <span className="aq-state">{label}</span>
          <strong>{b.name}</strong>
          <span className="fine">
            已完成 {b.done} / {b.total} 份{b.failed > 0 && ' · 失败 ' + b.failed + ' 份'}
          </span>
        </div>
        <div className="row wrap aq-buttons">
          {busy(b) && (
            <>
              <button
                className="text-btn"
                disabled={pending}
                onClick={() => change(b.mode === 'idle' ? 'now' : 'idle')}
              >
                {b.mode === 'idle' ? '切换为立即运行' : '切换为空闲运行'}
              </button>
              <button
                className="secondary"
                disabled={pending}
                onClick={() => change(paused ? 'resume' : 'pause')}
              >
                {paused ? <Play /> : <Pause />}
                {paused ? '继续' : '暂停'}
              </button>
              <button className="secondary" disabled={pending} onClick={() => change('cancel')}>
                <Square />
                取消任务
              </button>
            </>
          )}
          {b.state === 'done' && b.failed > 0 && (
            <button className="secondary" disabled={pending} onClick={() => change('retry')}>
              <RefreshCw />
              重试失败项
            </button>
          )}
        </div>
      </div>
      {busy(b) && (
        <>
          <progress max={b.total} value={amount} aria-label="后台任务进度" />
          <div className="row spread wrap fine">
            <span>
              {current
                ? current.label + ' · ' + current.message
                : b.message || (paused ? '已保存进度' : '等待下一场比赛')}
            </span>
            <span>{b.mode === 'idle' ? '空闲运行' : '立即运行'} · 关闭网页后仍可继续，请保持本地服务运行</span>
          </div>
        </>
      )}
      {b.failures.length > 0 && (
        <details>
          <summary>查看失败原因</summary>
          {b.failures.map((f) => (
            <p key={f.mid}>
              {f.label} · {f.count} 份 · {f.reason}
            </p>
          ))}
        </details>
      )}
    </section>
  )
}

const kinds: [ScopeKind, string][] = [
  ['player', '选手'],
  ['team', '战队'],
  ['event', '赛事'],
  ['selected', '已选'],
  ['all', '全部'],
]
const empty: Coverage = {}
type Props = {
  matches: Match[]
  selected: ReadonlySet<string>
  initialAspect: Aspect
  analysis: Analysis
  close: () => void
}

export function AnalysisPanel({ matches, selected, initialAspect, analysis, close }: Props) {
  const { coverage, batch, change, error, pending, refreshStatus } = analysis
  const [kind, setKind] = useState<ScopeKind>(selected.size ? 'selected' : 'player')
  const [target, setTarget] = useState('')
  const [search, setSearch] = useState('')
  const [aspect, setAspect] = useState<Aspect | 'both'>(initialAspect)
  const [mode, setMode] = useState<Mode>('idle')
  const [incomplete, setIncomplete] = useState(false)
  const options = useMemo(() => scopeOptions(matches, coverage ?? empty, kind), [matches, coverage, kind])
  const needle = search.trim().toLowerCase()
  const visible = options.filter((o) => (o.label + ' ' + o.detail + ' ' + o.id).toLowerCase().includes(needle))
  const choice = visible.find((o) => o.id === target) ?? visible[0]
  const many = kind === 'all' || kind === 'selected'
  const title = many ? (kind === 'all' ? '全部在库比赛' : '已选比赛') : choice?.label
  const selectedAspects = useMemo(() => (aspect === 'both' ? aspects : [aspect]), [aspect])
  const rows = useMemo(
    () => scopeRows(matches, coverage ?? empty, kind, choice?.id ?? '', selectedAspects, selected),
    [matches, coverage, kind, choice?.id, selectedAspects, selected],
  )
  const total = rows.reduce((n, r) => n + r.total, 0)
  const ready = rows.reduce((n, r) => n + r.ready, 0)
  const todo = rows.filter((r) => r.missing.length)
  const count = total - ready
  const active = busy(batch)
  const displayed = incomplete ? todo : rows
  const unnamed = kind === 'event' ? matches.filter((m) => !coverage?.[m.id]?.eventId).length : 0
  function submit() {
    void change({
      name: (title + ' · ' + (aspect === 'both' ? '双画幅' : aspect)).slice(0, 200),
      mode,
      aspects: selectedAspects,
      targets: todo.map((r) => ({ mid: r.match.id, pids: r.missing })),
    })
  }
  return (
    <main className="dashboard demo-library aq">
      <div className="page-heading">
        <div className="row wrap">
          <button className="secondary" onClick={close}>
            <ArrowLeft />
            返回 Demo 库
          </button>
          <h1>后台分析</h1>
          <span className="fine">已导入 {matches.length} 场 · 只补缺失或已失效的选手报告</span>
        </div>
        <button className="secondary" onClick={refreshStatus}>
          <RefreshCw />
          刷新进度
        </button>
      </div>
      {error && (
        <Warn>
          {error === 'Not Found' || error.includes('404')
            ? '当前本地服务还未加载分析控制板。请等其他任务结束后运行 Stop.cmd，再运行 Start.cmd。'
            : '无法更新分析状态 · ' + error}
        </Warn>
      )}
      <QueueSummary analysis={analysis} />
      <div className="aq-layout">
        <section className="pane aq-browser">
          <h2>分析范围</h2>
          <Toggle
            label="分析范围"
            value={kind}
            set={(kind) => {
              setKind(kind)
              setTarget('')
              setSearch('')
            }}
            items={kinds}
          />
          {!many ? (
            <>
              <div className="aq-search">
                <Search size={15} />
                <input
                  type="search"
                  aria-label="搜索分析对象"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    setTarget('')
                  }}
                  placeholder={
                    kind === 'player' ? '选手名或 Steam ID' : kind === 'team' ? '搜索战队' : '赛事名或赛事 ID'
                  }
                />
              </div>
              {unnamed > 0 && coverage && (
                <p className="fine">{unnamed} 场缺少赛事信息，可在 Demo 库勾选后分析。</p>
              )}
              <div className="aq-options">
                {visible.map((o) => (
                  <button
                    key={o.id}
                    aria-pressed={choice?.id === o.id}
                    aria-label={'选择 ' + o.label}
                    onClick={() => setTarget(o.id)}
                  >
                    {kind === 'team' ? (
                      <Shield size={17} />
                    ) : kind === 'event' ? (
                      <Trophy size={17} />
                    ) : (
                      <UserRound size={17} />
                    )}
                    <span>
                      <b>{o.label}</b>
                      {o.detail && <small title={o.detail}>{o.detail}</small>}
                    </span>
                    <small>{o.count} 场</small>
                  </button>
                ))}
                {!visible.length && (
                  <p className="aq-empty">
                    {!coverage
                      ? '正在读取比赛…'
                      : search
                        ? '未找到匹配项'
                        : '暂无可识别的' + kinds.find(([k]) => k === kind)?.[1]}
                  </p>
                )}
              </div>
            </>
          ) : (
            <div className="aq-selection">
              <ListChecks size={26} />
              <h3>
                {title} · {rows.length} 场
              </h3>
              <p>
                {kind === 'all'
                  ? '分析全部在库比赛的所有选手。已归档比赛及重复副本不计入范围。'
                  : '返回 Demo 库可勾选要分析的比赛，再打开控制板。'}
              </p>
            </div>
          )}
        </section>
        <section className="pane aq-preview">
          <div className="aq-head">
            <div className="row wrap spread">
              <h2>{title || '请选择分析对象'}</h2>
              <Toggle<Aspect | 'both'>
                label="报告画幅"
                items={[
                  [aspects[0], '16:9'],
                  [aspects[1], '4:3'],
                  ['both', '双画幅'],
                ]}
                value={aspect}
                set={setAspect}
              />
            </div>
            <p className="fine">
              {kind === 'team'
                ? '仅分析当场代表该队出战的选手'
                : kind === 'player'
                  ? '按 Steam ID 汇总该选手的比赛'
                  : '分析范围内的全部参赛选手'}{' '}
              · 每位选手每种画幅各一份报告
            </p>
            <div className="row spread wrap aq-summary">
              <span>
                已生成 <b>{coverage ? ready : '—'}</b> / {total} 份
              </span>
              <span>
                {rows.length} 场比赛 · <strong>{coverage ? count : '—'}</strong> 份待分析
              </span>
            </div>
            <progress aria-label="所选范围报告覆盖率" max={total || 1} value={ready} />
          </div>
          <div className="aq-run">
            <div>
              <Toggle<Mode>
                small
                label="运行时机"
                value={mode}
                set={setMode}
                items={[
                  [
                    'idle',
                    <>
                      <Clock3 size={14} />
                      空闲时
                    </>,
                  ],
                  [
                    'now',
                    <>
                      <Gauge size={14} />
                      立即
                    </>,
                  ],
                ]}
              />
              <p className="fine">
                {mode === 'idle' ? 'CPU 占用低于 50% 时开始下一场。' : '无需等待 CPU 空闲。'}前台任务优先。
              </p>
            </div>
            <button
              className="primary"
              aria-label="开始后台分析"
              disabled={!coverage || !batch || !count || active || pending}
              onClick={submit}
            >
              {coverage && total > 0 && !count ? (
                <>
                  <CheckCircle2 />
                  全部已生成
                </>
              ) : (
                <>
                  <Play />
                  {active ? '已有任务' : pending ? '正在提交…' : '开始后台分析'}
                </>
              )}
            </button>
          </div>
          <div className="row spread aq-list-heading">
            <strong>比赛明细 · {displayed.length} 场</strong>
            <label className="row">
              <input type="checkbox" checked={incomplete} onChange={(e) => setIncomplete(e.target.checked)} />
              只看未完成
            </label>
          </div>
          <div className="aq-details">
            {!coverage ? (
              <div className="aq-empty">{error ? '报告状态暂不可用' : '正在检查已生成的报告…'}</div>
            ) : !displayed.length ? (
              <div className="aq-empty">
                {incomplete && total ? '范围内的报告已全部生成' : '当前范围没有比赛'}
              </div>
            ) : (
              displayed.map(({ match: m, players, ready, total }) => (
                <details key={m.id}>
                  <summary>
                    {ready === total ? <CheckCircle2 className="aq-ok" size={17} /> : <CircleDashed size={17} />}
                    <span>
                      <b>{m.label}</b>
                      <small>
                        {mapTitle(m)} · {m.filename}
                      </small>
                    </span>
                    <span className={ready === total ? 'aq-ok' : ''}>
                      {!ready ? '待分析' : ready === total ? '已完成' : '部分完成'} · {ready}/{total}
                    </span>
                    <ChevronDown size={15} />
                  </summary>
                  <div className="aq-players">
                    {players.map((p) => (
                      <div key={p.id}>
                        <span>{p.name}</span>
                        {selectedAspects.map((a) => (
                          <small key={a} className={coverage[m.id]?.ready[a].includes(p.id) ? 'aq-ok' : ''}>
                            {a} {coverage[m.id]?.ready[a].includes(p.id) ? '已生成' : '待分析'}
                          </small>
                        ))}
                      </div>
                    ))}
                  </div>
                </details>
              ))
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
