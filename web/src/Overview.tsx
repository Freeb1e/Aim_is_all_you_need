import WeaponFilter, { PistolRoundFilter } from './WeaponFilter'
import { isPistolRound, matchesWeapon } from './weapons'
import { AimStyle } from './AimStyle'
import { isAimSample } from './aimComparisonMetrics'
import { useMemo, useState } from 'react'
import {
  ArrowUpRight,
  ChartNoAxesColumn,
  ChevronRight,
  Download,
  Eye,
  Lightbulb,
  ScanLine,
  Timer,
  TrendingUp,
} from 'lucide-react'
import type { DashboardProps, Duel, Jitter, Match, Report, OpenClip } from './types'
import {
  clock,
  deg,
  fromJitter,
  getMedian,
  inspect,
  modes,
  ms,
  nickname,
  pct,
  place,
  results,
  rnum,
  show,
} from './format'
import { Empty, Field, Stat, Tip, Toggle } from './ui'
import { LocationCard } from './Plan'
import { reportUrl } from './api'
import { DrillDialog, rowsFor, type Drill, type Explore } from './Drill'
import { flags, fromBurst, supportsReplay } from './format'

const groupOrder = ['hold', 'adjust', 'holdFlick', 'flick', 'track', 'preaim', 'transfer', 'prefire', 'unknown']

export function Filters({
  report,
  side,
  setSide,
  selected,
  setSelected,
  pistolOnly,
  setPistolOnly,
}: {
  report: Report
  side: string
  setSide: (v: string) => void
  selected: string[]
  setSelected: (v: string[]) => void
  pistolOnly: boolean
  setPistolOnly: (v: boolean) => void
}) {
  const guns = [
    ...new Set([...report.duels, ...report.groups, ...report.windows].map((b) => b.weapon).filter(Boolean)),
  ]
  return (
    <div className="row filter-row">
      <Toggle
        label="阵营"
        value={side}
        set={setSide}
        items={[
          ['', '全场'],
          ['CT', 'CT'],
          ['T', 'T'],
        ]}
      />
      <WeaponFilter weapons={guns} value={selected} onChange={setSelected} />
      <PistolRoundFilter checked={pistolOnly} onChange={setPistolOnly} />
    </div>
  )
}

