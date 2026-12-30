import { Fragment, useId, useMemo, useState } from 'react'
import { ArrowUpRight, ChevronDown, ListFilter, Search } from 'lucide-react'
import { show, sourceNames } from './format'
import type { Match, Player } from './types'
import { Empty, Field } from './ui'

const fileDay = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const fileClock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const resultNames = { win: '胜', loss: '负', draw: '平', unknown: '—' }

function perRound(total: number | null | undefined, rounds: number) {
  return total != null && rounds > 0 ? total / rounds : null
}

function record(player: Player) {
  return `${player.kills} / ${player.deaths} / ${player.assists ?? '—'}`
}

function MatchScoreboard({ match, playerId, id }: { match: Match; playerId: string; id: string }) {
  return (
    <div className="match-scoreboards" id={id} role="region" aria-label={`${match.label} 完整战绩`}>
      {[0, 1].map((squad) => {
        const team = match.teams[squad] || `队伍 ${squad + 1}`
        const players = match.players
          .filter((player) => player.squad === squad)
          .map((player) => ({ player, adr: perRound(player.damage, player.rounds) }))
          .sort((a, b) => (b.adr ?? -1) - (a.adr ?? -1))
        return (
          <div className="match-scoreboard-team" key={squad}>
            <div className="row spread match-scoreboard-heading">
              <h3>{team}</h3>
              <strong className="mono">{match.score[squad] ?? '—'}</strong>
            </div>
            <table className="matrix match-scoreboard-table" aria-label={`${team} 战绩`}>
              <thead>
                <tr>
                  <th scope="col">选手 / Steam ID</th>
                  <th scope="col">K / D / A</th>
                  <th scope="col" aria-sort="descending">
                    ADR <span aria-hidden="true">↓</span>
                  </th>
                  <th scope="col">RWS</th>
                </tr>
              </thead>
              <tbody>
                {players.map(({ player, adr }) => (
                  <tr key={player.id} className={player.id === playerId ? 'selected' : undefined}>
                    <th scope="row" className="match-scoreboard-player">
                      <span title={player.name}>{player.name}</span>
                      <code>{player.id}</code>
                    </th>
                    <td>{record(player)}</td>
                    <td>{show(adr)}</td>
                    <td>{show(perRound(player.rwsTotal, player.rounds), 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}

export default function MatchFilter({
  matches,
  playerId,
  selected,
  onSelectionChange,
  current,
  openMatch,
}: {
  matches: Match[]
  playerId: string
  selected: ReadonlySet<string>
  onSelectionChange: (ids: Set<string>) => void
  current: string
  openMatch: (id: string) => void
}) {
  const heading = useId()
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const [source, setSource] = useState('')
  const [result, setResult] = useState('')
  const [sort, setSort] = useState('newest')
  const [expandedMatches, setExpandedMatches] = useState(() => new Set([current]))
  const rows = useMemo(
    () =>
      matches.flatMap((match) => {
        const player = match.players.find((candidate) => candidate.id === playerId)
        if (!player) return []
        const date = match.modified > 0 ? new Date(match.modified) : null
        const validDate = date && Number.isFinite(date.getTime()) ? date : null
        const own = match.score[player.squad]
        const opponent = match.score[1 - player.squad]
        const result: keyof typeof resultNames =
          own == null || opponent == null ? 'unknown' : own > opponent ? 'win' : own < opponent ? 'loss' : 'draw'
        const adr = perRound(player.damage, player.rounds)
        const rws = perRound(player.rwsTotal, player.rounds)
        return [
          {
            match,
            player,
            date: validDate,
            day: validDate ? fileDay.format(validDate) : '',
            own,
            opponent,
            result,
            adr,
            rws,
          },
        ]
      }),
    [matches, playerId],
  )
  const query = search.trim().toLowerCase()
  const visible = useMemo(
    () =>
      rows
        .filter(({ match, day, own, opponent, result: rowResult }) => {
          if (source && match.source !== source) return false
          if (result && rowResult !== result) return false
          if ((from || until) && (!day || (from && day < from) || (until && day > until))) return false
          if (!query) return true
          const fields = [
            match.label,
            match.filename,
            match.map,
            ...match.teams,
            `${own}:${opponent}`,
            `${own}-${opponent}`,
            match.score.join(':'),
          ]
          return (
            fields.some((field) => field.toLowerCase().includes(query)) ||
            match.players.some(
              (player) => player.name.toLowerCase().includes(query) || player.id.includes(query),
            ) ||
            `${own}:${opponent}` === query.replace(/\s/g, '').replace(/：/g, ':')
          )
        })
        .sort((a, b) => {
          const dates = (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0)
          if (sort === 'adr' || sort === 'rws') {
            return (b[sort] ?? -1) - (a[sort] ?? -1) || dates
          }
          if (sort === 'oldest' && a.date && b.date) return -dates
          return dates
        }),
    [rows, source, result, from, until, query, sort],
  )
  const sources = [...new Set(rows.map(({ match }) => match.source))]
  const selectedCount = rows.filter(({ match }) => selected.has(match.id)).length
  const visibleSelectedCount = visible.filter(({ match }) => selected.has(match.id)).length
  const filtered = Boolean(query || from || until || source || result || sort !== 'newest')
  const missingStats = visible.some(({ match }) =>
    match.players.some((player) => player.assists == null || player.damage == null || player.rwsTotal == null),
  )
  const reset = () => {
    setSearch('')
    setFrom('')
    setUntil('')
    setSource('')
    setResult('')
    setSort('newest')
  }
  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onSelectionChange(next)
  }
  const toggleScoreboard = (id: string) => {
    setExpandedMatches((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <section className="pane dash-card match-filter" aria-labelledby={heading}>
      <div className="row spread wrap">
        <h2 id={heading} className="row">
          <ListFilter size={18} className="lime" aria-hidden="true" />
          对局筛选
        </h2>
        <span className="match-filter-count" role="status">
          显示 {visible.length} / {rows.length} 局 · 已选 {selectedCount} 局
        </span>
      </div>
      <div className="match-filter-fields">
        <label className="field">
          <span>比赛搜索</span>
          <div className="search">
            <Search aria-hidden="true" size={15} />
            <input
              type="search"
              placeholder="比赛名、地图、比分、选手昵称或 Steam ID"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </label>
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
        <Field
          label="来源"
          value={source}
          onChange={setSource}
          options={[['', '所有来源'], ...sources.map((id): [string, string] => [id, sourceNames[id] ?? id])]}
        />
        <Field
          label="赛果"
          value={result}
          onChange={setResult}
          options={[
            ['', '全部赛果'],
            ['win', '胜'],
            ['loss', '负'],
            ['draw', '平'],
          ]}
        />
        <Field
          label="排序"
          value={sort}
          onChange={setSort}
          options={[
            ['newest', '最新文件'],
            ['oldest', '最早文件'],
            ['adr', 'ADR 从高到低'],
            ['rws', 'RWS 从高到低'],
          ]}
        />
      </div>
      <div className="row wrap match-filter-actions" role="group" aria-label="选择对局">
        <button
          className="secondary"
          type="button"
          disabled={!visible.length || visibleSelectedCount === visible.length}
          onClick={() => onSelectionChange(new Set([...selected, ...visible.map(({ match }) => match.id)]))}
        >
          添加筛选结果
        </button>
        <button
          className="secondary"
          type="button"
          disabled={
            !visible.length || (visibleSelectedCount === visible.length && selected.size === visible.length)
          }
          onClick={() => onSelectionChange(new Set(visible.map(({ match }) => match.id)))}
        >
          仅选筛选结果
        </button>
        <button
          className="text-btn"
          type="button"
          disabled={!selected.size}
          onClick={() => onSelectionChange(new Set())}
        >
          清空选择
        </button>
        <button className="text-btn" type="button" disabled={!filtered} onClick={reset}>
          重置筛选
        </button>
      </div>
      <p className="fine match-filter-note">
        勾选的对局计入下方统计。文件时间来自录像文件的修改时间，可能与开赛时间不同。
      </p>
      {visible.length ? (
        <div className="table-scroll" role="region" aria-label="比赛列表" tabIndex={0}>
          <table className="matrix match-filter-table">
            <thead>
              <tr>
                <th scope="col">选入</th>
                <th scope="col">文件时间</th>
                <th scope="col">比赛</th>
                <th scope="col">地图</th>
                <th scope="col">来源</th>
                <th scope="col">比分</th>
                <th scope="col">赛果</th>
                <th scope="col">
                  <abbr title="当前选手的击杀 / 死亡 / 助攻">K / D / A</abbr>
                </th>
                <th scope="col">
                  <abbr title="当前选手的每回合平均伤害">ADR</abbr>
                </th>
                <th scope="col">
                  <abbr title="当前选手的每回合平均胜局贡献">RWS</abbr>
                </th>
                <th scope="col">报告</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ match, player, date, day, own, opponent, result: rowResult, adr, rws }) => {
                const expanded = expandedMatches.has(match.id)
                const scoreboardId = `${heading}-${match.id}-scoreboard`
                return (
                  <Fragment key={match.id}>
                    <tr className="match-filter-row" data-selected={selected.has(match.id)}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`选择 ${match.label}`}
                          checked={selected.has(match.id)}
                          onChange={() => toggle(match.id)}
                        />
                      </td>
                      <td>
                        {date ? (
                          <time dateTime={date.toISOString()}>
                            {day} {fileClock.format(date)}
                          </time>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="match-filter-title">
                        <span title={match.label}>{match.label}</span>
                        <small title={match.filename}>{match.filename}</small>
                        <button
                          className="match-scoreboard-toggle"
                          type="button"
                          aria-expanded={expanded}
                          aria-controls={expanded ? scoreboardId : undefined}
                          onClick={() => toggleScoreboard(match.id)}
                        >
                          <ChevronDown size={14} aria-hidden="true" />
                          {expanded ? '收起战绩' : '查看战绩'}
                        </button>
                      </td>
                      <td>{match.map}</td>
                      <td>{sourceNames[match.source] ?? match.source}</td>
                      <td>{own == null || opponent == null ? '—' : `${own} : ${opponent}`}</td>
                      <td className={`match-filter-result ${rowResult}`}>{resultNames[rowResult]}</td>
                      <td>{record(player)}</td>
                      <td>{show(adr)}</td>
                      <td>{show(rws, 2)}</td>
                      <td>
                        <button
                          className="match-filter-open"
                          type="button"
                          aria-current={match.id === current ? 'true' : undefined}
                          onClick={() => openMatch(match.id)}
                        >
                          打开报告 <ArrowUpRight size={13} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="match-scoreboard-detail">
                        <td colSpan={11}>
                          <MatchScoreboard match={match} playerId={playerId} id={scoreboardId} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="没有符合条件的比赛" sub="试试重置筛选或导入包含这位选手的 demo。" />
      )}
      {missingStats && (
        <p className="fine match-filter-note">
          部分记录缺少助攻、ADR 或 RWS。重新导入原始 demo 可补齐录像中可读取的数据。
        </p>
      )}
    </section>
  )
}
