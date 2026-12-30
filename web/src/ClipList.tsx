import WeaponFilter from './WeaponFilter'
import { isPistolRound, matchesWeapon } from './weapons'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Crosshair,
  ListFilter,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { confidence, inspect, modes, moves, nickname, place, results, rnum } from './format'
import { Field, Empty, Pop } from './ui'
import type { Duel, Inspect, Match, OpenClip, Report } from './types'
export type ClipListProps = {
  match: Match
  report: Report
  selection: Inspect
  open: OpenClip
  browse: () => void
}
const initial = {
  mode: '',
  movement: '',
  side: '',
  confidence: '',
  distance: '',
  opponents: '',
  round: '',
  state: '',
}
const entries = (obj: Record<string, string>): [string, string][] => [['', '全部'], ...Object.entries(obj)]
export function ClipList({ match, report, selection, open, browse }: ClipListProps) {
  const [fields, setFields] = useState(initial),
    [selected, setSelected] = useState<string[]>([]),
    [search, setSearch] = useState('')
  const [tab, setTab] = useState(
    selection.kind === 'duel' && report.duels.find((d) => d.id === selection.id)?.outcome === 'contact'
      ? 'contact'
      : 'duel',
  )
  const active = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const count = Object.values(fields).filter(Boolean).length + Number(selected.length > 0)
  const guns = useMemo(() => [...new Set(report.duels.map((d) => d.weapon).filter(Boolean))].sort(), [report])
  function field(k: keyof typeof fields, label: string, options: [string, string][]) {
    return (
      <Field
        label={label}
        value={fields[k]}
        options={options}
        onChange={(v) => setFields({ ...fields, [k]: v })}
      />
    )
  }
  const pool = useMemo(
    () =>
      report.duels.filter((d) => {
        if (
          search &&
          ![
            nickname(match, d.target),
            place(d.place),
            place(d.enemyPlace),
            d.weapon,
            rnum(d.round),
            d.review?.note,
          ]
            .join(' ')
            .toLowerCase()
            .includes(search.trim().toLowerCase())
        )
          return false
        if (
          fields.mode &&
          !(fields.mode === 'holds' ? d.held : fields.mode === 'flicks' ? d.fast : d.mode === fields.mode)
        )
          return false
        if (fields.movement && d.movement !== fields.movement) return false
        if (fields.side && d.side !== fields.side) return false
        if (
          fields.round === 'pistol' ? !isPistolRound(d.round) : fields.round && String(d.round) !== fields.round
        )
          return false
        if (!matchesWeapon(d.weapon, selected)) return false
        if (fields.confidence && d.confidence !== fields.confidence) return false
        if (fields.opponents && (fields.opponents === 'multi' ? d.opponents < 2 : d.opponents > 1)) return false
        if (
          fields.distance &&
          (fields.distance === 'near'
            ? d.distance > 500
            : fields.distance === 'middle'
              ? d.distance <= 500 || d.distance > 1200
              : d.distance <= 1200)
        )
          return false
        if (
          fields.state &&
          (fields.state === 'timed'
            ? !d.timed
            : fields.state === 'notes'
              ? !d.review
              : fields.state === 'miss'
                ? d.outcome !== 'miss'
                : fields.state === 'nofire'
                  ? Boolean(d.shots.length)
                  : !d.ignored)
        )
          return false
        return true
      }),
    [fields, selected, report, search, match],
  )
  const pass = (d: Duel, f: string) =>
    f === 'duel' ? d.outcome !== 'contact' : f === 'all' ? true : d.outcome === f
  const shown = useMemo(() => pool.filter((d) => pass(d, tab)), [pool, tab])
  const reset = () => {
    setFields(initial)
    setSelected([])
    setSearch('')
    setTab('all')
  }
  useEffect(() => {
    const button = active.current,
      root = list.current
    if (button && root) {
      const y = button.offsetTop
      if (y < root.scrollTop || y + button.offsetHeight > root.scrollTop + root.clientHeight)
        root.scrollTop = Math.max(0, y - root.clientHeight * 0.36)
    }
  }, [selection, shown])
  const missing = selection.kind === 'duel' && !shown.some((d) => d.id === selection.id)
  return (
    <aside className="pane clip-list">
      <div className="clips-title row spread">
        <h2>
          交火片段 <span className="num-hint">{shown.length}</span>
        </h2>
        <Pop
          label="筛选片段"
          align="left"
          className={'icon filter-btn ' + (count ? 'lime' : '')}
          button={
            <>
              <SlidersHorizontal />
              {!!count && <em>{count}</em>}
            </>
          }
        >
          {(hide) => (
            <div className="filter-menu">
              <div className="row spread">
                <b>筛选条件</b>
                <button className="text-btn" onClick={reset}>
                  <RotateCcw size={13} />
                  重置
                </button>
              </div>
              <div className="filter-grid">
                {field('mode', '瞄准方式', entries({ holds: '全部架枪', flicks: '全部拉枪', ...modes }))}
                {field('movement', '接敌身法', entries(moves))}
                <WeaponFilter weapons={guns} value={selected} onChange={setSelected} />
                {field('round', '回合', [
                  ['', '全部'],
                  ['pistol', '仅手枪局 · R1 / R13'],
                  ...match.rounds.map((r): [string, string] => [String(r.number), rnum(r.number)]),
                ])}
                {field('side', '阵营', entries({ CT: 'CT', T: 'T' }))}
                {field('distance', '距离 · HU', entries({ near: '≤ 500', middle: '501–1200', far: '> 1200' }))}
                {field('opponents', '敌人数量', entries({ single: '单目标或无视线', multi: '多目标' }))}
                {field('confidence', '置信度', entries(confidence))}
                {field(
                  'state',
                  '样本状态',
                  entries({
                    timed: '可计时',
                    notes: '已标注',
                    excluded: '已排除',
                    miss: '未命中',
                    nofire: '未开枪',
                  }),
                )}
              </div>
              <button className="primary" onClick={hide}>
                查看 {shown.length} 个片段
              </button>
            </div>
          )}
        </Pop>
      </div>
      <div className="search">
        <Search size={15} />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="搜索选手、点位、武器"
          aria-label="搜索交火片段"
        />
        {search && (
          <button className="tiny" onClick={() => setSearch('')}>
            <X size={14} />
          </button>
        )}
      </div>
      <div className="list-tabs">
        {[
          ['all', '全部'],
          ['duel', '交火'],
          ['kill', '击杀'],
          ['death', '阵亡'],
          ['contact', '接触'],
        ].map(([k, v]) => (
          <button
            key={k}
            title={v + ' · ' + pool.filter((d) => pass(d, k)).length}
            className={tab === k ? 'on' : ''}
            onClick={() => setTab(k)}
          >
            {v}
          </button>
        ))}
      </div>
      {missing && !!shown.length && (
        <button className="filtered-out" onClick={reset}>
          <ListFilter size={13} />
          显示当前片段
        </button>
      )}
      <div className="clip-scroll" ref={list}>
        {!shown.length && (
          <Empty title="没有匹配的片段">
            <button className="text-btn" onClick={reset}>
              清除筛选
            </button>
          </Empty>
        )}
        {shown.map((d) => {
          const chosen = selection.id === d.id
          return (
            <button
              key={d.id}
              ref={chosen ? active : null}
              className={'clip-entry ' + (chosen ? 'picked ' : '') + (d.ignored ? 'ignored' : '')}
              onClick={() => open(inspect(d))}
              title={[
                d.weapon,
                Math.round(d.distance) + ' HU',
                moves[d.movement],
                d.firstHit == null ? '无可判定首发' : d.firstHit ? '首发命中' : '首发未命中',
                '置信度' + confidence[d.confidence],
              ].join(' · ')}
              aria-current={chosen ? 'true' : undefined}
            >
              <span className="entry-top">
                <span className={'r-tag ' + d.side}>{rnum(d.round)}</span>
                <strong>{nickname(match, d.target)}</strong>
                {d.review && <Check size={13} className="lime" />}
                <span className={'result ' + d.outcome}>
                  {d.headshot && <Crosshair size={12} />}
                  {results[d.outcome]}
                </span>
              </span>
              <span className="entry-meta">
                <span>{place(d.place)}</span>
                <ChevronRight size={11} />
                <span>{place(d.enemyPlace)}</span>
                <span className="entry-mode">{modes[d.mode]}</span>
              </span>
            </button>
          )
        })}
      </div>
      <div className="list-footer">
        <button title="清除筛选，显示所有接触" onClick={reset}>
          全部 {report.summary.contacts} 次接触
        </button>
        <button onClick={browse}>
          <ArrowUpRight size={13} /> 回合浏览
        </button>
      </div>
    </aside>
  )
}
