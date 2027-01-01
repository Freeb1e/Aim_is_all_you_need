import { Fragment, useMemo, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  Check,
  ChevronDown,
  Files,
  FolderOpen,
  HardDriveDownload,
  ListChecks,
  PencilLine,
  Search,
  Users,
} from 'lucide-react'
import type { Job, Library, Match } from './types'
import type { DemoGroup } from './demoGroups'
import { request, send, waitJob } from './api'
import { clock, sourceNames, supportsReplay } from './format'
import { Field, Toggle, Warn, Progress } from './ui'
import { AnalysisPanel, ReportCounts, useAnalysis } from './AnalysisPanel'
import './demo-library.css'

type Props = {
  library: Library
  groups: DemoGroup[]
  selected?: string
  choose: (id: string) => void
  edit: (match: Match) => void
  importFolder: () => void
  refresh: () => Promise<Library>
}
type View = 'active' | 'duplicates' | 'archived'
const timestamp = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})
function fileTime(m: Match) {
  return m.modified > 0 ? timestamp.format(m.modified) : ''
}
function mapName(m: Match) {
  return m.map?.replace(/^de_/, '') || '—'
}
function importTime(m: Match) {
  const date = Date.parse(m.created)
  return Number.isFinite(date) ? timestamp.format(date) : '未记录'
}
function matchesText(m: Match, query: string) {
  return (
    !query ||
    [m.label, m.filename, m.map, m.notes, m.id, ...m.teams, ...m.players.flatMap((p) => [p.name, p.id])]
      .join(' ')
      .toLowerCase()
      .includes(query)
  )
}

