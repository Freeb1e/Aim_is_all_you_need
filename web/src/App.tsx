import { lazy, Suspense, useCallback, useEffect, useMemo, useState, useRef } from 'react'
import {
  Aperture,
  ChartNoAxesCombined,
  ChevronDown,
  CircleHelp,
  FolderOpen,
  FolderPlus,
  GitCompareArrows,
  LayoutDashboard,
  Monitor,
  Plus,
  ScanLine,
  UserRound,
  Layers,
  Check,
  Database,
} from 'lucide-react'
import type { Aspect, Inspect, Job, Library, Match, Page, Report, Scope, Playlist } from './types'
import { groupDemos } from './demoGroups'
import { listLibrary, loadReport } from './api'
import { inspect, save, safeGet, sourceNames, mapTitle, supportsReplay } from './format'
import { Choice, Empty, Modal, Pop, Progress, Warn } from './ui'
import { Guide, ImportDialog } from './Library'
import Replay from './Replay'
import { bookmarkScope, bookmarkSelection } from './Bookmark'
import { roundWindow } from './RoundBar'
const Overview = lazy(() => import('./Overview'))
const Spray = lazy(() => import('./Spray'))
const History = lazy(() => import('./History'))
const DemoLibrary = lazy(() => import('./DemoLibrary'))
const Comparison = lazy(() => import('./Comparison'))
const sections = [
  { key: 'replay', label: '交火复盘', icon: ScanLine },
  { key: 'overview', label: '整场报告', icon: LayoutDashboard },
  { key: 'spray', label: '枪械分析', icon: Aperture },
  { key: 'history', label: '选手趋势', icon: ChartNoAxesCombined },
  { key: 'comparison', label: '选手对比', icon: GitCompareArrows },
] as const

function chooseScope(m: Match, player?: string): Scope {
  const saved = safeGet<string>('player.' + m.id, '')
  const p =
    m.players.find((x) => x.id === player) ??
    m.players.find((x) => x.id === saved) ??
    m.players.find((x) => x.name === 'donk') ??
    m.players[0]
  const aspect = safeGet<Aspect>('aspect.' + m.id + '.' + p.id, '16:9') === '4:3' ? '4:3' : '16:9'
  return { mid: m.id, pid: p.id, aspect }
}
function chooseClip(report: Report, m: Match) {
  const prev = safeGet<Inspect | null>('clip.' + [m.id, report.pid, report.aspect].join('.'), null)
  if (prev?.kind === 'duel') {
    const d = report.duels.find((d) => d.id === prev.id)
    if (d) return inspect(d, prev.focus)
  }
  if (prev && prev.kind !== 'duel' && m.rounds.some((r) => r.number === prev.round)) return prev
  const chosen =
    report.duels.find(
      (d) => d.eventTicks.death === 55395 && d.outcome === 'kill' && m.filename.startsWith('spirit-vs-mouz-'),
    ) ??
    report.duels.find((d) => d.timed && d.outcome === 'kill' && d.shots.length >= 3) ??
    report.duels.find((d) => d.shots.length) ??
    report.duels[0]
  if (chosen) return inspect(chosen)
  const r = m.rounds.find((x) => x.number === report.rounds[0]?.round) ?? m.rounds[0]
  return {
    kind: 'free' as const,
    round: r.number,
    start: r.start,
    end: Math.min(r.end, r.start + 128),
    focus: r.start,
    title: '回合开始',
  }
}

function Brand() {
  return (
    <div className="brand" aria-label="Aim is all you need">
      <svg viewBox="0 0 38 32" width="35" height="30" aria-hidden>
        <path d="M.5 29 16.4 2.5h7.3L7.9 29zm13.3 0 12-20.1L37.6 29h-8.1l-3.9-7.5-4.2 7.5Z" fill="currentColor" />
      </svg>
      <div>
        <b>AIM</b>
        <small>IS ALL YOU NEED</small>
      </div>
    </div>
  )
}
function MapIcon() {
  return (
    <svg className="map-icon" width="36" height="36" viewBox="0 0 48 48" aria-hidden>
      <path d="M4 11 24 2 44 11V33L24 46 4 33Z" fill="#3c3023" stroke="#c7a666" strokeWidth="1.5" />
      <path fill="#ebc283" d="M9 30v-8h5v-6h3v-3h3v9h8v-5h6v10h5v5l-15 9z" />
      <path fill="#55432d" d="M19 38V27q5-9 10 0v11zM12 27v-3h3v3zm19-6h2v3h-2z" />
      <path
        fill="#deb16c"
        d="M8 15Q13 7 18 9Q12 10 8 15m23-2Q35 8 39 13Q33 11 31 13m3 1Q40 8 42 18Q40 14 34 14m-3 0Q31 6 38 7Q34 9 31 14m0 0Q25 9 22 16Q27 13 31 14"
      />
    </svg>
  )
}

