import { useEffect, useId, useMemo, useState } from 'react'
import {
  ArrowLeftRight,
  ArrowUpRight,
  ChartNoAxesCombined,
  ListFilter,
  Plus,
  Search,
  UserRound,
  X,
} from 'lucide-react'
import ComparisonAim from './ComparisonAim'
import { slotClass, slots } from './comparisonSlots'
import { metricResults } from './aimComparisonMetrics'
import { initials, safeGet, save, show, sourceNames } from './format'
import type { Aspect, Inspect, Library, Match, Player } from './types'
import { Empty, Field, Tip, Toggle } from './ui'
import './comparison.css'

type Person = { id: string; name: string; aliases: Set<string>; matches: number }
type Cohort = 'shared' | 'own'
type ComparisonRow = { match: Match; players: (Player | undefined)[] }
type OpenReport = (mid: string, pid: string, aspect?: Aspect, clip?: Inspect) => void
type TrendMetric = 'adr' | 'rws' | 'kpr'

const rosterPreference = 'comparison.players'
const dateFormat = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' })
const trendMetrics = { adr: ['ADR', 1, 20], rws: ['RWS', 2, 5], kpr: ['每回合击杀', 2, 0.25] } as const

function fileDate(modified: number) {
  const date = new Date(modified)
  return modified > 0 && Number.isFinite(date.getTime()) ? dateFormat.format(date) : ''
}

function peopleFrom(matches: Match[]) {
  const people = new Map<string, Person>()
  for (const match of matches) {
    for (const player of match.players) {
      const person = people.get(player.id)
      if (person) {
        person.aliases.add(player.name)
        person.matches += 1
      } else {
        people.set(player.id, { id: player.id, name: player.name, aliases: new Set([player.name]), matches: 1 })
      }
    }
  }
  return [...people.values()].sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name))
}

function defaultRoster(people: Person[], matches: Match[], initialPlayerId?: string, anchorMatchId?: string) {
  const ids = new Set(people.map((p) => p.id))
  const saved = safeGet<unknown>(rosterPreference, null)
  if (Array.isArray(saved)) {
    const valid = [...new Set(saved.filter((id): id is string => ids.has(id)))]
    if (valid.length >= 2) return valid.slice(0, slots.length)
  }
  const anchor = matches.find((match) => match.id === anchorMatchId)
  const left =
    initialPlayerId && ids.has(initialPlayerId) ? initialPlayerId : (anchor?.players[0]?.id ?? people[0]?.id)
  const current = anchor?.players.find((p) => p.id === left)
  const teammate = current && anchor?.players.find((p) => p.id !== left && p.squad === current.squad)
  const partner =
    teammate ?? matches.find((m) => m.players.some((p) => p.id === left))?.players.find((p) => p.id !== left)
  return [left ?? '', partner?.id ?? people.find((p) => p.id !== left)?.id ?? ''].filter(Boolean)
}

// Prefer players who can be compared across the same demos, with teammates first for equal coverage.
function nextPlayer(rows: ComparisonRow[], selected: Set<string>, people: Person[]) {
  const coverage = new Map<string, { shared: number; teammate: number; games: number }>()
  for (const { match, players } of rows) {
    const shared = players.every(Boolean)
    for (const candidate of match.players) {
      if (selected.has(candidate.id)) continue
      const score = coverage.get(candidate.id) ?? { shared: 0, teammate: 0, games: 0 }
      if (shared) score.shared++
      if (candidate.squad === players[0]?.squad) score.teammate++
      score.games++
      coverage.set(candidate.id, score)
    }
  }
  return (
    [...coverage].sort(
      ([, a], [, b]) => b.shared - a.shared || b.teammate - a.teammate || b.games - a.games,
    )[0]?.[0] ?? people.find((player) => !selected.has(player.id))?.id
  )
}