export default function DemoLibrary({ library, groups, selected, choose, edit, importFolder, refresh }: Props) {
  const [panel, setPanel] = useState<Set<string> | null>(null)
  const analysis = useAnalysis(library, panel !== null)
  const matches = useMemo(() => groups.filter((g) => !g.main.archived).map((g) => g.main), [groups])
  const [view, setView] = useState<View>('active')
  const [query, search] = useState('')
  const [source, setSource] = useState('')
  const [map, setMap] = useState('')
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const [order, setOrder] = useState('modified')
  const [progress, setProgress] = useState('')
  const [checked, setChecked] = useState(new Set<string>())
  const [expanded, expand] = useState('')
  const [pending, setPending] = useState(false)
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const archived = view === 'archived'
  const counts = useMemo(
    () => ({
      active: groups.filter((g) => !g.main.archived).length,
      duplicates: groups.filter((g) => !g.main.archived && g.versions.length > 1).length,
      archived: groups.filter((g) => g.main.archived).length,
    }),
    [groups],
  )
  const samples = library.samples.filter(
    (s) => !library.matches.some((m) => m.filename === s.name && m.size === s.size && m.modified === s.modified),
  )
  const maps = [...new Set(groups.map((g) => mapName(g.main)))].sort()
  const needle = query.trim().toLowerCase()
  const visible = useMemo(
    () =>
      groups
        .filter(({ main, versions }) => {
          if (!!main.archived !== archived || (view === 'duplicates' && versions.length < 2)) return false
          if (!archived && progress && analysis.coverage) {
            const aspect = progress.startsWith('wide') ? '16:9' : '4:3'
            const n = analysis.coverage[main.id]?.ready[aspect].length ?? 0
            const level = !n ? 'none' : n === main.players.length ? 'full' : 'part'
            if (!progress.endsWith(level)) return false
          }
          const day = fileTime(main).slice(0, 10)
          return (
            (!source || source === main.source) &&
            (!map || mapName(main) === map) &&
            (!from || day >= from) &&
            (!until || (!!day && day <= until)) &&
            versions.some((m) => matchesText(m, needle))
          )
        })
        .sort(({ main: a }, { main: b }) =>
          order === 'imported'
            ? (b.created ?? '').localeCompare(a.created ?? '')
            : order === 'rounds'
              ? b.rounds.length - a.rounds.length
              : b.modified - a.modified,
        ),
    [groups, archived, view, needle, source, map, from, until, order, progress, analysis.coverage],
  )
  const chosen = visible.filter(({ main }) => checked.has(main.id))
  function reset() {
    search('')
    setSource('')
    setMap('')
    setFrom('')
    setUntil('')
    setProgress('')
    setChecked(new Set())
  }
  async function update(action: 'prefer' | 'archive' | 'restore', ids: string[], message: string) {
    if (pending || !ids.length) return
    setPending(true)
    setError('')
    setNotice('')
    try {
      await send('/api/library/state', { action, ids })
      await refresh()
      setChecked(new Set())
      setNotice(message)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  function move(targets: DemoGroup[]) {
    const ids = targets.flatMap((g) => g.versions.map((v) => v.id))
    void update(
      archived ? 'restore' : 'archive',
      ids,
      (archived ? '已恢复 ' : '已归档 ') + targets.length + ' 场比赛',
    )
  }
  async function importSample(name: string) {
    setPending(true)
    setError('')
    try {
      const job = await request<Job>('/api/sample?' + new URLSearchParams({ name }), { method: 'POST' })
      const done = await waitJob(job, setJob)
      await refresh()
      choose(done.mid!)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setJob(null)
      setPending(false)
    }
  }
  const ActionIcon = archived ? ArchiveRestore : Archive
  if (panel)
    return (
      <AnalysisPanel
        matches={matches}
        selected={panel}
        initialAspect={progress.startsWith('narrow') ? '4:3' : '16:9'}
        analysis={analysis}
        close={() => setPanel(null)}
      />
    )
  const batch = analysis.batch
  return (
    <main className="dashboard demo-library">
      <div className="page-heading">
        <div className="row wrap">
          <h1>Demo 库</h1>
          <span className="fine">
            {library.matches.length} 份录像 · {counts.active} 场参与统计
          </span>
        </div>
        <div className="row wrap">
          <span className="fine">文件日期按录像的修改时间显示</span>
          <button
            className="secondary"
            aria-label="分析控制板"
            onClick={() => setPanel(new Set(archived ? [] : chosen.map(({ main }) => main.id)))}
          >
            <ListChecks /> 分析控制板
            {batch && ['running', 'paused'].includes(batch.state) && (
              <span className="lime">
                {batch.state === 'paused' ? '已暂停' : batch.done + ' / ' + batch.total}
              </span>
            )}
          </button>
          <button type="button" className="primary" onClick={importFolder}>
            <FolderOpen size={16} />
            目录批量导入
          </button>
        </div>
      </div>
      <section className="pane dash-card demo-panel" aria-label="录像管理">
        <div className="row spread wrap demo-view">
          <Toggle<View>
            label="录像状态"
            value={view}
            set={(next) => {
              setView(next)
              setProgress('')
              setChecked(new Set())
              expand('')
              setNotice('')
            }}
            items={[
              ['active', '在库 ' + counts.active],
              ['duplicates', '重复导入 ' + counts.duplicates],
              ['archived', '已归档 ' + counts.archived],
            ]}
          />
          <span className="fine">每场只统计一份。归档会将整场比赛移出统计，保留录像、报告和标注。</span>
        </div>
        <div className="demo-filters">
          <label className="field demo-query">
            <span>搜索录像</span>
            <div>
              <Search size={15} />
              <input
                aria-label="搜索录像"
                type="search"
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder="比赛、文件名、选手、Steam ID 或笔记"
              />
            </div>
          </label>
          <Field
            label="来源"
            value={source}
            onChange={setSource}
            options={[['', '全部来源'], ...Object.entries(sourceNames)]}
          />
          <Field
            label="地图"
            value={map}
            onChange={setMap}
            options={[['', '全部地图'], ...maps.map((name): [string, string] => [name, name])]}
          />
          <label className="field">
            <span>文件日期起</span>
            <input type="date" value={from} max={until || undefined} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="field">
            <span>文件日期止</span>
            <input type="date" value={until} min={from || undefined} onChange={(e) => setUntil(e.target.value)} />
          </label>
          <Field
            label="排序"
            value={order}
            onChange={setOrder}
            options={[
              ['modified', '文件时间从新到旧'],
              ['imported', '最近导入'],
              ['rounds', '回合数最多'],
            ]}
          />
          <button
            className="text-btn"
            type="button"
            onClick={reset}
            disabled={!query && !source && !map && !from && !until && !progress}
          >
            重置筛选
          </button>
        </div>
        {error && <Warn>{error}</Warn>}
        <div className="row spread wrap demo-bulk">
          <div className="row wrap">
            <label className="row">
              <input
                type="checkbox"
                aria-label="全选筛选结果"
                checked={!!visible.length && chosen.length === visible.length}
                disabled={!visible.length || pending}
                onChange={(e) => setChecked(new Set(e.target.checked ? visible.map((g) => g.main.id) : []))}
              />
              全选
            </label>
            <span className="fine">
              已选 {chosen.length} / {visible.length} 场
            </span>
            {!archived && analysis.coverage && (
              <select
                aria-label="选手报告进度"
                className="lib-coverage-filter"
                value={progress}
                onChange={(e) => {
                  setProgress(e.target.value)
                  setChecked(new Set())
                }}
              >
                <option value="">全部报告进度</option>
                <option value="wide-none">16:9 · 未分析</option>
                <option value="wide-part">16:9 · 部分完成</option>
                <option value="wide-full">16:9 · 全员完成</option>
                <option value="narrow-none">4:3 · 未分析</option>
                <option value="narrow-part">4:3 · 部分完成</option>
                <option value="narrow-full">4:3 · 全员完成</option>
              </select>
            )}
            {!archived && !!chosen.length && (
              <button
                className="secondary"
                type="button"
                onClick={() => setPanel(new Set(chosen.map(({ main }) => main.id)))}
              >
                <ListChecks /> 分析已选
              </button>
            )}
            <button
              className="secondary"
              type="button"
              disabled={!chosen.length || pending}
              onClick={() => move(chosen)}
            >
              <ActionIcon size={15} />
              {archived ? '批量恢复' : '批量归档'}
            </button>
          </div>
          {notice && (
            <span role="status" className="fine lime">
              {notice}
            </span>
          )}
        </div>
        <div className="demo-list">
          <div className="demo-line demo-cols" aria-hidden="true">
            <span />
            <span>比赛 / Demo 文件</span>
            <span>比分</span>
            <span>地图 · 来源</span>
            <span>文件时间</span>
            <span>操作</span>
          </div>
          {visible.map((group) => {
            const { main: m, versions } = group
            const duplicate = versions.length > 1
            const open = expanded === m.id
            const time = fileTime(m)
            return (
              <Fragment key={m.id}>
                <article className={'demo-line lib-item' + (selected === m.id ? ' chosen' : '')} data-open={open}>
                  <input
                    type="checkbox"
                    aria-label={'选择 ' + m.label}
                    checked={checked.has(m.id)}
                    disabled={pending}
                    onChange={(e) => {
                      const next = new Set(checked)
                      if (e.target.checked) next.add(m.id)
                      else next.delete(m.id)
                      setChecked(next)
                    }}
                  />
                  <div className="demo-title">
                    <div className="row">
                      <strong title={m.label}>{m.label}</strong>
                      {selected === m.id && !archived && <small className="demo-active">当前</small>}
                    </div>
                    <span className="mono" title={m.filename}>
                      {m.filename}
                    </span>
                    {!archived && analysis.coverage?.[m.id] && (
                      <ReportCounts
                        match={m}
                        info={analysis.coverage[m.id]}
                        open={() => setPanel(new Set([m.id]))}
                      />
                    )}
                  </div>
                  <div className="demo-stat">
                    <strong className="mono">{m.score.join(' : ')}</strong>
                    <small>
                      {m.rounds.length} 回合{m.duration ? ' · ' + clock(m.duration) : ''}
                    </small>
                  </div>
                  <div className="demo-stat">
                    <strong>{mapName(m)}</strong>
                    <small>{sourceNames[m.source] ?? m.source}</small>
                  </div>
                  <div className="demo-stat demo-time">
                    <strong>{time.slice(0, 10) || '时间未知'}</strong>
                    <small>
                      {time.slice(11)} · {Math.round(m.size / 1048576)} MB
                    </small>
                  </div>
                  <div className="demo-actions row">
                    <button
                      className={duplicate ? 'demo-duplicates' : 'text-btn'}
                      type="button"
                      aria-expanded={open}
                      aria-label={
                        (duplicate ? (open ? '收起副本' : '展开副本') : open ? '收起名单' : '查看名单') +
                        ' · ' +
                        m.label
                      }
                      onClick={() => expand(open ? '' : m.id)}
                    >
                      {duplicate ? <Files size={15} /> : <Users size={15} />}{' '}
                      {duplicate ? versions.length + ' 份' : '名单'}
                      <ChevronDown size={13} />
                    </button>
                    {!archived && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => choose(m.id)}
                        aria-label={(supportsReplay(m) ? '复盘 ' : '报告 ') + m.label}
                      >
                        {supportsReplay(m) ? '复盘' : '报告'} <ArrowUpRight size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon demo-edit"
                      disabled={pending}
                      title="编辑比赛信息"
                      aria-label={'编辑 ' + m.label}
                      onClick={() => edit(m)}
                    >
                      <PencilLine size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      title={archived ? '恢复' : '归档'}
                      disabled={pending}
                      aria-label={(archived ? '恢复 ' : '归档 ') + m.label}
                      onClick={() => move([group])}
                    >
                      <ActionIcon size={16} />
                    </button>
                  </div>
                </article>
                {open && (
                  <div className="demo-expanded">
                    <div className="demo-roster">
                      {m.teams.map((team, index) => (
                        <div key={index}>
                          <strong>{team}</strong>
                          <span>
                            {m.players
                              .filter((p) => p.squad === index)
                              .map((p) => p.name)
                              .join('  /  ')}
                          </span>
                        </div>
                      ))}
                    </div>
                    {m.notes && <p className="fine">{m.notes}</p>}
                    {duplicate && (
                      <div className="demo-copies">
                        {versions.map((v) => (
                          <div className="row wrap" key={v.id}>
                            <strong>{v.label}</strong>
                            <span className="mono">{v.id}</span>
                            <span>导入于 {importTime(v)}</span>
                            <span>文件时间 {fileTime(v)}</span>
                            {v.id === m.id ? (
                              <b className="row">
                                <Check size={14} />
                                {archived ? '恢复后统计' : '已用于统计'}
                              </b>
                            ) : (
                              !archived && (
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={pending}
                                  onClick={() =>
                                    void update(
                                      'prefer',
                                      [
                                        v.id,
                                        ...versions.filter((item) => item.id !== v.id).map((item) => item.id),
                                      ],
                                      '已更换统计录像',
                                    )
                                  }
                                >
                                  用于统计
                                </button>
                              )
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </Fragment>
            )
          })}
          {!visible.length && (
            <div className="demo-none">
              {groups.length ? '没有符合条件的录像' : '导入 Demo 后可在这里筛选和管理比赛。'}
            </div>
          )}
        </div>
      </section>
      {samples.length > 0 && (
        <details className="pane demo-samples" open={!groups.length}>
          <summary>可导入的本地样本 · {samples.length}</summary>
          {job && <Progress job={job} />}
          {samples.map((s) => (
            <button
              type="button"
              className="local-sample"
              key={s.name}
              onClick={() => void importSample(s.name)}
              disabled={pending}
            >
              <HardDriveDownload size={16} />
              {s.name}
              <span>导入</span>
            </button>
          ))}
        </details>
      )}
    </main>
  )
}