function Opportunities({
  player,
  duels,
  match,
  open,
  explore,
}: {
  player: DashboardProps['player']
  duels: Duel[]
  match: Match
  open: OpenClip
  explore: Explore
}) {
  const [view, setView] = useState('time')
  const [mode, setMode] = useState<string>('all')
  const groups = groupOrder.map((k) => ({ mode: k, items: duels.filter((d) => d.mode === k) }))
  const display =
    mode === 'all'
      ? duels
      : duels.filter((d) => (mode === 'holds' ? d.held : mode === 'flicks' ? d.fast : d.mode === mode))
  const [limit, increase] = useState(7)
  return (
    <section className="pane dash-card">
      <div className="row spread">
        <h2>架枪与拉枪</h2>
        <Tip text="主分类互斥。架枪起手与快速拉枪是可重叠的动作标签。时间和角度只使用满足条件的目标片段，点击任一行查看明细。" />
      </div>
      <Toggle
        small
        label="分类指标"
        value={view}
        set={setView}
        items={[
          ['time', '交火时序'],
          ['aim', '定位与过冲'],
          ['start', '首见覆盖'],
        ]}
      />
      {view === 'time' && (
        <AimStyle
          players={[{ id: player.id, name: player.name, duels: duels.filter(isAimSample) }]}
          onInspect={(label, samples) =>
            explore({
              title: label + ' · 交火风格',
              hint: '当前筛选下已判定且开枪的片段。',
              rows: rowsFor(samples, match),
            })
          }
        />
      )}
      <div className="table-scroll breakdown">
        <table className="matrix">
          <thead>
            <tr>
              <th>主分类</th>
              <th>样本</th>
              <th>可计时</th>
              {(view === 'time'
                ? ['预瞄偏差', '启动延迟', '定位耗时', '首发命中']
                : view === 'aim'
                  ? ['角速度', '过冲频次', '过冲幅度', '回拉用时']
                  : ['身体区', '头区', '未开枪', '首伤用时']
              ).map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups
              .filter((g) => g.items.length)
              .map(({ mode: k, items: l }) => {
                const ok = l.filter((d) => d.timed),
                  first = ok.filter((d) => d.firstHit != null)
                const median = (vals: (number | null)[], fmt: (n: number | null) => string) => (
                  <td>
                    {fmt(getMedian(vals))} <small>({vals.filter((x) => x != null).length})</small>
                  </td>
                )
                const ratio = (vals: (boolean | null)[]) => {
                  const n = vals.filter((x) => x != null).length
                  return (
                    <td>
                      {pct(vals.filter(Boolean).length, n)} <small>({n})</small>
                    </td>
                  )
                }
                return (
                  <tr
                    key={k}
                    className={k === mode ? 'selected' : ''}
                    onClick={() => setMode(k === mode ? 'all' : k)}
                  >
                    <td>
                      <button>
                        {modes[k]} <ChevronRight size={13} />
                      </button>
                    </td>
                    <td>{l.length}</td>
                    <td>{ok.length}</td>
                    {view === 'time' ? (
                      <>
                        {median(
                          ok.map((d) => d.startError),
                          deg,
                        )}
                        {median(
                          ok.map((d) => d.startMs),
                          ms,
                        )}
                        {median(
                          ok.map((d) => d.acquireMs),
                          ms,
                        )}
                        {ratio(first.map((d) => d.firstHit))}
                      </>
                    ) : view === 'aim' ? (
                      <>
                        {median(
                          ok.map((d) => d.turnSpeed),
                          (n) => show(n, 0, ' °/s'),
                        )}
                        {ratio(ok.map((d) => (d.overshoot == null ? null : d.overshoot > 0)))}
                        {median(
                          ok.map((d) => d.overshoot || null),
                          deg,
                        )}
                        {median(
                          ok.map((d) => d.recoveryMs),
                          ms,
                        )}
                      </>
                    ) : (
                      <>
                        {ratio(ok.map((d) => d.already))}
                        {ratio(ok.map((d) => d.alreadyHead))}
                        {ratio(ok.map((d) => !d.shots.length))}
                        {median(
                          ok.map((d) => d.hitMs),
                          ms,
                        )}
                      </>
                    )}
                  </tr>
                )
              })}
          </tbody>
        </table>
      </div>
      <p className="fine">
        括号为各项有效样本数，时长和角度取中位数。
        {view === 'aim' ? '过冲幅度只统计已确认过冲的候选。' : '选择分类可查看对应片段。'}
      </p>
      {!duels.length && <Empty title="暂无此条件下的片段" />}
      <div className="row spread group-filter">
        <button
          className="text-btn"
          onClick={() =>
            explore({
              title: modes[mode] || '片段明细',
              hint: '点击任意一段开始，方括号键可按顺序切换。',
              rows: rowsFor(display, match),
            })
          }
        >
          {modes[mode] || '片段明细'} <small className="num-hint">{display.length}</small>
          <ArrowUpRight size={14} />
        </button>
        <Toggle
          small
          value={mode}
          set={setMode}
          label="动作标签"
          items={[
            ['all', '全部'],
            ['holds', '架枪起手'],
            ['flicks', '快速拉枪'],
          ]}
        />
      </div>
      {display.slice(0, limit).map((d) => (
        <button className="wide-row" key={d.id} onClick={() => open(inspect(d))}>
          <span className={'r-tag ' + d.side}>{rnum(d.round)}</span>
          <b>{nickname(match, d.target)}</b>
          <span>{place(d.place)}</span>
          <span>{modes[d.mode]}</span>
          <span className={'result ' + d.outcome}>{results[d.outcome]}</span>
          <ArrowUpRight size={15} />
        </button>
      ))}
      {display.length > limit && (
        <button className="text-btn more" onClick={() => increase(limit + 15)}>
          展开更多
        </button>
      )}
    </section>
  )
}