function PlayerPicker({
  slot,
  people,
  value,
  exclude,
  onRemove,
  onChange,
}: {
  slot: string
  people: Person[]
  value?: Person
  exclude: Set<string>
  onRemove?: () => void
  onChange: (id: string) => void
}) {
  const id = useId()
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(0)
  const needle = search.trim().toLowerCase()
  const choices = people.filter(
    (person) =>
      (person.id === value?.id || !exclude.has(person.id)) &&
      (!needle ||
        person.id.includes(needle) ||
        [...person.aliases].some((name) => name.toLowerCase().includes(needle))),
  )
  const active = open && choices[cursor] ? `${id}-option-${cursor}` : undefined
  const choose = (person: Person) => {
    onChange(person.id)
    setSearch('')
    setOpen(false)
  }
  const begin = () => {
    setSearch('')
    setCursor(0)
    setOpen(true)
  }

  return (
    <div className={`comparison-player comparison-${slot.toLowerCase()}`}>
      <div className="comparison-avatar" aria-hidden="true">
        {value ? initials(value.name) : <UserRound size={20} />}
      </div>
      <div className="comparison-player-info">
        <div className="row spread comparison-picker-title">
          <label className="comparison-player-label" htmlFor={id}>
            选手 {slot}
          </label>
          {value && (
            <p className="comparison-player-meta mono" title={value.id}>
              {value.id}
            </p>
          )}
          {value && <span className="fine">{value.matches} 局</span>}
          {onRemove && (
            <button
              type="button"
              className="comparison-remove"
              aria-label={'移除选手 ' + slot}
              title={'移除选手 ' + slot}
              onClick={onRemove}
            >
              <X size={15} />
            </button>
          )}
        </div>
        <div className="comparison-player-input">
          <input
            id={id}
            role="combobox"
            type="text"
            value={open ? search : (value?.name ?? '')}
            placeholder="搜索昵称或 Steam ID"
            autoComplete="off"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls={open ? `${id}-choices` : undefined}
            aria-activedescendant={active}
            onFocus={begin}
            onClick={() => !open && begin()}
            onBlur={() => setOpen(false)}
            onChange={(event) => {
              setSearch(event.target.value)
              setCursor(0)
              setOpen(true)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && open) {
                event.stopPropagation()
                setOpen(false)
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                if (!open) {
                  begin()
                } else if (choices.length) {
                  const next = Math.max(
                    0,
                    Math.min(choices.length - 1, cursor + (event.key === 'ArrowDown' ? 1 : -1)),
                  )
                  setCursor(next)
                  document.getElementById(`${id}-option-${next}`)?.scrollIntoView({ block: 'nearest' })
                }
              } else if (event.key === 'Enter' && open && choices[cursor]) {
                event.preventDefault()
                choose(choices[cursor])
              }
            }}
          />
          <Search size={16} aria-hidden="true" />
          {open && (
            <div className="comparison-options">
              <ul id={`${id}-choices`} role="listbox" aria-label={`选手 ${slot} 搜索结果`}>
                {choices.map((person, index) => (
                  <li
                    key={person.id}
                    id={`${id}-option-${index}`}
                    role="option"
                    aria-selected={person.id === value?.id}
                    data-active={index === cursor}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(person)}
                  >
                    <span>
                      <strong>{person.name}</strong>
                      <small className="mono">{person.id}</small>
                    </span>
                    <small>{person.matches} 局</small>
                  </li>
                ))}
              </ul>
              {!choices.length && <p className="fine">没有符合条件的选手</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function rate(value: number | null | undefined, denominator: number) {
  return value != null && denominator > 0 ? value / denominator : null
}

function outcome(match: Match, player: Player) {
  const own = match.score[player.squad]
  const opponent = match.score[1 - player.squad]
  if (own == null || opponent == null) return null
  return Math.sign(own - opponent)
}

function total(rows: ComparisonRow[], side: number) {
  const played = rows.flatMap(({ match, players }) => {
    const player = players[side]
    return player ? [{ player, result: outcome(match, player) }] : []
  })
  const sum = (key: 'rounds' | 'kills' | 'deaths' | 'assists' | 'damage' | 'rwsTotal' | 'heads') =>
    played.reduce((value, { player }) => value + (player[key] ?? 0), 0)
  const known = (key: 'damage' | 'rwsTotal' | 'assists') =>
    played.length && played.every(({ player }) => player[key] != null) ? sum(key) : null
  const rounds = sum('rounds')
  const kills = sum('kills')
  const deaths = sum('deaths')
  const assists = known('assists')
  const wins = played.filter((match) => match.result === 1).length
  const losses = played.filter((match) => match.result === -1).length
  const draws = played.filter((match) => match.result === 0).length
  return {
    matches: played.length,
    rounds,
    record: played.length ? `${kills} / ${deaths} / ${assists ?? '—'}` : '—',
    kd: rate(kills, deaths),
    kpr: rate(kills, rounds),
    adr: rate(known('damage'), rounds),
    rws: rate(known('rwsTotal'), rounds),
    headshots: rate(sum('heads') * 100, kills),
    winRate: rate(wins * 100, wins + losses + draws),
    results: wins + losses + draws ? `${wins} / ${losses} / ${draws}` : '—',
  }
}

function difference(a: number | null, b: number | null, digits: number, unit: string) {
  if (a == null || b == null) return '—'
  const change = Number((Number(a.toFixed(digits)) - Number(b.toFixed(digits))).toFixed(digits))
  return (change > 0 ? '+' : '') + show(change, digits, unit)
}

type SummaryRow = {
  label: string
  values: string[]
  delta?: string
  results?: ReturnType<typeof metricResults>
  emphasis?: boolean
}

function DataComparison({ rows, players }: { rows: ComparisonRow[]; players: Person[] }) {
  const notes: Partial<Record<ReturnType<typeof metricResults>[number], string>> = {
    win: '领先',
    loss: '落后',
    mid: '居中',
  }
  const totals = players.map((_, index) => total(rows, index))
  const pair = players.length === 2
  const numeric = (
    key: 'matches' | 'rounds' | 'kd' | 'kpr' | 'adr' | 'rws' | 'headshots' | 'winRate',
    label: string,
    digits: number,
    units = '',
  ): SummaryRow => {
    const values = totals.map((player) => player[key])
    const direction = key === 'matches' || key === 'rounds' ? 'neutral' : 'higher'
    return {
      label,
      values: values.map((value) => show(value, digits, units)),
      delta: pair ? difference(values[0], values[1], digits, units ? ' 个百分点' : '') : undefined,
      results: metricResults(values, digits, direction),
      emphasis: key === 'adr' || key === 'rws',
    }
  }
  const table: SummaryRow[] = [
    numeric('adr', 'ADR', 1),
    numeric('rws', 'RWS', 2),
    { label: '击杀 / 死亡 / 助攻', values: totals.map((player) => player.record) },
    numeric('kd', 'K/D', 2),
    numeric('kpr', '每回合击杀', 2),
    numeric('headshots', '爆头击杀率', 1, '%'),
    numeric('winRate', '胜率', 1, '%'),
    { label: '胜 / 负 / 平', values: totals.map((player) => player.results) },
    numeric('matches', '纳入对局', 0),
    numeric('rounds', '总回合', 0),
  ]
  return (
    <section className="pane dash-card comparison-card" aria-labelledby="comparison-data-title">
      <div className="row spread wrap">
        <h2 id="comparison-data-title" tabIndex={-1}>
          数据对比
        </h2>
        <Tip text="ADR 与 RWS 按总回合数计算。各比率以数值较高者领先，战绩总数和样本量仅供核对。数据缺失时显示 —。" />
      </div>
      {rows.length ? (
        <div className="table-scroll" tabIndex={0} aria-label="对比指标表格">
          <table className="matrix comparison-totals-table" style={{ minWidth: 108 + players.length * 94 }}>
            <thead>
              <tr>
                <th scope="col">指标</th>
                {players.map((person, side) => (
                  <th scope="col" className={slotClass(side)} key={person.id} title={person.name}>
                    {slots[side]} · {person.name}
                  </th>
                ))}
                {pair && (
                  <th scope="col" className="comparison-delta">
                    差值（A − B）
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {table.map((metric) => (
                <tr key={metric.label} data-emphasis={metric.emphasis}>
                  <th scope="row">{metric.label}</th>
                  {metric.values.map((value, side) => {
                    const result = metric.results?.[side] ?? 'neutral'
                    const note = notes[result]
                    return (
                      <td key={players[side].id} data-result={result}>
                        {value}
                        {note && <span className="comparison-result-note">{note}</span>}
                      </td>
                    )
                  })}
                  {pair && <td>{metric.delta ?? '—'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="未纳入对局" sub="调整对局范围，或在逐局战绩中勾选要比较的比赛。" />
      )}
    </section>
  )
}

function trendValue(player: Player | undefined, metric: TrendMetric) {
  if (!player) return null
  const value = metric === 'adr' ? player.damage : metric === 'rws' ? player.rwsTotal : player.kills
  return rate(value, player.rounds)
}

function ComparisonTrend({ rows, players }: { rows: ComparisonRow[]; players: Person[] }) {
  const [metric, setMetric] = useState<TrendMetric>('adr')
  const [focus, setFocus] = useState<string>()
  const [label, digits, axisStep] = trendMetrics[metric]
  const plot = [...rows].reverse().map((row) => ({
    ...row,
    values: row.players.map((player) => trendValue(player, metric)),
  }))
  const values = plot.flatMap((row) => row.values.filter((value): value is number => value != null))
  const maximum = values.reduce((peak, value) => Math.max(peak, value), 0)
  const ceiling = Math.max(axisStep, Math.ceil(maximum / axisStep) * axisStep)
  const width = Math.max(570, plot.length * 54 + 76)
  const axis = [1, 0.75, 0.5, 0.25, 0]
  const x = (index: number) => (plot.length === 1 ? width / 2 : 56 + (index / (plot.length - 1)) * (width - 88))
  const y = (value: number) => 173 - (value / ceiling) * 151
  const active = plot.find((row) => row.match.id === focus) ?? plot.at(-1)
  const tickSpacing = plot.length > 8 ? 2 : 1

  return (
    <section className="pane dash-card comparison-card comparison-trend" aria-labelledby="comparison-trend-title">
      <div className="row spread wrap">
        <h2 id="comparison-trend-title" className="row">
          <ChartNoAxesCombined size={18} aria-hidden="true" />
          对局趋势
        </h2>
        <Toggle
          label="趋势指标"
          small
          items={[
            ['adr', 'ADR'],
            ['rws', 'RWS'],
            ['kpr', '每回合击杀'],
          ]}
          value={metric}
          set={setMetric}
        />
      </div>
      {values.length && active ? (
        <>
          <div className="comparison-legend" aria-label="趋势图图例">
            {players.map((person, index) => (
              <span className={slotClass(index)} title={person.name} key={person.id}>
                <i aria-hidden="true" />
                <span>
                  {slots[index]} · {person.name}
                </span>
              </span>
            ))}
          </div>
          <div className="table-scroll comparison-chart-scroll" tabIndex={0} aria-label="对局趋势图表">
            <svg
              viewBox={`0 0 ${width} 213`}
              width={width}
              height={213}
              style={{ minWidth: Math.max(415, plot.length * 44 + 76) }}
              role="img"
              aria-label={`${label} 对局趋势`}
            >
              {axis.map((tick) => (
                <g className="comparison-chart-axis" key={tick}>
                  <line x1={47} x2={width - 15} y1={y(tick * ceiling)} y2={y(tick * ceiling)} />
                  <text x={37} y={y(tick * ceiling) + 4} textAnchor="end">
                    {show(tick * ceiling, metric === 'kpr' ? 2 : 0)}
                  </text>
                </g>
              ))}
              {plot.map(
                ({ match }, index) =>
                  (index % tickSpacing === 0 || index === plot.length - 1) && (
                    <text
                      className="comparison-chart-date"
                      key={match.id}
                      x={x(index)}
                      y={199}
                      textAnchor="middle"
                    >
                      {fileDate(match.modified).slice(5).replace('-', '/') || '—'}
                    </text>
                  ),
              )}
              {players.map((person, side) => (
                <g className={slotClass(side)} key={person.id}>
                  <polyline
                    points={plot
                      .flatMap((row, index) =>
                        row.values[side] != null ? `${x(index)},${y(row.values[side])}` : [],
                      )
                      .join(' ')}
                  />
                  {plot.map((row, index) => {
                    const value = row.values[side]
                    return (
                      value != null && (
                        <circle
                          key={row.match.id}
                          cx={x(index)}
                          cy={y(value)}
                          r={row.match.id === active.match.id ? 5 : 3.5}
                          onPointerEnter={() => setFocus(row.match.id)}
                          onClick={() => setFocus(row.match.id)}
                        >
                          <title>{`${row.match.label} · ${person.name} · ${label} ${show(value, digits)}`}</title>
                        </circle>
                      )
                    )
                  })}
                </g>
              ))}
            </svg>
          </div>
          <div className="comparison-chart-values">
            <span title={active.match.label}>{active.match.label}</span>
            {players.map((person, side) => (
              <span
                key={person.id}
                className={`${slotClass(side)} mono`}
                aria-label={`${person.name} ${label}`}
                title={person.name}
              >
                {slots[side]} · {show(active.values[side], digits)}
              </span>
            ))}
          </div>
          <p className="fine">横轴按录像文件日期排列。</p>
        </>
      ) : (
        <Empty title={`当前范围没有可绘制的 ${label} 数据`} />
      )}
    </section>
  )
}

function MatchPerformance({
  row,
  players,
  openReport,
}: {
  row: ComparisonRow
  players: Person[]
  openReport: OpenReport
}) {
  const adr = row.players.map((player) => trendValue(player, 'adr'))
  const rws = row.players.map((player) => trendValue(player, 'rws'))
  const adrResults = metricResults(adr, 1, 'higher')
  const rwsResults = metricResults(rws, 2, 'higher')
  return row.players.map((player, side) => (
    <td key={players[side].id} className={slotClass(side)}>
      {player ? (
        <div className="comparison-match-performance">
          <strong>
            {player.kills} / {player.deaths} / {player.assists ?? '—'}
          </strong>
          <span>
            <small>ADR </small>
            <span data-result={adrResults[side]}>{show(adr[side])}</span> <small>RWS </small>
            <span data-result={rwsResults[side]}>{show(rws[side], 2)}</span>
          </span>
          <button
            type="button"
            className="text-btn"
            aria-label={`打开 ${players[side].name} 的报告`}
            onClick={() => openReport(row.match.id, player.id)}
          >
            <ArrowUpRight size={13} aria-hidden="true" /> 报告
          </button>
        </div>
      ) : (
        <span className="muted">—</span>
      )}
    </td>
  ))
}

export default function Comparison({
  library,
  aspect,
  ignoreMap,
  toggleIgnoreMap,
  initialPlayerId,
  anchorMatchId,
  openReport,
}: {
  library: Library
  aspect: Aspect
  ignoreMap: boolean
  toggleIgnoreMap: () => void
  initialPlayerId?: string
  anchorMatchId?: string
  openReport: OpenReport
}) {
  const matches = useMemo(() => [...library.matches].sort((a, b) => b.modified - a.modified), [library.matches])
  const people = useMemo(() => peopleFrom(matches), [matches])
  const [ids, setIds] = useState(() => defaultRoster(people, matches, initialPlayerId, anchorMatchId))
  const [mode, setMode] = useState<Cohort>()
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('')
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
  const [filtersOpen, setFiltersOpen] = useState(false)
  const roster = useMemo(() => {
    const byId = new Map(people.map((p) => [p.id, p]))
    const available = ids.flatMap((id) => byId.get(id) ?? [])
    return available.length >= 2 ? available : people.slice(0, 2)
  }, [people, ids])
  const selectedIds = useMemo(() => new Set(roster.map((player) => player.id)), [roster])
  useEffect(() => {
    if (roster.length >= 2) save(rosterPreference, [...selectedIds])
  }, [roster, selectedIds])
  const rows = useMemo(
    () =>
      matches.flatMap((match): ComparisonRow[] => {
        const players = roster.map(({ id }) => match.players.find((p) => p.id === id))
        return players.some(Boolean) ? [{ match, players }] : []
      }),
    [matches, roster],
  )
  const common = useMemo(() => rows.filter(({ players }) => players.every(Boolean)), [rows])
  const cohort = mode ?? (common.length ? 'shared' : 'own')
  const scoped = cohort === 'shared' ? common : rows
  const sources = [...new Set(scoped.map(({ match }) => match.source))]
  const needle = query.trim().toLowerCase()
  const visible = useMemo(
    () =>
      scoped.filter(({ match }) => {
        const date = fileDate(match.modified)
        return (
          (!source || source === match.source) &&
          (!(from || until) || (Boolean(date) && (!from || date >= from) && (!until || date <= until))) &&
          (!needle ||
            [match.label, match.filename, match.map, ...match.teams].some((field) =>
              field.toLowerCase().includes(needle),
            ))
        )
      }),
    [scoped, source, from, until, needle],
  )
  const selectedRows = useMemo(() => visible.filter(({ match }) => !excluded.has(match.id)), [visible, excluded])
  const selectedMatches = useMemo(() => selectedRows.map(({ match }) => match), [selectedRows])
  const selectedCount = selectedRows.length
  const anyFilters = Boolean(query || source || from || until)
  const resetScope = () => {
    setQuery('')
    setSource('')
    setFrom('')
    setUntil('')
    setExcluded(new Set())
  }
  const changeRoster = (next: string[]) => {
    setIds(next)
    setMode(undefined)
    setSource('')
  }
  const addPlayer = () => {
    const id = nextPlayer(rows, selectedIds, people)
    if (id && roster.length < slots.length) changeRoster([...selectedIds, id])
  }
  const switchCohort = (next: Cohort) => {
    setMode(next)
    setSource('')
  }
  const toggleMatch = (id: string) => {
    setExcluded((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const toggleVisibleMatches = () => {
    setExcluded((previous) => {
      const next = new Set(previous)
      for (const { match } of visible) {
        if (selectedCount === visible.length) next.add(match.id)
        else next.delete(match.id)
      }
      return next
    })
  }

  return (
    <main className="dashboard player-comparison" id="comparison-top" tabIndex={-1} data-count={roster.length}>
      <div className="page-heading">
        <h1>选手对比</h1>
        <div className="row comparison-actions">
          {roster.length >= 2 && (
            <button
              type="button"
              className="text-btn"
              onClick={() => document.getElementById('comparison-data-title')?.focus()}
            >
              战绩与趋势 ↓
            </button>
          )}
          {roster.length === 2 && (
            <button type="button" className="secondary" onClick={() => setIds([...selectedIds].reverse())}>
              <ArrowLeftRight size={16} aria-hidden="true" />
              交换选手
            </button>
          )}
          <button
            type="button"
            className="primary"
            aria-label="添加选手"
            disabled={roster.length >= Math.min(slots.length, people.length)}
            onClick={addPlayer}
          >
            <Plus size={16} aria-hidden="true" />
            添加选手{' '}
            <span>
              {roster.length} / {slots.length}
            </span>
          </button>
        </div>
      </div>
      <div className="stack">
        <section className="comparison-pair" aria-label="选择对比选手">
          {roster.map((player, index) => (
            <PlayerPicker
              key={player.id}
              slot={slots[index]}
              people={people}
              value={player}
              exclude={selectedIds}
              onRemove={
                roster.length > 2
                  ? () => changeRoster([...selectedIds].filter((id) => id !== player.id))
                  : undefined
              }
              onChange={(id) => {
                if (!selectedIds.has(id)) changeRoster(roster.map((p, i) => (index === i ? id : p.id)))
              }}
            />
          ))}
        </section>
        {roster.length >= 2 ? (
          <>
            <section
              className="pane dash-card comparison-card comparison-scope"
              aria-labelledby="comparison-scope-title"
            >
              <div className="row spread wrap comparison-scope-heading">
                <div className="row wrap">
                  <h2 id="comparison-scope-title" className="row">
                    <ListFilter size={18} aria-hidden="true" />
                    对局范围
                  </h2>
                  <Toggle<Cohort>
                    label="对局样本"
                    value={cohort}
                    set={switchCohort}
                    items={[
                      ['shared', '共同对局'],
                      ['own', '各自对局'],
                    ]}
                  />
                  <button
                    type="button"
                    className="text-btn"
                    aria-expanded={filtersOpen}
                    aria-controls="comparison-scope-fields"
                    onClick={() => setFiltersOpen(!filtersOpen)}
                  >
                    筛选对局{anyFilters && ' · 已筛选'}
                  </button>
                </div>
                <div className="comparison-scope-status row wrap">
                  <p className="fine" role="status">
                    已纳入 <strong>{selectedCount}</strong> / {visible.length} 局 · 库中 {common.length}{' '}
                    局共同对局
                  </p>
                  <div className="row wrap">
                    {visible.length > 0 && (
                      <>
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => document.getElementById('comparison-matches-title')?.focus()}
                        >
                          逐局勾选
                        </button>
                        <button type="button" className="text-btn" onClick={toggleVisibleMatches}>
                          {selectedCount === visible.length ? '取消纳入筛选结果' : '纳入全部筛选结果'}
                        </button>
                      </>
                    )}
                    {(anyFilters || excluded.size > 0) && (
                      <button type="button" className="text-btn" onClick={resetScope}>
                        重置范围
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <div className="comparison-scope-fields" id="comparison-scope-fields" hidden={!filtersOpen}>
                <label className="field">
                  <span>搜索对局</span>
                  <input
                    type="search"
                    value={query}
                    placeholder="比赛名、地图或队名"
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <Field
                  label="录像来源"
                  value={source}
                  onChange={setSource}
                  options={[
                    ['', '全部来源'],
                    ...sources.map((item): [string, string] => [item, sourceNames[item] ?? item]),
                  ]}
                />
                <label className="field">
                  <span>文件日期起</span>
                  <input
                    type="date"
                    value={from}
                    max={until || undefined}
                    onChange={(event) => setFrom(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>文件日期止</span>
                  <input
                    type="date"
                    value={until}
                    min={from || undefined}
                    onChange={(event) => setUntil(event.target.value)}
                  />
                </label>
              </div>
            </section>
            <ComparisonAim
              players={roster}
              matches={selectedMatches}
              shared={cohort === 'shared'}
              aspect={aspect}
              ignoreMap={ignoreMap}
              toggleIgnoreMap={toggleIgnoreMap}
              openReport={openReport}
            />
            <div className="comparison-analytics">
              <DataComparison rows={selectedRows} players={roster} />
              <ComparisonTrend rows={selectedRows} players={roster} />
            </div>
            <section className="pane dash-card comparison-card" aria-labelledby="comparison-matches-title">
              <div className="row spread wrap">
                <h2 id="comparison-matches-title" tabIndex={-1}>
                  逐局战绩
                </h2>
                <div className="row wrap">
                  <span className="fine">文件时间 · 击杀 / 死亡 / 助攻</span>
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => document.getElementById('comparison-top')?.focus()}
                  >
                    返回选手与瞄准 ↑
                  </button>
                </div>
              </div>
              {visible.length ? (
                <div className="table-scroll comparison-match-scroll" tabIndex={0} aria-label="逐局比较表格">
                  <table className="matrix comparison-match-table">
                    <thead>
                      <tr>
                        <th scope="col">纳入</th>
                        <th scope="col">比赛</th>
                        {roster.map((p, i) => (
                          <th scope="col" className={slotClass(i)} key={p.id} title={p.name}>
                            {slots[i]} · {p.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((row) => (
                        <tr key={row.match.id} data-excluded={excluded.has(row.match.id)}>
                          <td>
                            <input
                              aria-label={`纳入 ${row.match.label}`}
                              type="checkbox"
                              checked={!excluded.has(row.match.id)}
                              onChange={() => toggleMatch(row.match.id)}
                            />
                          </td>
                          <td className="comparison-match-name">
                            <strong title={row.match.filename}>{row.match.label}</strong>
                            <small>
                              {fileDate(row.match.modified) || '日期未记录'} · {row.match.map} ·{' '}
                              {sourceNames[row.match.source] ?? row.match.source}
                            </small>
                            <span>
                              {row.match.teams[0]} <b className="mono">{row.match.score.join(' : ')}</b>{' '}
                              {row.match.teams[1]}
                            </span>
                          </td>
                          <MatchPerformance row={row} players={roster} openReport={openReport} />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty title={cohort === 'shared' && !common.length ? '没有共同对局' : '没有符合条件的对局'}>
                  {cohort === 'shared' && !common.length && (
                    <button type="button" className="secondary" onClick={() => switchCohort('own')}>
                      查看各自对局
                    </button>
                  )}
                </Empty>
              )}
            </section>
          </>
        ) : (
          <section className="pane dash-card">
            <Empty title="至少需要两位有本地录像的选手" />
          </section>
        )}
      </div>
    </main>
  )
}
