import WeaponFilter, { PistolRoundFilter } from './WeaponFilter'
import { isPistolRound, matchesWeapon } from './weapons'
import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, ChartNoAxesCombined, Check, Download, GitCompareArrows } from 'lucide-react'
import { historyFor, loadReport, reportUrl } from './api'
import type { DashboardProps, Duel, Job, Library, Page, Player, Summary } from './types'
import { deg, inspect, ms, pct, place, rnum, show, sourceNames } from './format'
import { CSVExport, HistoryGraph } from './Export'
import MatchFilter from './MatchFilter'
import { Empty, Field, Progress, Stat, Tip, Warn } from './ui'

function matchTotals(players: Player[]) {
  const sum = (key: 'rounds' | 'kills' | 'deaths' | 'assists' | 'damage' | 'rwsTotal') =>
    players.reduce((total, p) => total + (p[key] ?? 0), 0)
  const rounds = sum('rounds')
  const rate = (key: 'damage' | 'rwsTotal') =>
    rounds > 0 && players.every((p) => p[key] != null) ? sum(key) / rounds : null
  return {
    rounds,
    record: `${sum('kills')} / ${sum('deaths')} / ${players.every((p) => p.assists != null) ? sum('assists') : '—'}`,
    adr: show(rate('damage')),
    rws: show(rate('rwsTotal'), 2),
  }
}