function Stability({
  windows,
  open,
  report,
  side,
  limited,
  explore,
}: {
  windows: Jitter[]
  open: OpenClip
  report: Report
  side: string
  limited: boolean
  explore: Explore
}) {
  const [kind, set] = useState<string>('still')
  const [round, focus] = useState<number>()
  const pool = windows.filter((w) => w.kind === kind && w.quality)
  const series = report.rounds
    .filter((r) => !side || r.side === side)
    .map((r) => {
      const items = pool.filter((w) => w.round === r.round)
      return {
        round: r.round,
        median: getMedian(items.map((w) => w.rms)),
        p90: getMedian(
          items.map((w) => w.rms),
          0.9,
        ),
        n: items.length,
      }
    })
  const selected = pool.filter((w) => !round || w.round === round)
  const max = Math.max(0.01, ...series.map((x) => x.p90 || 0))
  const take = selected
    .slice()
    .sort((a, b) => b.rms - a.rms)
    .slice(0, 5)
  return (
    <section className="pane dash-card stability">
      <div className="row spread">
        <h2>视角稳定性</h2>
        <Tip text="按 0.5 秒窗口去除线性转向，计算剩余角位移的均方根。排除开火、受击、闪光、明显转身和更新不足。数值仍可能来自主动微调，不能推断生理手抖。" />
      </div>
      <div className="row spread stability-tabs">
        <Toggle
          label="时段"
          small
          value={kind}
          set={(v) => {
            set(v)
            focus(undefined)
          }}
          items={[
            ['still', '静止架枪'],
            ['mobile', '移动预瞄'],
            ['follow', '稳定跟随'],
          ]}
        />
        <span className="fine">{selected.length} 个有效窗口</span>
      </div>
      <div className="metric-strip">
        <Stat label="角波动 RMS · P50" value={show(getMedian(selected.map((w) => w.rms)), 3, '°')} color="lime" />
        <Stat label="横向" value={show(getMedian(selected.map((w) => w.x)), 3, '°')} />
        <Stat label="纵向" value={show(getMedian(selected.map((w) => w.y)), 3, '°')} />
      </div>
      <div className="stability-extra">
        <span>
          合成 P90{' '}
          <b>
            {show(
              getMedian(
                selected.map((w) => w.rms),
                0.9,
              ),
              3,
              '°',
            )}
          </b>
        </span>
        <span>
          漂移 <b>{show(getMedian(selected.map((w) => w.drift)), 1, ' °/s')}</b>
        </span>
        <span>
          反向 <b>{show(getMedian(selected.map((w) => w.reversals)), 1, ' 次/s')}</b>
        </span>
        {kind === 'follow' && (
          <span>
            相对 RMS <b>{show(getMedian(selected.map((w) => w.relative)), 3, '°')}</b> (
            {selected.filter((w) => w.relative != null).length})
          </span>
        )}
      </div>
      <div className="row spread caption">
        <span>每回合角波动</span>
        <span className="row">
          <i className="swatch bar-lime" />
          P50 <i className="swatch bar-dim" />
          P90
        </span>
      </div>
      <div className="jitter-chart">
        {series.map((v) => (
          <button
            key={v.round}
            onClick={() => focus(v.round === round ? undefined : v.round)}
            className={v.round === round ? 'selected' : ''}
            title={rnum(v.round) + ' · ' + v.n + ' 个窗口 · ' + show(v.median, 3, '°')}
          >
            <span className="bars">
              <i style={{ height: pct(v.p90 ?? 0, max) }} />
              <b style={{ height: pct(v.median ?? 0, max) }} />
            </span>
            <small>{v.round}</small>
          </button>
        ))}
      </div>
      <div className="row spread peak-title">
        <h3>{round ? rnum(round) + ' · ' : ''}波动较大时段</h3>
        {round && (
          <button onClick={() => focus(undefined)} className="text-btn">
            所有回合
          </button>
        )}
      </div>
      {take.length ? (
        take.map((w) => (
          <button key={w.tick} className="peak-row" onClick={() => open(fromJitter(w))}>
            <span className={'r-tag ' + w.side}>{rnum(w.round)}</span>
            <span>{place(w.place)}</span>
            <small className="mono">T {w.tick}</small>
            <b>{show(w.rms, 3, '°')}</b>
            <ArrowUpRight size={14} />
          </button>
        ))
      ) : (
        <Empty title="暂无有效窗口" />
      )}
      {!!selected.length && (
        <button
          className="text-btn more"
          onClick={() =>
            explore({
              title: '稳定性窗口',
              hint: '按去趋势后的角波动排序。重叠窗口可回放查看原始与去趋势曲线。',
              rows: selected.map((w) => ({
                item: fromJitter(w),
                side: w.side,
                primary: place(w.place) + ' · ' + w.weapon,
                secondary: 'tick ' + w.tick + ' · ' + w.updates + ' 次视角更新',
                value: show(w.rms, 3, '°'),
                sort: w.rms,
              })),
            })
          }
        >
          查看 {selected.length} 个窗口 <ArrowUpRight size={13} />
        </button>
      )}
      <p className="fine">
        含未交火的持枪时间。去趋势后残差越大，视角波动越大。
        {!limited &&
          '本次筛选持枪 ' +
            clock(report.rounds.filter((r) => !side || side === r.side).reduce((a, b) => a + b.held, 0)) +
            '。'}
      </p>
    </section>
  )
}

