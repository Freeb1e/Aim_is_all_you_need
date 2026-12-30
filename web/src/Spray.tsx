import { memo, useMemo, useState } from 'react'
import { ArrowUpRight, ChevronRight, MousePointerClick, Play, RefreshCcw } from 'lucide-react'
import type { DashboardProps, Burst, Layer, Library, Match, ShotPoint, XY } from './types'
import { clamp, deg, fromBurst, supportsReplay, getMedian, pct, place, rnum, show } from './format'
import { Empty, Field, Stat, Tip, Toggle } from './ui'
import { seriesPath } from './Plots'
import { DrillDialog, type Drill } from './Drill'
import SprayScope, { type SpraySource } from './SprayScope'
import WeaponFilter, { PistolRoundFilter } from './WeaponFilter'
import { isPistolRound, matchesWeapon } from './weapons'

const label: Record<Layer, string> = { view: '视角轨迹', fire: '开火方向', aim: '相对头部', impact: '实际弹着' }
const explains: Record<Layer, string> = {
  view: '每组以第一发的视角为原点。轨迹包含玩家的主动瞄准、跟枪和压枪动作。',
  fire: '每组以第一发的记录开火方向为原点。方向分布不代表散布后的真实落点。',
  aim: '按每发相对当时估计头部的偏差对齐。仅取可归属的目标，排除转火组。',
  impact: '仅统计有可靠归属的单个真实弹着事件，投影到该组第一发开火方向的平面。',
}
type MatchBurst = Burst & { source: Match; key: string }
type LayerData = { seq: number; n: number; mean: XY; px: XY[]; group: MatchBurst[] }

function replayBurst(group: MatchBurst, tick?: number) {
  return { ...fromBurst(group, tick), mid: group.source.id }
}