export default function App() {
  const entry = useRef(new URLSearchParams(location.search))
  const [ignoreMap, setIgnoreMap] = useState(() => safeGet<boolean>('ignoreMap', false) === true)
  function toggleMap() {
    save('ignoreMap', !ignoreMap)
    setIgnoreMap(!ignoreMap)
  }
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === 'aim.ignoreMap' || !e.key) setIgnoreMap(safeGet<boolean>('ignoreMap', false) === true)
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  const [requested, setPage] = useState<Page>(() => {
    const tab = entry.current.get('page')
    return tab === 'library' || tab === 'comparison' ? tab : 'replay'
  })
  function showPage(next: Page) {
    setPage(next)
    const url = new URL(location.href)
    if (next === 'comparison' || next === 'library') url.searchParams.set('page', next)
    else if (url.searchParams.has('page')) url.searchParams.delete('page')
    else return
    if (url.href !== location.href) window.history.replaceState(null, '', url)
  }
  const [historySelection, setHistorySelection] = useState<Set<string> | null>(null)
  const [spraySelections, setSpraySelections] = useState<Record<string, ReadonlySet<string>>>({})
  const [lib, setLib] = useState<Library>()
  const [scope, changeScope] = useState<Scope>()
  const [report, setReport] = useState<Report>()
  const [item, setItem] = useState<Inspect>()
  const [playlist, setPlaylist] = useState<Playlist>()
  const lastTick = useRef<number | undefined>(undefined)
  const [modal, setModal] = useState<'help' | 'upload' | 'folder' | Match | null>(() =>
    entry.current.get('page') === 'library' && entry.current.get('import') === 'folder' ? 'folder' : null,
  )
  useEffect(() => {
    if (requested !== 'library' || entry.current.get('import') !== 'folder') return
    const url = new URL(location.href)
    url.searchParams.delete('import')
    window.history.replaceState(null, '', url)
  }, [requested])
  const [job, setJob] = useState<Job | null>(null)
  const [err, setErr] = useState('')
  const [reload, rerun] = useState(0)
  const [pendingFocus, setPendingFocus] = useState<Inspect | null>(null)
  const demos = useMemo(() => groupDemos(lib?.matches ?? []), [lib])
  const statsLibrary = useMemo(() => lib && { ...lib, matches: demos.unique }, [lib, demos])
  const match = lib?.matches.find((m) => m.id === scope?.mid)
  const analysisOnly = !!match && !supportsReplay(match)
  const page = analysisOnly && requested === 'replay' ? 'overview' : requested
  const browsing = page === 'library'
  const standalone = page === 'comparison' || browsing
  const [sample, setSample] = useState<{ source: Match; clip: Inspect }>()
  const player = match?.players.find((p) => p.id === scope?.pid)
  const refresh = useCallback(async () => {
    const data = await listLibrary()
    setLib(data)
    return data
  }, [])
  useEffect(() => {
    refresh()
      .then((l) => {
        const linked = bookmarkScope(l, entry.current)
        if (linked) {
          changeScope(linked)
          return
        }
        if (entry.current.has('mid')) {
          setErr('这条链接指向的比赛或选手在本地比赛库中不存在。请检查导入记录。')
          return
        }
        const { unique, aliases } = groupDemos(l.matches)
        const last = safeGet('match', '')
        const preferred = aliases.get(last) ?? last
        const m =
          unique.find((m) => m.id === preferred) ??
          unique.find((m) => m.players.some((p) => p.name === 'donk')) ??
          unique[0]
        if (m) changeScope(chooseScope(m))
      })
      .catch((e) => setErr(e.message))
  }, [refresh])
  useEffect(() => {
    if (standalone || !scope || !match) return
    if (
      report?.mid === scope.mid &&
      report.pid === scope.pid &&
      report.aspect === scope.aspect &&
      !!report.ignoreMap === ignoreMap &&
      !pendingFocus
    ) {
      setErr('')
      setJob(null)
      return
    }
    let stale = false
    setErr('')
    setJob(null)
    save('match', scope.mid)
    save('player.' + scope.mid, scope.pid)
    save('aspect.' + scope.mid + '.' + scope.pid, scope.aspect)
    loadReport({ ...scope, ignoreMap }, (j) => {
      if (!stale) setJob(j)
    })
      .then((doc) => {
        if (stale) return
        let selection = bookmarkSelection(match, doc, entry.current) ?? chooseClip(doc, match)
        if (entry.current.has('mid')) {
          entry.current = new URLSearchParams()
          window.history.replaceState(null, '', location.pathname)
        }
        if (pendingFocus?.mid === doc.mid && (pendingFocus.kind === 'spray' || pendingFocus.kind === 'free')) {
          selection = pendingFocus
        } else if (pendingFocus) {
          const frame = pendingFocus.focus
          const same = doc.duels.find((x) => x.id === pendingFocus.id)
          const near = doc.duels.filter(
            (x) =>
              !x.ignored &&
              x.round === pendingFocus.round &&
              x.target === pendingFocus.target &&
              x.start - 1 / match.interval <= frame &&
              x.end + 0.5 / match.interval >= frame,
          )
          const distance = (a: (typeof near)[number]) => Math.max(a.start - frame, frame - a.end, 0)
          const d =
            same ??
            near.sort(
              (a, b) => distance(a) - distance(b) || Math.abs(a.focus - frame) - Math.abs(b.focus - frame),
            )[0]
          if (d)
            selection = inspect(
              d,
              frame >= d.start - 3 / match.interval && frame <= d.end + 2.5 / match.interval ? frame : d.focus,
            )
          else if (pendingFocus.kind !== 'duel') selection = pendingFocus
        }
        if (
          item &&
          report &&
          !!report.ignoreMap !== ignoreMap &&
          report.mid === doc.mid &&
          report.pid === doc.pid &&
          report.aspect === doc.aspect &&
          !pendingFocus
        ) {
          setReport(doc)
          setJob(null)
          return
        }
        lastTick.current = selection.focus
        setItem(selection)
        setPendingFocus(null)
        setReport(doc)
        setJob(null)
      })
      .catch((e) => {
        if (!stale) {
          setErr(e.message)
          setJob(null)
        }
      })
    return () => {
      stale = true
    }
  }, [scope, reload, match?.id, ignoreMap, standalone])
  useEffect(() => {
    if (
      scope &&
      report?.mid === scope.mid &&
      report?.pid === scope.pid &&
      report?.aspect === scope.aspect &&
      item
    )
      save('clip.' + [scope.mid, scope.pid, scope.aspect].join('.'), item)
  }, [item, scope, report])
  async function refreshLibrary() {
    const data = await refresh()
    const { unique, aliases } = groupDemos(data.matches)
    const id = scope && (aliases.get(scope.mid) ?? scope.mid)
    const next = unique.find((m) => m.id === id) ?? unique[0]
    if (next?.id !== scope?.mid) {
      setReport(undefined)
      setPlaylist(undefined)
      setPendingFocus(null)
      lastTick.current = undefined
      changeScope(next ? chooseScope(next, scope?.pid) : undefined)
    }
    return data
  }
  const start = async (id: string, pid?: string, tab: Page = 'replay', aspect?: Aspect, clip?: Inspect) => {
    setModal(null)
    const index = lib?.matches.some((m) => m.id === id) ? demos : groupDemos((await refresh()).matches)
    const m = index.unique.find((m) => m.id === (index.aliases.get(id) ?? id))
    if (!m) {
      showPage('library')
      return
    }
    entry.current = new URLSearchParams()
    if (location.search) window.history.replaceState(null, '', location.pathname)
    lastTick.current = undefined
    setPlaylist(undefined)
    setPendingFocus(clip ? { ...clip, mid: m.id } : null)
    setReport(undefined)
    const next = chooseScope(m, pid)
    changeScope(aspect ? { ...next, aspect } : next)
    showPage(tab)
  }
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [page, scope])
  const open = (c: Inspect, queue?: Playlist) => {
    const source = c.mid ? lib?.matches.find((m) => m.id === c.mid) : match
    if (!source) return
    if (!supportsReplay(source)) {
      setSample({ source, clip: c })
      return
    }
    if (scope && source.id !== scope.mid) {
      if (!source.players.some((p) => p.id === scope.pid)) return
      setPendingFocus(c)
      setReport(undefined)
      changeScope({ ...scope, mid: source.id })
    }
    lastTick.current = c.focus
    setPlaylist(queue ? { ...queue, origin: queue.origin ?? page } : undefined)
    showPage('replay')
    setItem(c)
  }
  const switchAspect = (aspect: Aspect) => {
    if (scope && aspect !== scope.aspect) {
      setPlaylist(undefined)
      setPendingFocus(item ? { ...item, focus: lastTick.current ?? item.focus } : null)
      setReport(undefined)
      changeScope({ ...scope, aspect })
    }
  }
  const reverse = (tick: number) => {
    if (!item?.target || !scope || !match || !match.players.some((p) => p.id === item.target)) return
    setPlaylist(undefined)
    setPendingFocus(roundWindow(match, item.round, tick, scope.pid))
    setReport(undefined)
    changeScope({ ...scope, pid: item.target })
  }
  const edited = (id?: string, deleted?: boolean) => {
    setPlaylist(undefined)
    setPendingFocus(
      item
        ? {
            ...item,
            kind: deleted ? 'free' : 'duel',
            id: deleted ? undefined : (id ?? item.id),
            focus: lastTick.current ?? item.focus,
            title: deleted ? '回合浏览' : item.title,
          }
        : null,
    )
    setReport(undefined)
    rerun((v) => v + 1)
  }
  const current =
    !!scope && !!report && scope.mid === report.mid && scope.pid === report.pid && scope.aspect === report.aspect
  const props = match && player && report && current ? { match, player, report, open } : null
  return (
    <div className="app">
      <header className="topbar">
        <Brand />
        <nav aria-label="页面">
          {sections.map(({ key, label, icon: Icon }) => (
            <button
              className={page === key ? 'current' : ''}
              disabled={analysisOnly && key === 'replay'}
              title={analysisOnly && key === 'replay' ? '当前地图仅支持数据分析' : undefined}
              aria-current={page === key ? 'page' : undefined}
              key={key}
              onClick={() => {
                if (page === 'replay' && key !== page && lastTick.current != null && item)
                  setItem({ ...item, focus: lastTick.current })
                if (
                  (key === 'history' || key === 'spray') &&
                  scope &&
                  (demos.aliases.has(scope.mid) || match?.archived)
                ) {
                  const main = demos.aliases.get(scope.mid) ?? scope.mid
                  const target = demos.unique.find((m) => m.id === main) ?? demos.unique[0]
                  if (target) void start(target.id, scope.pid, key, scope.aspect)
                  else showPage('library')
                  return
                }
                showPage(key)
              }}
            >
              <Icon />
              {label}
            </button>
          ))}
        </nav>
        <div className="top-actions">
          <button
            className="icon"
            aria-label="复盘说明"
            title="复盘说明和快捷键"
            onClick={() => setModal('help')}
          >
            <CircleHelp />
          </button>
          <button
            className="secondary"
            aria-label="比赛库"
            title="比赛库"
            aria-current={browsing ? 'page' : undefined}
            onClick={() => showPage('library')}
          >
            <FolderOpen /> <span>比赛库</span>
          </button>
          <button
            className="secondary"
            aria-label="导入 Demo"
            title="导入单个 Demo"
            onClick={() => setModal('upload')}
          >
            <Plus /> <span>导入 Demo</span>
          </button>
          {!browsing && (
            <button className="primary" onClick={() => setModal('folder')}>
              <FolderPlus /> 目录批量导入
            </button>
          )}
        </div>
      </header>
      {!standalone && match && player && scope && (
        <section className="context">
          <div className="context-main">
            <span className="map-title">
              {!analysisOnly && <MapIcon />}
              <b>{mapTitle(match)}</b>
            </span>
            <i className="sep" />
            <Pop
              label="切换比赛"
              align="left"
              className="context-picker"
              button={
                <>
                  <span className="team-name">{match.teams[0]}</span>
                  <span className="score">
                    <b>{match.score[0]}</b>
                    <i>:</i>
                    <b>{match.score[1]}</b>
                  </span>
                  <span className="team-name">{match.teams[1]}</span>
                  <ChevronDown size={15} />
                </>
              }
            >
              {(hide) => (
                <div className="menu-list match-list">
                  <div className="menu-head">切换比赛</div>
                  {demos.unique.map((m) => (
                    <Choice
                      key={m.id}
                      on={m.id === match.id}
                      action={() => {
                        hide()
                        void start(m.id)
                      }}
                    >
                      <span className="menu-label">
                        <b>{m.label}</b>
                        <small>
                          {mapTitle(m)} · {sourceNames[m.source]} · {m.rounds.length} 回合 · {m.score.join(' : ')}
                        </small>
                      </span>
                    </Choice>
                  ))}
                  <button
                    className="choice accent"
                    onClick={() => {
                      hide()
                      showPage('library')
                    }}
                  >
                    <Database size={15} /> 管理比赛库
                  </button>
                </div>
              )}
            </Pop>
            <i className="sep" />
            <Pop
              label="切换选手"
              align="left"
              className="context-picker"
              button={
                <>
                  <span className="avatar">
                    <UserRound size={16} />
                  </span>
                  <b className="nickname">{player.name}</b>
                  <ChevronDown size={15} />
                </>
              }
            >
              {(hide) => (
                <div className="menu-list players-menu">
                  {match.teams.map((team, side) => (
                    <div key={side}>
                      <div className="menu-head row spread">
                        {team}
                        <small>K / D</small>
                      </div>
                      {match.players
                        .filter((p) => p.squad === side)
                        .map((p) => (
                          <Choice
                            key={p.id}
                            on={p.id === player.id}
                            action={() => {
                              hide()
                              void start(match.id, p.id, page)
                            }}
                          >
                            <b>{p.name}</b>
                            <span className="mono small-count">
                              {p.kills} / {p.deaths}
                            </span>
                          </Choice>
                        ))}
                    </div>
                  ))}
                </div>
              )}
            </Pop>
            <span className="context-meta">
              {match.teams[player.squad]} <span className="dot-sep">·</span> {player.kills} K / {player.deaths} D
            </span>
          </div>
          <div className="context-side">
            <button
              type="button"
              role="switch"
              aria-label="全局忽略地图版本差异"
              aria-checked={ignoreMap}
              className="map-policy"
              title="全局忽略地图版本差异，仅放宽版本限制。估算时间将计入所有比赛、画幅、对比和导出，其他风险仍按原规则排除。"
              onClick={toggleMap}
            >
              <span aria-hidden="true" />
              {ignoreMap ? '已忽略地图版本' : match.mapMatch ? '忽略地图版本' : '忽略版本差异'}
            </button>
            <span className="local">
              <span /> 本地分析
            </span>
            <Pop
              label="设置统计画幅"
              className="context-picker aspect-control"
              button={
                <>
                  <Monitor size={15} />
                  <span>统计画幅</span>
                  <b>
                    {scope.aspect}
                    {scope.aspect === '4:3' ? ' 拉伸' : ''}
                  </b>
                  <ChevronDown size={14} />
                </>
              }
            >
              {(hide) => (
                <div className="menu-list aspect-menu">
                  <div className="menu-head">统计画幅</div>
                  {(['16:9', '4:3'] as const).map((a) => (
                    <button
                      key={a}
                      className="choice"
                      onClick={() => {
                        hide()
                        switchAspect(a)
                      }}
                    >
                      {a === '16:9' ? '16:9 原生 · 106.26°' : '4:3 拉伸 · 90°'}
                      {scope.aspect === a && <Check className="lime" size={15} />}
                    </button>
                  ))}
                  <p className="fine">按预设画幅分析。切换将载入对应的可见性、统计与独立标注。</p>
                </div>
              )}
            </Pop>
          </div>
        </section>
      )}
      {browsing && lib ? (
        <Suspense
          fallback={
            <div className="centered">
              <Progress job={null} />
            </div>
          }
        >
          <DemoLibrary
            library={lib}
            groups={demos.groups}
            selected={match?.id}
            choose={start}
            importFolder={() => setModal('folder')}
            edit={setModal}
            refresh={refreshLibrary}
          />
        </Suspense>
      ) : page === 'comparison' && statsLibrary ? (
        <Suspense
          fallback={
            <div className="centered">
              <Progress job={null} />
            </div>
          }
        >
          <Comparison
            library={statsLibrary}
            aspect={scope?.aspect ?? '16:9'}
            ignoreMap={ignoreMap}
            toggleIgnoreMap={toggleMap}
            initialPlayerId={player?.id}
            anchorMatchId={match?.id}
            openReport={(mid, pid, aspect, clip) =>
              void start(mid, pid, clip ? 'replay' : 'overview', aspect, clip)
            }
          />
        </Suspense>
      ) : err ? (
        <div className="centered">
          <Warn>{err}</Warn>
          <button className="secondary" onClick={() => (scope ? rerun((v) => v + 1) : location.assign('/'))}>
            重新加载
          </button>
        </div>
      ) : lib && !demos.unique.length ? (
        <Empty
          title={lib.matches.length ? '所有比赛均已归档' : '选择第一场比赛'}
          sub={
            lib.matches.length
              ? '在比赛库中恢复要统计的录像。'
              : '导入本地 CS2 竞技录像，查看逐次交火、压枪轨迹和全场数据。'
          }
        >
          <div className="row">
            <button className="primary" onClick={() => setModal('upload')}>
              <Plus /> 导入 Demo
            </button>
            {(!!lib.samples.length || !!lib.matches.length) && (
              <button className="secondary" onClick={() => showPage('library')}>
                <Layers /> 打开比赛库
              </button>
            )}
          </div>
        </Empty>
      ) : props && item ? (
        <Suspense
          fallback={
            <div className="centered">
              <Progress job={null} />
            </div>
          }
        >
          {page === 'replay' ? (
            <Replay
              {...props}
              key={scope!.mid + scope!.pid + scope!.aspect}
              selection={item}
              playlist={playlist}
              exitQueue={() => {
                setPlaylist(undefined)
                showPage(playlist?.origin ?? 'overview')
              }}
              lastTick={lastTick}
              edited={edited}
              reverse={reverse}
            />
          ) : page === 'overview' ? (
            <Overview {...props} ignoreMap={ignoreMap} toggleMap={toggleMap} key={scope!.mid + scope!.pid} />
          ) : page === 'spray' ? (
            <Spray
              {...props}
              key={scope!.mid + scope!.pid}
              library={statsLibrary!}
              selection={demos.selection(spraySelections[props.player.id])}
              setSelection={(ids) =>
                setSpraySelections((current) => {
                  const next = { ...current }
                  if (ids.size === 1 && ids.has(props.match.id)) delete next[props.player.id]
                  else next[props.player.id] = ids
                  return next
                })
              }
              openMatch={(mid) => void start(mid, props.player.id, 'overview', props.report.aspect)}
            />
          ) : (
            <History
              {...props}
              key={String(!!report?.ignoreMap)}
              library={statsLibrary!}
              select={start}
              selection={demos.selection(historySelection)}
              setSelection={setHistorySelection}
              openComparison={() => showPage('comparison')}
            />
          )}
        </Suspense>
      ) : (
        <div className="centered">
          <Progress job={job} />
        </div>
      )}
      {sample && (
        <Modal
          title={mapTitle(sample.source) + ' · 第 ' + sample.clip.round + ' 回合'}
          close={() => setSample(undefined)}
        >
          <p>
            {sample.clip.title} · Tick {sample.clip.focus}
          </p>
          <p className="fine">本地图仅支持数据分析。可在原始录像中按回合和 Tick 定位。</p>
        </Modal>
      )}
      {modal === 'help' && <Guide close={() => setModal(null)} />}
      {lib && modal && modal !== 'help' && (
        <ImportDialog
          library={lib}
          edit={typeof modal === 'object' ? modal : undefined}
          initialFolder={modal === 'folder'}
          openLibrary={() => {
            setModal(null)
            showPage('library')
          }}
          choose={start}
          refresh={refreshLibrary}
          close={() => setModal(null)}
        />
      )}
    </div>
  )
}