export default function History({
  report,
  match,
  player,
  library,
  select,
  open,
  openComparison,
  selection,
  setSelection,
}: DashboardProps & {
  library: Library
  select: (mid: string, pid?: string, page?: Page) => Promise<void>
  openComparison: () => void
  selection: ReadonlySet<string> | null
  setSelection: (ids: Set<string>) => void
}) {
  const [history, setHistory] = useState<{ mid: string; summary: Summary | null }[]>([])
  const [job, onJob] = useState<Job | null>(null),
    [error, fail] = useState('')
  const [selectedWeapons, setWeapons] = useState<string[]>([]),
    [pistolOnly, setPistolOnly] = useState(false),
    [distance, setRange] = useState(''),
    [mode, setMode] = useState('')
  const [bump, reload] = useState(0)
  const matches = useMemo(
    () =>
      library.matches
        .filter((m) => m.players.some((p) => p.id === player.id))
        .sort((a, b) => a.modified - b.modified),
    [library.matches, player.id],
  )
  const selected = selection ?? new Set(matches.map((m) => m.id))
  const selectedMatches = matches.filter((m) => selected.has(m.id))
  const activeIds = new Set(selectedMatches.map((m) => m.id))
  const selectedHistory = history.filter((h) => activeIds.has(h.mid))
  const scoreboards = selectedMatches.map((m) => {
    const participant = m.players.find((p) => p.id === player.id)!
    return { participant, teammates: m.players.filter((p) => p.squad === participant.squad) }
  })
  const totals = matchTotals(scoreboards.map(({ participant }) => participant))
  const peers = (scoreboards.at(-1)?.teammates ?? []).flatMap((teammate) => {
    const entries = scoreboards.map(({ teammates }) => teammates.find((p) => p.id === teammate.id))
    return teammate.id !== player.id && entries.every((entry) => entry !== undefined)
      ? [{ id: teammate.id, name: teammate.name, ...matchTotals(entries) }]
      : []
  })
  const openMatch = (id: string) => void select(id, player.id, 'overview')
  useEffect(() => {
    let stale = false
    historyFor(report)
      .then((h) => {
        if (!stale) setHistory(h)
      })
      .catch((e) => {
        if (!stale) fail(e.message)
      })
    return () => {
      stale = true
    }
  }, [report, bump])
  const run = async (mid: string) => {
    fail('')
    try {
      await loadReport({ mid, pid: player.id, aspect: report.aspect, ignoreMap: report.ignoreMap }, onJob)
      reload((v) => v + 1)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      onJob(null)
    }
  }
  const subset = (d: Duel) =>
    matchesWeapon(d.weapon, selectedWeapons) &&
    (!pistolOnly || isPistolRound(d.round)) &&
    (!mode || (mode === 'hold' ? d.held : mode === 'fast' ? d.fast : d.front === 'exchange')) &&
    (!distance ||
      (distance === 'near'
        ? d.distance <= 500
        : distance === 'mid'
          ? d.distance > 500 && d.distance <= 1200
          : d.distance > 1200))
  const guns = [...new Set(report.duels.map((d) => d.weapon).filter(Boolean))]
  const good = report.duels.filter((d) => !d.ignored && d.timed && d.firstHit && subset(d)).slice(0, 5)
  return (
    <main className="dashboard">
      <div className="page-heading">
        <div>
          <span className="eyebrow">PLAYER HISTORY　/　{player.name}</span>
          <h1>选手趋势</h1>
        </div>
        <div className="row wrap">
          <button className="secondary" onClick={openComparison}>
            <GitCompareArrows /> 打开选手对比
          </button>
          <CSVExport match={match} report={report} />
          <a className="secondary" href={reportUrl(report, 'export')} download>
            <Download />
            导出当前报告
          </a>
        </div>
      </div>
      {error && <Warn>{error}</Warn>}
      <div className="stack">
        <MatchFilter
          matches={matches}
          playerId={player.id}
          current={match.id}
          selected={selected}
          onSelectionChange={setSelection}
          openMatch={openMatch}
        />
        <section className="pane dash-card" aria-labelledby="selected-match-stats">
          <div className="row spread wrap">
            <h2 id="selected-match-stats" className="row">
              已选对局统计 <span className="num-hint">{selectedMatches.length} 局</span>
            </h2>
            <Tip text="战绩为击杀、死亡、助攻。ADR 和 RWS 按所选对局的总回合数加权。RWS 只记胜局贡献，按有效伤害和爆包或拆包分配。数据缺失时显示 —。" />
          </div>
          {selectedMatches.length ? (
            <>
              <div className="metric-strip">
                <Stat label="击杀 / 死亡 / 助攻" value={totals.record} detail={`${totals.rounds} 个回合`} />
                <Stat label="ADR" value={totals.adr} detail="每回合伤害" />
                <Stat label="RWS" value={totals.rws} detail="每回合胜局贡献" color="lime" />
              </div>
              {!!peers.length && (
                <div className="table-scroll">
                  <table className="matrix" aria-label="所选对局同队选手对比">
                    <thead>
                      <tr>
                        <th scope="col">同队选手</th>
                        <th scope="col">回合</th>
                        <th scope="col">K / D / A</th>
                        <th scope="col">ADR</th>
                        <th scope="col">RWS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[{ id: player.id, name: player.name, ...totals }, ...peers].map((p) => (
                        <tr key={p.id} className={p.id === player.id ? 'selected' : undefined}>
                          <td>{p.name}</td>
                          <td>{p.rounds}</td>
                          <td>{p.record}</td>
                          <td>{p.adr}</td>
                          <td>{p.rws}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="fine">仅汇总在每一局所选对局中都与你同队的选手。</p>
                </div>
              )}
            </>
          ) : (
            <Empty title="请在上方选择要统计的对局" />
          )}
        </section>
        {!!selectedMatches.length && (
          <section className="pane dash-card">
            <div className="row spread">
              <h2 className="row">
                <ChartNoAxesCombined size={18} className="lime" />
                所选对局的瞄准趋势
              </h2>
              <Tip text="按录像文件修改时间排序。所有比赛采用当前统计画幅，比率带各自分母。" />
            </div>
            {selectedMatches.length > 1 && (
              <HistoryGraph
                matches={selectedMatches}
                history={selectedHistory}
                current={match.id}
                select={openMatch}
              />
            )}
            {job && <Progress job={job} />}
            <div className="table-scroll">
              <table className="matrix history-table">
                <thead>
                  <tr>
                    <th>比赛</th>
                    <th>来源</th>
                    <th>有效交火</th>
                    <th>预瞄偏差</th>
                    <th>首发用时</th>
                    <th>首发命中</th>
                    <th>静稳 RMS</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {selectedMatches.map((m) => {
                    const s = selectedHistory.find((h) => h.mid === m.id)?.summary
                    return (
                      <tr
                        key={m.id}
                        className={m.id === match.id ? 'selected' : ''}
                        onClick={() => {
                          if (s) openMatch(m.id)
                        }}
                      >
                        <td>
                          <button>
                            {m.label} {m.id === match.id && <Check size={14} />}
                          </button>
                          <small>
                            {m.score.join(' : ')} · 文件日期 {new Date(m.modified).toLocaleDateString('zh-CN')}
                          </small>
                        </td>
                        <td>{sourceNames[m.source]}</td>
                        {s ? (
                          <>
                            <td>
                              {s.timed} / {s.contacts}
                            </td>
                            <td>{deg(s.startError)}</td>
                            <td>{ms(s.fireMs)}</td>
                            <td>
                              {pct(s.firstHits, s.firstN)} <small>({s.firstN})</small>
                            </td>
                            <td>{show(s.jitter, 3, '°')}</td>
                            <td>
                              <ArrowUpRight size={14} />
                            </td>
                          </>
                        ) : (
                          <td colSpan={6}>
                            <button className="text-btn" disabled={!!job} onClick={() => run(m.id)}>
                              生成报告
                            </button>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="fine">计时统计使用有效目标片段。对比不同场次时请留意对枪情境。</p>
          </section>
        )}
        <section className="pane dash-card">
          <div className="row spread">
            <h2>首发命中的例子</h2>
            <span className="num-hint">{player.name}</span>
          </div>
          <div className="history-example-filters">
            <WeaponFilter weapons={guns} value={selectedWeapons} onChange={setWeapons} />
            <PistolRoundFilter checked={pistolOnly} onChange={setPistolOnly} />
            <Field
              label="距离"
              value={distance}
              onChange={setRange}
              options={[
                ['', '全部'],
                ['near', '≤500 HU'],
                ['mid', '501–1200 HU'],
                ['far', '>1200 HU'],
              ]}
            />
            <Field
              label="情境"
              value={mode}
              onChange={setMode}
              options={[
                ['', '全部'],
                ['hold', '架枪起手'],
                ['fast', '快速拉枪'],
                ['front', '互相交火'],
              ]}
            />
          </div>
          {good.map((d) => (
            <button className="peak-row" key={d.id} onClick={() => open(inspect(d))}>
              <span className={'r-tag ' + d.side}>{rnum(d.round)}</span>
              <span>{place(d.place)}</span>
              <small>{d.weapon}</small>
              <b>{ms(d.fireMs)}</b>
              <ArrowUpRight size={14} />
            </button>
          ))}
          {!good.length && <Empty title="当前条件下没有首发命中的片段" />}
          <p className="fine">
            从相同条件下的成功动作找参照。复练时固定点位、枪械与出人方式，比较下一场的同项记录。
          </p>
        </section>
      </div>
    </main>
  )
}