type Finding = { title: string; text: string; list: Duel[]; base: number; score: (d: Duel) => number }
export function practice(duels: Duel[]): Finding[] {
  const valid = duels.filter(isAimSample)
  const cases: Finding[] = []
  const item = (
    title: string,
    text: string,
    filter: (d: Duel) => boolean,
    base: Duel[],
    score: (d: Duel) => number,
  ) => {
    const list = base.filter(filter).sort((a, b) => score(b) - score(a))
    if (list.length) cases.push({ title, text, list, base: base.length, score })
  }
  const head = valid.filter((d) => d.startOffset && !d.flags.includes('body') && d.headWidth != null)
  item(
    '头线偏低',
    '对照首见帧，沿同一条路线练习高低差预瞄。',
    (d) => d.startOffset![1] < -Math.max(0.7, d.headWidth! * 0.8),
    head,
    (d) => -d.startOffset![1],
  )
  item(
    '首发移动较快',
    '逐发检查急停时序。速度较高只提示风险，不证明打空原因。',
    (d) => d.firstSpeed! > 90,
    valid.filter((d) => d.firstSpeed != null && !d.firstAir && ['M4A4', 'M4A1-S', 'AK-47'].includes(d.weapon)),
    (d) => d.firstSpeed!,
  )
  item(
    '定位后回拉',
    '观察首次停点，练习同一角度的制动与微调。',
    (d) => d.overshoot! > 0.15,
    valid.filter((d) => d.overshoot != null),
    (d) => d.overshoot!,
  )
  item(
    '进区前已开枪',
    '对照首发与进入目标区的先后，练习短距离确认后击发。',
    (d) => d.triggerMs! < -50,
    valid.filter((d) => d.triggerMs != null),
    (d) => -d.triggerMs!,
  )
  item(
    '预瞄横向差距大',
    '查看架点留量和敌人的移动方向，区分宽拉与小身位。',
    (d) => Math.abs(d.startOffset![0]) > 4,
    head,
    (d) => Math.abs(d.startOffset![0]),
  )
  return cases.sort((a, b) => b.list.length - a.list.length).slice(0, 3)
}
function Training({
  duels,
  open,
  match,
  explore,
}: {
  duels: Duel[]
  open: OpenClip
  match: Match
  explore: Explore
}) {
  const findings = practice(duels)
  return (
    <section className="pane dash-card training">
      <div className="row spread">
        <h2>值得回看的动作</h2>
        <Lightbulb className="lime" size={18} />
      </div>
      {findings.map((f) => (
        <div className="finding" key={f.title}>
          <div className="row spread">
            <button
              className="row finding-title"
              onClick={() =>
                explore({ title: f.title, hint: f.text, rows: rowsFor(f.list, match, undefined, f.score) })
              }
            >
              {f.title}
              <ArrowUpRight size={14} />
            </button>
            <b className="mono">
              {f.list.length} / {f.base}
            </b>
          </div>
          <p>{f.text}</p>
          <div className="chips">
            {f.list.slice(0, 3).map((d) => (
              <button key={d.id} onClick={() => open(inspect(d))}>
                {rnum(d.round)} · {nickname(match, d.target)} <ArrowUpRight size={12} />
              </button>
            ))}
          </div>
        </div>
      ))}
      {!findings.length && <Empty title="没有足够证据给出建议" />}
      <p className="fine">基于明确规则的复核提示，分母只统计该项可判断的交火。少量样本只用于定位片段。</p>
    </section>
  )
}