function buildPath(groups: MatchBurst[], layer: Layer, fixed: number) {
  const points = new Map<number, { p: XY; b: MatchBurst }[]>()
  for (const b of groups) {
    if (b.count < fixed || (layer === 'aim' && b.transfer)) continue
    for (const s of b.points) {
      if (fixed && s.seq > fixed) continue
      const xy = s[layer]
      if (!xy) continue
      const l = points.get(s.seq) ?? []
      l.push({ p: xy, b })
      points.set(s.seq, l)
    }
  }
  return [...points]
    .sort((a, b) => a[0] - b[0])
    .map(([seq, l]): LayerData => {
      const n = l.length
      return {
        seq,
        n,
        mean: [l.reduce((a, i) => a + i.p[0], 0) / n, l.reduce((a, i) => a + i.p[1], 0) / n],
        px: l.map((i) => i.p),
        group: l.map((i) => i.b),
      }
    })
}
function SprayPlot({
  data,
  current,
  layer,
  highlight,
  pick,
  single,
}: {
  data: LayerData[]
  current: number
  layer: Layer
  highlight: MatchBurst | undefined
  pick: (k: number) => void
  single: (b: MatchBurst) => void
}) {
  const [cloud, setCloud] = useState(true)
  const [zoom, setZoom] = useState(false)
  const points = data.flatMap((l) => l.px)
  const reference = data.find((x) => x.seq === current) ?? data[0]
  if (!data.length)
    return (
      <Empty
        title={layer === 'impact' ? '未找到可归属的真实弹着点' : '没有可用的连射样本'}
        sub={
          layer === 'impact'
            ? '当前可查看独立的开火方向分布。方向角不会替代未记录的弹着。'
            : '可改用其他枪械、连射长度或姿态。'
        }
      />
    )
  const selected = highlight?.points.filter((p) => p.seq <= data.at(-1)!.seq).map((p) => p[layer]) ?? []
  const circle = layer === 'impact' ? highlight?.impactCircle : layer === 'fire' ? highlight?.fireCircle : null
  const center = circle?.center
  const sigma = reference.mean.map((mean, k) =>
    Math.sqrt(reference.px.reduce((acc, v) => acc + (v[k] - mean) ** 2, 0) / reference.n),
  )
  const ordinary = points.filter((p) => p.every(Number.isFinite))
  const spread = (v: number[]) => Math.max(1.5, getMedian(v.map(Math.abs), zoom ? 1 : 0.94) ?? 1.5)
  const y = ordinary.map((p) => p[1]),
    x = ordinary.map((p) => p[0])
  const midY = ((getMedian(y, 0.04) ?? 0) + (getMedian(y, 0.96) ?? 0)) / 2
  const bound = Math.max(...data.flatMap((d) => [Math.abs(d.mean[0]), Math.abs(d.mean[1] - midY) * 1.42]))
  const radius = Math.max(spread(x), 1.42 * spread(y.map((k) => k - midY)), bound) * 1.14
  const scale = 265 / radius
  const step = [0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 15, 30, 45, 60, 90, 180].find((n) => n * scale > 33) ?? 180
  const p = (v: XY): XY => [300 + v[0] * scale, 218 - (v[1] - midY) * scale]
  const zero = p([0, 0])
  const off = ordinary.filter((v) => {
    const [a, b] = p(v)
    return a < 35 || a > 565 || b < 20 || b > 410
  }).length
  return (
    <div className="spray-chart">
      <div className="row spread plot-head">
        <div className="row wrap">
          <span>
            <i className="swatch lime-line" />
            逐发均值
          </span>
          <span>
            <i className="swatch gold-line" />
            选中连射
          </span>
          <label className="checkbox">
            <input type="checkbox" checked={cloud} onChange={(e) => setCloud(e.target.checked)} />
            所有样本
          </label>
        </div>
        <button className="text-btn" onClick={() => setZoom(!zoom)}>
          {zoom ? '聚焦中心' : '显示全幅'}
        </button>
      </div>
      <svg viewBox="0 0 600 445" className="spray-svg" aria-label={label[layer] + ' · 正角向上、向右'}>
        <defs>
          <clipPath id="spray-clip">
            <rect x="35" y="20" width="530" height="390" />
          </clipPath>
        </defs>
        {Array.from({ length: 41 }, (_, k) => (k - 20) * step).map((v) => {
          const [x, y] = p([v, v])
          return (
            <g key={v} fontSize="11" fill="#85919d" fontFamily="IBM Plex Mono,monospace">
              {x >= 35 && x <= 565 && (
                <>
                  <line x1={x} x2={x} y1="20" y2="410" stroke={v ? 'var(--grid)' : '#55606a'} />
                  <text x={x} y="430" textAnchor="middle">
                    {v}°
                  </text>
                </>
              )}
              {y >= 20 && y <= 410 && (
                <>
                  <line x1="35" x2="565" y1={y} y2={y} stroke={v ? 'var(--grid)' : '#55606a'} />
                  <text x="30" y={y + 4} textAnchor="end">
                    {v}°
                  </text>
                </>
              )}
            </g>
          )
        })}
        <g clipPath="url(#spray-clip)">
          {center &&
            circle &&
            [circle.r50, circle.r90].map(
              (r, k) =>
                r != null && (
                  <circle
                    key={k}
                    cx={p(center)[0]}
                    cy={p(center)[1]}
                    r={r * scale}
                    fill={k ? 'transparent' : '#ffc27611'}
                    stroke="var(--gold)"
                    strokeOpacity=".62"
                    strokeWidth="1.25"
                    strokeDasharray={k ? '5 4' : undefined}
                  >
                    <title>
                      {k ? 'R90' : 'R50'} · {deg(r)}
                    </title>
                  </circle>
                ),
            )}
          {reference.n >= 3 && (
            <ellipse
              cx={p(reference.mean)[0]}
              cy={p(reference.mean)[1]}
              rx={sigma[0] * scale}
              ry={sigma[1] * scale}
              stroke="#9fe3ff"
              strokeOpacity=".62"
              fill="#9fe3ff0d"
              strokeDasharray="2 3"
            >
              <title>该发序横向与纵向各一个标准差</title>
            </ellipse>
          )}
          {cloud &&
            data.map((d) =>
              d.px.map((v, i) => {
                const [x, y] = p(v)
                return (
                  <circle
                    key={d.seq + '-' + i}
                    cx={x}
                    cy={y}
                    r={d.seq === reference.seq ? 4.9 : 3.3}
                    fill={d.seq === reference.seq ? '#aeeeff' : '#8796a6'}
                    opacity={d.seq === reference.seq ? 0.85 : 0.46}
                    className="click"
                    onClick={() => {
                      pick(d.seq)
                      single(d.group[i])
                    }}
                  >
                    <title>
                      {d.group[i].weapon} · {d.group[i].source.label} · {rnum(d.group[i].round)} · 第 {d.seq} 发 ·{' '}
                      {deg(v[0])} / {deg(v[1])}
                    </title>
                  </circle>
                )
              }),
            )}
          <path
            d={seriesPath(selected.map((v) => (v ? p(v) : null)))}
            fill="none"
            stroke="var(--gold)"
            opacity=".88"
            strokeDasharray="6 4"
            strokeWidth="1.8"
          />
          {selected.map((v, k) => v && <circle key={k} cx={p(v)[0]} cy={p(v)[1]} r="3.5" fill="var(--gold)" />)}
          <path
            d={seriesPath(data.map((d) => p(d.mean)))}
            fill="none"
            stroke="var(--lime)"
            strokeWidth="2.6"
            strokeLinejoin="round"
          />
          {data.map((d) => {
            const [x, y] = p(d.mean),
              active = d.seq === reference.seq
            return (
              <g
                key={d.seq}
                transform={'translate(' + x + ' ' + y + ')'}
                className="click"
                onClick={() => pick(d.seq)}
              >
                <title>{'第 ' + d.seq + ' 发 · ' + d.n + ' 组'}</title>
                <circle
                  r={active ? 8 : 4.5}
                  fill={active ? 'var(--lime)' : '#171d23'}
                  stroke="var(--lime)"
                  strokeWidth="2"
                />
                {active && <circle r={13} fill="none" stroke="#c7fb5644" strokeWidth="3" />}
                <circle r="9" fill="transparent" />
                {(active || d.seq === 1 || d.seq % 5 === 0) && (
                  <text y={-14} fontSize="12" textAnchor="middle" fill="#e8edee">
                    {d.seq}
                  </text>
                )}
              </g>
            )
          })}
          <path
            d={'M' + (zero[0] - 8) + ' ' + zero[1] + 'h16M' + zero[0] + ' ' + (zero[1] - 8) + 'v16'}
            stroke="#eff6f5"
            strokeWidth="1.4"
          />
        </g>
      </svg>
      <div className="spray-seq">
        <div className="row spread">
          <b>
            第 {reference.seq} 发　<span className="lime mono">N = {reference.n}</span>
          </b>
          <span className="mono">
            X {deg(reference.mean[0])}　Y {deg(reference.mean[1])}
          </span>
        </div>
        <div className="row spread dispersion">
          <small>各轴标准差</small>
          <span className="mono">
            {reference.n > 1 ? 'X ' + deg(sigma[0]) + '　Y ' + deg(sigma[1]) : '仅 1 组'}
          </span>
        </div>
        <input
          aria-label="查看第几发"
          type="range"
          min={0}
          max={Math.max(0, data.length - 1)}
          value={Math.max(
            0,
            data.findIndex((d) => d.seq === reference.seq),
          )}
          onChange={(e) => pick(data[Number(e.target.value)].seq)}
        />
        <div className="row spread">
          <small>第 {data[0].seq} 发</small>
          <small>{off ? off + ' 个点在当前范围外' : ''}</small>
          <small>第 {data.at(-1)!.seq} 发</small>
        </div>
      </div>
    </div>
  )
}

export default function Spray({
  open,
  ...props
}: DashboardProps & {
  library: Library
  selection: ReadonlySet<string> | null
  setSelection: (ids: Set<string>) => void
  openMatch: (mid: string) => void
}) {
  return (
    <main className="dashboard">
      <SprayScope {...props}>{(sources) => <SprayAnalysis sources={sources} open={open} />}</SprayScope>
    </main>
  )
}

const SprayAnalysis = memo(function SprayAnalysis({
  sources,
  open,
}: {
  sources: SpraySource[]
  open: DashboardProps['open']
}) {
  const { bursts, guns, weapons } = useMemo(() => {
    const totals = new Map<string, number>()
    const bursts = sources.flatMap(({ match, groups }) =>
      groups.map((group) => {
        totals.set(group.weapon, (totals.get(group.weapon) ?? 0) + group.count)
        return { ...group, source: match, key: `${match.id}:${group.id}` }
      }),
    )
    const guns = Array.from(totals, ([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n)
    return { bursts, guns, weapons: guns.map((g) => g.name) }
  }, [sources])
  const multiple = sources.length > 1
  const [preferred, pick] = useState<string[] | undefined>(() =>
    weapons.length ? weapons.slice(0, 1) : undefined,
  )
  const selected = useMemo(() => {
    if (preferred?.length === 0) return preferred
    const available = preferred?.filter((name) => weapons.includes(name))
    return available?.length ? available : weapons.slice(0, 1)
  }, [preferred, weapons])
  const [min, setMin] = useState('5')
  const [pistolOnly, setPistolOnly] = useState(false)
  const [fixed, fix] = useState(false),
    [only, position] = useState(''),
    [side, setSide] = useState('')
  const [layer, set] = useState<Layer>('view')
  const [range, setRange] = useState(''),
    [segment, setSegment] = useState('clean'),
    [drill, inspect] = useState<Drill>()
  const [noSwap, excludeSwap] = useState(false)
  const [sort, setSort] = useState('time')
  const [seq, setSeq] = useState(5),
    [chosen, select] = useState('')
  function chooseWeapons(next?: string[]) {
    pick(next)
    select('')
    setSeq(5)
  }
  const groups = useMemo(
    () =>
      bursts.filter(
        (g) =>
          matchesWeapon(g.weapon, selected) &&
          (!pistolOnly || isPistolRound(g.round)) &&
          (min === 'short' ? g.count >= 2 && g.count <= 4 : g.count >= Number(min)) &&
          (!fixed || g.count >= 10) &&
          (!side || g.side === side) &&
          (!noSwap || !g.transfer) &&
          (!range ||
            (range === 'unknown'
              ? g.distance == null
              : g.distance != null &&
                (range === 'near'
                  ? g.distance <= 500
                  : range === 'mid'
                    ? g.distance > 500 && g.distance <= 1200
                    : g.distance > 1200))) &&
          (!only ||
            (only === 'still'
              ? !g.moving
              : only === 'move'
                ? g.moving
                : only === 'duck'
                  ? g.crouch
                  : only === 'stand'
                    ? !g.crouch
                    : !g.transfer)),
      ),
    [bursts, selected, pistolOnly, min, only, fixed, side, noSwap, range],
  )
  const path = useMemo(() => buildPath(groups, layer, fixed ? 10 : 0), [groups, layer, fixed])
  const eligible = useMemo(() => (layer === 'aim' ? groups.filter((g) => !g.transfer) : groups), [groups, layer])
  const active = useMemo(() => [...new Set(eligible.map((group) => group.weapon))], [eligible])
  const mixed = active.length > 1
  const gun = mixed
    ? `${active.length} 种武器合并`
    : (active[0] ?? (selected.length === 1 ? selected[0] : '所选武器'))
  const sorted = useMemo(() => {
    // Sources and bursts arrive in file-date then in-match time order. Ticks are local to each demo.
    if (sort === 'time') return eligible
    if (sort === 'count') return [...eligible].sort((a, b) => b.count - a.count)
    const radius = (g: Burst) => (layer === 'impact' ? g.impactCircle : g.fireCircle).r50 ?? -1
    return [...eligible].sort((a, b) => radius(b) - radius(a))
  }, [eligible, sort, layer])
  const b = eligible.find((g) => g.key === chosen) ?? sorted[0]
  const total = eligible.reduce((n, g) => n + g.count, 0)
  const circles = eligible.map((g) => (layer === 'impact' ? g.impactCircle : g.fireCircle))
  const r50 = getMedian(circles.map((c) => c.r50)),
    r90 = getMedian(circles.map((c) => c.r90))
  const displayCircle = b && (layer === 'impact' ? b.impactCircle : b.fireCircle)
  const segmentList = ['首发', '2 – 5 发', '6 – 10 发', '11 发起']
  const current = path.find((d) => d.seq === seq) ?? path.at(-1)
  const { marks, follow, counted, missingDamage, samples } = useMemo(() => {
    // Keep the source with every shot: different matches can reuse the same ticks and event IDs.
    const marks: { shot: ShotPoint; group: MatchBurst }[][] = [[], [], [], []]
    const perMatch = new Map(
      sources.map(({ match }) => [match.id, { match, groups: 0, shots: 0, hits: 0, known: 0, impacts: 0 }]),
    )
    let follow = 0,
      counted = 0,
      missingDamage = 0
    for (const group of eligible) {
      const sample = perMatch.get(group.source.id)!
      sample.groups++
      sample.shots += group.count
      sample.impacts += group.impactCircle.count
      for (const shot of group.points) {
        if (shot.postKill) follow++
        if ((segment === 'clean' && shot.postKill) || (segment === 'single' && !shot.onTarget)) continue
        const bucket = shot.seq === 1 ? 0 : shot.seq <= 5 ? 1 : shot.seq <= 10 ? 2 : 3
        marks[bucket].push({ shot, group })
        counted++
        if (group.source.rawCounts.player_hurt) {
          sample.known++
          if (shot.hit) sample.hits++
        } else missingDamage++
      }
    }
    return { marks, follow, counted, missingDamage, samples: [...perMatch.values()] }
  }, [eligible, segment, sources])
  const represented = samples.filter((s) => s.groups > 0).length
  const noImpacts = samples.filter((s) => s.groups && !s.impacts)
  const showGroup = (g: MatchBurst) => select(g.key)
  const openSamples = (k: number) => {
    inspect({
      title: segmentList[k] + ' · ' + gun,
      hint: '按录像文件时间和局内开火顺序排列。选择一发，定位到该发所在的比赛和回合。',
      rows: marks[k].map(({ shot: s, group: g }, index) => {
        return {
          item: replayBurst(g, s.tick),
          side: g.side,
          primary: [g.weapon, multiple && g.source.label, place(g.place), '第 ' + s.seq + ' 发']
            .filter(Boolean)
            .join(' · '),
          secondary: 'tick ' + s.tick + (s.postKill ? ' · 击杀后续射' : s.ambiguous ? ' · 目标有歧义' : ''),
          value: !g.source.rawCounts.player_hurt ? '缺伤害记录' : s.hit ? s.damage + ' DMG' : '无伤害',
          sort: -index,
        }
      }),
    })
  }
  return (
    <>
      <div className="row wrap filter-row spray-filters">
        <WeaponFilter weapons={weapons} value={selected} onChange={chooseWeapons} />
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
        <Field
          label="连射"
          value={min}
          options={[
            ['1', '全部射击'],
            ['2', '至少 2 发'],
            ['short', '2–4 发短点射'],
            ['5', '至少 5 发'],
            ['10', '至少 10 发'],
          ]}
          onChange={(v) => {
            setMin(v)
            if (v === 'short') fix(false)
          }}
        />
        <Field
          label="距离"
          value={range}
          options={[
            ['', '全部距离'],
            ['near', '≤ 500 HU'],
            ['mid', '501–1200 HU'],
            ['far', '> 1200 HU'],
            ['unknown', '无目标距离'],
          ]}
          onChange={setRange}
        />
        <Field
          label="姿态"
          value={only}
          options={[
            ['', '全部姿态'],
            ['still', '低速首发'],
            ['move', '移动首发'],
            ['duck', '蹲姿首发'],
            ['stand', '站姿首发'],
          ]}
          onChange={position}
        />
        <PistolRoundFilter checked={pistolOnly} onChange={setPistolOnly} />
        <button
          className="icon"
          title="重置筛选"
          onClick={() => {
            chooseWeapons()
            setPistolOnly(false)
            setMin('5')
            fix(false)
            position('')
            setSide('')
            setRange('')
            excludeSwap(false)
            setSegment('clean')
            setSort('time')
          }}
        >
          <RefreshCcw />
        </button>
      </div>
      <div className="gun-list" role="group" aria-label="快速单选武器">
        {guns.map((g) => (
          <button
            key={g.name}
            className={selected.includes(g.name) ? 'on' : ''}
            title={`仅查看 ${g.name} · 所选对局共 ${g.n} 发`}
            onClick={() => chooseWeapons([g.name])}
          >
            {g.name} <span>{g.n}</span>
          </button>
        ))}
      </div>
      <div className="spray-layout">
        <section className="pane dash-card">
          <div className="row spread wrap">
            <h2>{gun} · 平均轨迹</h2>
            <span className="num-hint">
              {represented} 局 · {eligible.length} 组 · {total} 发
            </span>
            <Tip text="每个发序只对实际到达该发序的有效连射求均值。没有补零。远端只有少量样本时，请单独检查。固定长度模式只展示至少 10 发连射的前 10 发。" />
          </div>
          <div className="spray-toggle">
            <Toggle
              label="轨迹类别"
              items={Object.entries(label).map(([k, v]) => [k as Layer, v])}
              value={layer}
              set={set}
            />
          </div>
          <p className="fine">
            {explains[layer]}
            {mixed && '均线按发序合并各枪的有效样本，每组在同一发序占一份。'}
          </p>
          <SprayPlot
            data={path}
            current={current?.seq ?? 1}
            highlight={b}
            pick={setSeq}
            layer={layer}
            single={showGroup}
          />
          <div className="row wrap fixed-filter">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={fixed}
                onChange={(e) => {
                  fix(e.target.checked)
                  if (min === 'short') setMin('5')
                }}
              />
              仅绘制 ≥10 发连射的前 10 发
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                disabled={layer === 'aim'}
                checked={noSwap || layer === 'aim'}
                onChange={(e) => excludeSwap(e.target.checked)}
              />
              排除转火
            </label>
            {b && current && supportsReplay(b.source) && (
              <button
                className="text-btn"
                onClick={() => open(replayBurst(b, b.points[Math.min(b.points.length, current.seq) - 1].tick))}
              >
                回看所选组第 {Math.min(b.points.length, current.seq)} 发 <ArrowUpRight size={13} />
              </button>
            )}
          </div>
          <p className="fine">
            蓝色虚线椭圆表示当前发序的横纵标准差。
            {layer === 'fire' || layer === 'impact' ? '金色实线圈与虚线圈分别对应所选整组的 R50 和 R90。' : ''}
            枪名旁为所选对局筛选前的总发数。
          </p>
        </section>
        <div className="stack">
          <section className="pane dash-card">
            <div className="row spread">
              <h2>{layer === 'impact' ? '真实弹着集中度' : '开火方向集中度'}</h2>
              <Tip text="每组投影到首发方向平面，围绕几何中位中心的覆盖半径。R50 至少需要 5 个有效点，R90 至少 10 个。此处对不同连射等权取中位数。" />
            </div>
            <div className="metric-strip">
              <Stat label="R50" value={deg(r50)} detail={circles.filter((c) => c.r50 != null).length + ' 组'} />
              <Stat label="R90" value={deg(r90)} detail={circles.filter((c) => c.r90 != null).length + ' 组'} />
              <Stat
                label="覆盖"
                value={pct(
                  circles.reduce((a, c) => a + c.count, 0),
                  total,
                )}
                detail={total + ' 发'}
              />
            </div>
            {!!noImpacts.length && (
              <div className="risk-note">
                <MousePointerClick size={16} />
                {noImpacts.length !== represented
                  ? `当前筛选中有 ${noImpacts.length} 局没有可靠弹着，仅用可归属的真实弹着计算弹着分布。`
                  : noImpacts.some((source) => source.match.rawCounts.bullet_impact)
                    ? '原始弹着不足以计算角度分布。请核对射击起点、开火角和同发弹着数量。'
                    : '未记录可归属的弹着。开火方向只描述连射角度分布。'}
              </div>
            )}
          </section>
          <section className="pane dash-card">
            <div className="row spread wrap">
              <h2>连射分段命中</h2>
              <Toggle
                small
                label="命中统计口径"
                value={segment}
                set={setSegment}
                items={[
                  ['clean', '排除续射'],
                  ['single', '明确目标'],
                  ['all', '全部'],
                ]}
              />
            </div>
            {missingDamage > 0 && (
              <p className="risk-note">{missingDamage} 发缺少玩家伤害记录，已从命中率分母中排除。</p>
            )}
            <div className="segment-bars">
              {marks.map((g, i) => {
                const known = g.filter(({ group }) => group.source.rawCounts.player_hurt)
                const n = known.filter(({ shot }) => shot.hit).length
                return (
                  <button disabled={!g.length} onClick={() => openSamples(i)} className="row" key={i}>
                    <span>{segmentList[i]}</span>
                    <div className="bar">
                      <i style={{ width: pct(n, known.length || 1) }} />
                    </div>
                    <small>
                      {known.length || !g.length ? n : '—'}/{known.length}
                    </small>
                    <b>{pct(n, known.length)}</b>
                  </button>
                )
              })}
            </div>
            <div className="segment-accuracy">
              <span>相对头部角差中位数</span>
              {marks.map((g, i) => (
                <span key={i} title={segmentList[i]}>
                  <b>{deg(getMedian(g.map(({ shot }) => shot.aimError)))}</b> (
                  {g.filter(({ shot }) => shot.aimError != null).length})
                </span>
              ))}
            </div>
            <p className="fine">
              共 {total} 发，其中 {follow} 发可能在击杀后继续射击。当前计入 {counted}{' '}
              发，每发最多计一次伤害命中。角差仅取有头部参考的样本。
            </p>
            {multiple && (
              <details className="spray-samples">
                <summary>各局样本与命中率</summary>
                <div className="table-scroll">
                  <table className="matrix" aria-label="各局枪械样本">
                    <thead>
                      <tr>
                        <th scope="col">比赛</th>
                        <th scope="col">连射组</th>
                        <th scope="col">总发数</th>
                        <th scope="col">命中 / 有效发数</th>
                        <th scope="col">命中率</th>
                      </tr>
                    </thead>
                    <tbody>
                      {samples.map(({ match, groups, shots, hits, known }) => (
                        <tr key={match.id}>
                          <td title={match.filename}>{match.label}</td>
                          <td>{groups}</td>
                          <td>{shots}</td>
                          <td>{known ? `${hits} / ${known}` : '—'}</td>
                          <td>{pct(hits, known)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="fine">
                  有效发数按上方命中口径筛选，并要求该局有伤害记录。多局命中率按合计命中数除以合计有效发数计算。
                </p>
              </details>
            )}
          </section>
          <section className="pane dash-card burst-list">
            <div className="row spread">
              <h2>
                单组对照 <span className="num-hint">{eligible.length}</span>
              </h2>
              {b && supportsReplay(b.source) && (
                <button className="text-btn" onClick={() => open(replayBurst(b))}>
                  <Play size={13} />
                  回放连射
                </button>
              )}
            </div>
            <Toggle
              small
              label="单组排序"
              value={sort}
              set={setSort}
              items={[
                ['time', '按时间'],
                ['count', '按长度'],
                ['r50', '按 R50'],
              ]}
            />
            <div className="burst-scroll">
              {sorted.map((g) => (
                <div className={'burst-item ' + (b.key === g.key ? 'on' : '')} key={g.key}>
                  <button onClick={() => showGroup(g)}>
                    <span className={'r-tag ' + g.side}>{rnum(g.round)}</span>
                    <span>
                      {mixed && g.weapon + ' · '}
                      {place(g.place)}
                      {multiple && (
                        <small className="burst-source" title={g.source.filename}>
                          {g.source.label}
                        </small>
                      )}
                    </span>
                    <b>{g.count} 发</b>
                    <small>{g.source.rawCounts.player_hurt ? g.hits : '—'} 命中</small>
                    <ChevronRight size={13} />
                  </button>
                  <button
                    disabled={!supportsReplay(g.source)}
                    title={supportsReplay(g.source) ? '逐发回放' : '当前地图仅支持数据分析'}
                    onClick={() =>
                      open(replayBurst(g, g.points[clamp((current?.seq ?? seq) - 1, 0, g.count - 1)].tick))
                    }
                  >
                    <ArrowUpRight size={15} />
                  </button>
                </div>
              ))}
              {!eligible.length && <Empty title="当前条件没有连射" />}
            </div>
            {displayCircle?.center && (
              <div className="group-center">
                <span>
                  所选组{layer === 'impact' ? '弹着' : '方向'}中心　
                  {displayCircle.center.map((x) => deg(x)).join(' / ')}
                </span>
                <span>
                  R50　{deg(displayCircle.r50)}　 R90　{deg(displayCircle.r90)}
                </span>
              </div>
            )}
            {b && (
              <p className="fine">
                所选 {b.weapon} · {b.source.label} · {rnum(b.round)} · tick {b.start} ·{' '}
                {b.crouch ? '蹲姿' : '站姿'} · 首发 {show(b.points[0].speed, 0, ' HU/s')}
                {b.transfer ? ' · 转火' : ''}
              </p>
            )}
          </section>
        </div>
      </div>
      {drill && <DrillDialog data={drill} clear={() => inspect(undefined)} open={open} />}
    </>
  )
})