export default function Overview({
  match,
  player,
  report,
  open,
  toggleMap,
  ignoreMap,
}: DashboardProps & { toggleMap: () => void; ignoreMap: boolean }) {
  const hasDamage = !!match.rawCounts.player_hurt
  const [side, setSide] = useState(''),
    [selected, setSelected] = useState<string[]>([]),
    [pistolOnly, setPistolOnly] = useState(false)
  const [half, setHalf] = useState('all')
  const [area, setArea] = useState(''),
    [distance, setDistance] = useState('')
  const [drill, explore] = useState<Drill>()
  const places = [
    ...new Set([...report.duels, ...report.groups, ...report.windows].map((d) => d.place).filter(Boolean)),
  ].sort()
  const applies = (r: number) =>
    (!pistolOnly || isPistolRound(r)) &&
    (half === 'all' || (half === '1' ? r <= 12 : half === '2' ? r > 12 && r <= 24 : r > 24))
  const base = <T extends { side: string; weapon: string; round: number; place: string }>(d: T) =>
    (!side || d.side === side) &&
    matchesWeapon(d.weapon, selected) &&
    applies(d.round) &&
    (!area || d.place === area)
  const duels = report.duels.filter(
    (d) =>
      base(d) &&
      !d.ignored &&
      (!distance ||
        (distance === 'near'
          ? d.distance <= 500
          : distance === 'mid'
            ? d.distance > 500 && d.distance <= 1200
            : d.distance > 1200)),
  )
  const win = report.windows.filter(base),
    groups = report.groups.filter(base)
  const timed = duels.filter((d) => d.timed)
  const first = timed.filter((d) => d.firstHit != null)
  const inspectAll = (
    title: string,
    pool: Duel[],
    hint: string,
    value?: (d: Duel) => string,
    sort?: (d: Duel) => number,
    ev?: string,
  ) => explore({ title, hint, rows: rowsFor(pool, match, value, sort, ev) })
  const firearm = () =>
    explore({
      title: '每发伤害命中率',
      hint: '按时间列出所有射击，包括无目标扫射和击杀后续射。统计只按每发是否伤到敌人计数。',
      rows: groups.flatMap((g) =>
        g.points.map((p) => ({
          item: fromBurst(g, p.tick),
          side: g.side,
          primary: g.weapon + ' · 第 ' + p.seq + ' 发',
          secondary: place(g.place) + ' · tick ' + p.tick + (p.postKill ? ' · 击杀后续射' : ''),
          value: !hasDamage ? '缺伤害记录' : p.hit ? p.damage + ' DMG' : '无伤害',
          sort: -p.tick,
        })),
      ),
    })
  const outcomes = Object.keys(results)
    .filter((k) => (hasDamage ? k !== 'unconfirmed' : k !== 'miss'))
    .map((k) => ({ key: k, list: duels.filter((d) => d.outcome === k) }))
  const list = useMemo(
    () => report.rounds.filter((r) => (!side || r.side === side) && applies(r.round)),
    [report, side, half, pistolOnly],
  )
  return (
    <main className="dashboard">
      <div className="page-heading">
        <div>
          <span className="eyebrow">MATCH REPORT　/　{player.name}</span>
          <h1>整场报告</h1>
        </div>
        <div className="row wrap">
          <Field
            label="阶段"
            value={half}
            onChange={setHalf}
            options={[
              ['all', '全部阶段'],
              ['1', '上半场'],
              ['2', '下半场'],
              ['ot', '加时'],
            ]}
          />
          <Field
            label="区域"
            value={area}
            onChange={setArea}
            options={[['', '全部区域'], ...places.map((s): [string, string] => [s, place(s)])]}
          />
          <Filters {...{ report, side, setSide, selected, setSelected, pistolOnly, setPistolOnly }} />
          <a href={reportUrl(report, 'export')} className="secondary" download>
            <Download />
            导出全场
          </a>
        </div>
      </div>
      {!supportsReplay(match) && (
        <p className="fine">当前地图支持数据分析和选手对比。点击样本可查看回合与 Tick。</p>
      )}
      {!match.mapMatch && (
        <label className="estimate-toggle checkbox">
          <input type="checkbox" checked={ignoreMap} onChange={toggleMap} />
          全局忽略地图版本差异 · 将近似时间计入所有比赛、选手对比、趋势和导出，其他筛选条件不变
        </label>
      )}
      {!hasDamage && <p className="risk-note">这份录像缺少玩家伤害事件，命中率和伤害无法判断。</p>}
      <section className="pane overview-stats">
        <Stat
          label="交火与接触"
          action={() => inspectAll('交火与接触', duels, '当前条件的所有片段，含未开火的接触。')}
          value={duels.length}
          detail={timed.length + ' 次可计时'}
        />
        <Stat
          label="预瞄偏差"
          action={() =>
            inspectAll(
              '预瞄偏差',
              timed.filter((d) => d.startError != null),
              '按首次稳定露头时的角度偏差从大到小排序。',
              (d) => deg(d.startError),
              (d) => d.startError!,
              'head',
            )
          }
          value={deg(getMedian(timed.map((d) => d.startError)))}
          detail={'稳定露头 · ' + timed.filter((d) => d.startError != null).length + ' 次'}
        />
        <Stat
          label="首发用时"
          action={() =>
            inspectAll(
              '首发用时',
              timed.filter((d) => d.fireMs != null),
              '按稳定可见到首发的间隔排序。较长的等待可能是战术选择。',
              (d) => ms(d.fireMs),
              (d) => d.fireMs!,
              'visible',
            )
          }
          value={ms(getMedian(timed.map((d) => d.fireMs)))}
          detail={'稳定可见 · ' + timed.filter((d) => d.fireMs != null).length + ' 次'}
        />
        <Stat
          label="首发命中"
          action={() =>
            inspectAll(
              '首发命中',
              first,
              '按时间列出可计时且首发结果明确的样本。',
              (d) => (d.firstHit ? '命中' : '未命中'),
              undefined,
              'fire',
            )
          }
          color="lime"
          value={pct(first.filter((d) => d.firstHit).length, first.length, 1)}
          detail={first.filter((d) => d.firstHit).length + ' / ' + first.length + ' 次'}
        />
        <Stat
          label="每发伤害命中率"
          action={firearm}
          value={
            !hasDamage
              ? '—'
              : pct(
                  groups.reduce((a, g) => a + g.hits, 0),
                  groups.reduce((a, g) => a + g.count, 0),
                  1,
                )
          }
          detail={groups.reduce((a, g) => a + g.count, 0) + ' 发 · 含无目标射击'}
        />
      </section>
      <div className="row wrap scope-line">
        <span>仅筛选交火距离</span>
        <Toggle
          small
          label="交火距离"
          value={distance}
          set={setDistance}
          items={[
            ['', '全部'],
            ['near', '≤ 500'],
            ['mid', '501–1200'],
            ['far', '> 1200 HU'],
          ]}
        />
        <span className="spacer" />
        <span>预瞄偏差与首发用时取中位数 · 枪械和稳定性不限制距离</span>
      </div>
      <div className="report-grid">
        <div className="stack">
          <section className="pane dash-card">
            <div className="row spread">
              <h2>交火结果</h2>
              <span className="fine row">
                <ChartNoAxesColumn size={14} />
                {list.length} 个回合
              </span>
            </div>
            <p className="fine">击杀和阵亡只计枪械交火。顶部 K / D 包含道具等其他原因。</p>
            <div className="outcome-bar">
              {outcomes
                .filter((o) => o.list.length)
                .map((o) => (
                  <button
                    key={o.key}
                    className={'fill ' + o.key}
                    title={results[o.key] + '　' + o.list.length}
                    style={{ width: pct(o.list.length, duels.length, 3) }}
                    onClick={() => inspectAll(results[o.key], o.list, '按回合查看此结果的全部片段。')}
                  />
                ))}
            </div>
            <div className="outcome-key">
              {outcomes.map((o) => (
                <button
                  key={o.key}
                  disabled={!o.list.length}
                  onClick={() => inspectAll(results[o.key], o.list, '按回合查看此结果的全部片段。')}
                >
                  <i className={'fill ' + o.key} />
                  {results[o.key]}
                  <b>{o.list.length}</b>
                </button>
              ))}
            </div>
            <p className="fine">每段按最终结果归类，点击可查看全部例子。未开枪的接触不计为一次打空。</p>
          </section>
          <Opportunities player={player} duels={duels} match={match} open={open} explore={explore} />
          <section className="pane dash-card">
            <div className="row spread">
              <h2>需要核对的样本</h2>
              <small>同一片段可能包含多项</small>
            </div>
            <div className="chips">
              {Object.entries(flags).map(([key, name]) => {
                const pool = duels.filter((d) => d.flags.includes(key))
                return pool.length ? (
                  <button key={key} onClick={() => inspectAll(name, pool, '标记是核查线索，不代表瞄准失误。')}>
                    {name}　{pool.length}
                  </button>
                ) : null
              })}
              {[
                ['分类临界', duels.filter((d) => d.borderline)],
                ['未开枪', duels.filter((d) => !d.shots.length)],
                ['未及开枪阵亡', duels.filter((d) => d.outcome === 'death' && !d.shots.length)],
                ['已标注', duels.filter((d) => d.review)],
              ].map(
                ([label, pool]) =>
                  Array.isArray(pool) &&
                  typeof label === 'string' &&
                  pool.length > 0 && (
                    <button key={label} onClick={() => inspectAll(label, pool, '点击回看具体时机和身位。')}>
                      {label}　{pool.length}
                    </button>
                  ),
              )}
            </div>
          </section>
          {supportsReplay(match) && <LocationCard duels={duels} match={match} open={open} />}
        </div>
        <div className="stack">
          <Stability
            key={JSON.stringify([side, selected, half, pistolOnly, area])}
            windows={win}
            open={open}
            report={{ ...report, rounds: list }}
            side={side}
            limited={!!(selected.length || area)}
            explore={explore}
          />
          <Training duels={duels} match={match} open={open} explore={explore} />
        </div>
      </div>
      <section className="pane dash-card quality">
        <h2>数据口径</h2>
        <div className="row wrap">
          <span>
            <Eye />
            地图几何 {match.mapMatch ? '补丁匹配' : '版本近似'}
          </span>
          <span>
            <Timer />
            {show(match.interval * match.step * 1000, 3, ' ms')} 采样
          </span>
          <span>
            <TrendingUp />
            统计画幅 {report.aspect}
          </span>
          <span>
            <ScanLine />v{report.algorithm} · 修订 {report.revision}
          </span>
        </div>
        <p className="fine">
          本次筛选有 {duels.length - timed.length}{' '}
          个片段缺少可靠的计时条件。按稳定可见而非人的主观意识开始计时。未及开枪、无命中和无有效露头分别保留空值。长回合不加权。时间单位为毫秒，角度单位为度。
        </p>
      </section>
      {drill && <DrillDialog data={drill} clear={() => explore(undefined)} open={open} />}
    </main>
  )
}
