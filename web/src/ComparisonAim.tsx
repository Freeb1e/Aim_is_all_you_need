import WeaponFilter, { PistolRoundFilter } from './WeaponFilter'
import { AimStyle } from './AimStyle'
import { useEffect, useId, useMemo, useState } from 'react'
import { ArrowUpRight, ChevronRight, Crosshair } from 'lucide-react'
import { mapTitle, show, supportsReplay } from './format'
import type { Aspect, Inspect, Match } from './types'
import { Empty, Field, Modal, Progress, Toggle } from './ui'
import { metricResults, compareAim, type AimFilters, type AimMetricValue } from './aimComparisonMetrics'
import { useAimReports, type AimSource } from './useAimReports'
import { slots, slotClass } from './comparisonSlots'
import './comparison-aim.css'

const baseline: AimFilters = { weapons: [], pistolOnly: false, distance: '', situation: '', side: '' }
const fileClock = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
type ComparisonAimProps = {
  players: readonly { id: string; name: string }[]
  matches: Match[]
  shared: boolean
  aspect: Aspect
  ignoreMap: boolean
  toggleIgnoreMap: () => void
  openReport: (mid: string, pid: string, aspect?: Aspect, clip?: Inspect) => void
}
type Loaded = ReturnType<typeof useAimReports>['included']
type Result = ReturnType<typeof metricResults>[number]

function fixtureLabel(match: Match) {
  const clock = match.modified > 0 ? fileClock.format(match.modified) : match.filename
  return match.label + ' · ' + mapTitle(match) + ' · ' + match.score.join(' : ') + ' · ' + clock
}

function resultsFor(metric: AimMetricValue, samples: (AimMetricValue | undefined)[]) {
  return metricResults(
    samples.map((sample) => sample?.value),
    metric.digits,
    metric.direction,
  )
}

function MetricCell({ metric, result, tied }: { metric: AimMetricValue; result: Result; tied: boolean }) {
  const note = result === 'win' ? '领先' : result === 'loss' ? '末位' : ''
  return (
    <td data-result={result} title={note ? (tied ? '并列' : '') + note : undefined}>
      <div className="aim-cell-reading">
        <strong>{show(metric.value, metric.digits, metric.unit)}</strong>
        {note && (
          <span className="aim-cell-result">
            {tied && '并列'}
            {note}
          </span>
        )}
        <small className="aim-cell-sample" data-small={metric.n > 0 && metric.n < 10}>
          {metric.shake && metric.unit === '%' ? (
            <>
              异常 {metric.shake.abnormal} / {metric.n}
              <span
                className="aim-shake-excluded"
                title={`排除片段中有 ${metric.shake.excludedChanges} 段急停变向`}
              >
                排除 {metric.shake.excluded}
              </span>
            </>
          ) : (
            <>样本 {metric.n}</>
          )}
        </small>
      </div>
    </td>
  )
}

function Gap({ left, right, result }: { left: AimMetricValue; right: AimMetricValue; result: Result }) {
  if (result === 'missing') return <span className="aim-muted">数据不足</span>
  if (result === 'tie') return <span className="aim-muted">持平</span>
  const diff = Number(left.value!.toFixed(left.digits)) - Number(right.value!.toFixed(right.digits))
  return (
    <>
      {diff > 0 ? '+' : ''}
      {show(diff, left.digits, left.unit === '%' ? ' 个百分点' : left.unit)}
    </>
  )
}

function playbackWindow(match: Match, fragment?: Inspect) {
  if (!fragment || !supportsReplay(match)) return
  const round = match.rounds.find((r) => r.number === fragment.round)
  if (!round) return
  const lead = match.interval > 0 ? Math.round(0.25 / match.interval) : 0
  return {
    ...fragment,
    start: Math.max(round.start, fragment.start - lead),
    end: Math.min(round.end, fragment.end + lead),
    focus: Math.max(round.start, Math.min(round.end, fragment.focus)),
  }
}

function ShakeInfo({ sample }: { sample: AimMetricValue }) {
  const shake = sample.shake
  if (!shake) return null
  return (
    <div className="aim-shake-info">
      <span>
        异常 {shake.abnormal} · 排除 {shake.excluded}
      </span>
      <span>
        急停变向 {shake.changes} · 其中排除 {shake.excludedChanges}
      </span>
      {shake.changes > shake.excludedChanges && (
        <span>
          变向片段标记 {shake.flaggedTurns} / {shake.changes - shake.excludedChanges}
        </span>
      )}
      {shake.excluded > 0 && <span>{shake.reasons.map(([reason, n]) => reason + ' × ' + n).join('、')}</span>}
    </div>
  )
}

function ShakeMethod() {
  return (
    <div className="aim-shake-method fine">
      <p>
        首发取开枪前最多 150 毫秒（至少 100 毫秒）。连射取同一目标从首发到最后一发，至少 3 发且持续 160
        毫秒，击杀后停计。
      </p>
      <p>
        逐帧扣除对手上胸相对你的角位移，再去除跟枪和压枪的慢趋势。使用录像记录的视角，不再叠加每发子弹的后坐偏移。
      </p>
      <p>
        同轴折返要在视角和相对误差上同时出现。首发至少 2 次（相对摆幅 ≥0.16°），连射至少 3
        次（≥0.04°）。两者都要求每秒 ≥8 次、该轴残差 RMS ≥0.08°，且净位移小于路径的 70%。
      </p>
      <p>急停变向单独计数。快速修枪和分段压枪也可能被标记，点「回看」核对。交火情境按首枪归属。</p>
    </div>
  )
}

function MetricDetails({
  metric,
  included,
  filters,
  players,
  close,
  openReport,
}: {
  metric: AimMetricValue
  included: Loaded
  filters: AimFilters
  players: ComparisonAimProps['players']
  close: () => void
  openReport: ComparisonAimProps['openReport']
}) {
  const rows = useMemo(() => {
    const matches = new Map<string, { match: Match; stats: (AimMetricValue | undefined)[] }>()
    for (const { match, side, report } of included) {
      const row = matches.get(match.id) ?? { match, stats: [] }
      row.stats[side] = compareAim([report], filters).metrics.find((m) => m.key === metric.key)
      matches.set(match.id, row)
    }
    return [...matches.values()]
  }, [included, filters, metric.key])
  return (
    <Modal title={metric.label + ' · 逐局样本'} close={close} wide>
      <p className="fine">{metric.description}</p>
      {metric.shake && <ShakeMethod />}
      <div className="table-scroll aim-detail-table">
        <table className="matrix" aria-label={metric.label + '逐局数据'}>
          <thead>
            <tr>
              <th scope="col">对局 · 文件时间</th>
              {players.map((p, index) => (
                <th key={p.id} scope="col">
                  {slots[index]} · {p.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ match, stats }) => {
              const results = resultsFor(
                metric,
                players.map((_, i) => stats[i]),
              )
              return (
                <tr key={match.id}>
                  <th scope="row" title={match.filename}>
                    {fixtureLabel(match)}
                  </th>
                  {players.map((person, i) => {
                    const sample = stats[i]
                    const example = sample?.shake?.example
                    const turn = sample?.shake?.turnClip
                    const clips = [example, turn !== example ? turn : undefined].flatMap((candidate) => {
                      const clip = playbackWindow(match, candidate)
                      if (!clip) return []
                      const title = candidate === turn ? '急停变向 · ' + clip.title : clip.title
                      return [{ ...clip, title }]
                    })
                    return (
                      <td key={person.id} data-result={results[i]}>
                        {sample ? (
                          <>
                            <button
                              type="button"
                              aria-label={'打开选手 ' + slots[i] + ' 的整场报告 · ' + match.label}
                              onClick={() => openReport(match.id, person.id, included[0].scope.aspect)}
                            >
                              {show(sample.value, sample.digits, sample.unit)} <small>({sample.n})</small>
                              <ArrowUpRight size={13} aria-hidden="true" />
                            </button>
                            <ShakeInfo sample={sample} />
                            {clips.map((clip) => (
                              <button
                                type="button"
                                key={clip.start}
                                className="aim-shake-replay"
                                aria-label={`回看选手 ${slots[i]} · ${match.label} · 第 ${clip.round} 回合 · ${clip.title}`}
                                onClick={() => openReport(match.id, person.id, included[0].scope.aspect, clip)}
                              >
                                回看 R{clip.round} · {clip.title}
                                <ArrowUpRight size={13} aria-hidden="true" />
                              </button>
                            ))}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}

function useSplitTable() {
  const media = useMemo(() => window.matchMedia('(min-width: 1360px)'), [])
  const [wide, setWide] = useState(media.matches)
  useEffect(() => {
    const update = () => setWide(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [media])
  return wide
}

function AimResults({
  players,
  included,
  openReport,
}: {
  players: ComparisonAimProps['players']
  included: Loaded
  openReport: ComparisonAimProps['openReport']
}) {
  const [filters, setFilters] = useState<AimFilters>(baseline)
  const [expanded, expand] = useState('')
  const [section, selectSection] = useState('')
  const weapons = useMemo(() => {
    const names = new Set<string>()
    for (const { report } of included) {
      for (const entry of report.duels) if (entry.weapon) names.add(entry.weapon)
      for (const group of report.groups) if (group.weapon) names.add(group.weapon)
      for (const window of report.windows) if (window.quality && window.weapon) names.add(window.weapon)
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [included])
  const change =
    <K extends keyof AimFilters>(key: K) =>
    (v: AimFilters[K]) =>
      setFilters((current) => ({ ...current, [key]: v }))
  const summaries = useMemo(
    () =>
      players.map((_, i) => {
        const docs = included.filter((entry) => entry.side === i).map((entry) => entry.report)
        return { ...compareAim(docs, filters), games: docs.length }
      }),
    [included, filters, players],
  )
  const metrics = summaries[0].metrics
  const pair = players.length === 2
  const categories = [...new Set(metrics.map((metric) => metric.category))]
  const current = categories.includes(section) ? section : ''
  const sections = current ? [current] : categories
  const rows = metrics.flatMap((metric, i) => {
    if (current && metric.category !== current) return []
    const samples = summaries.map((summary) => summary.metrics[i])
    return [{ metric, samples, results: resultsFor(metric, samples) }]
  })
  const split = useSplitTable()
  // Keep all six shake rows together at the top of the right table.
  const groups =
    split && !current
      ? [
          sections.filter((s, i) => i < 2 || s === '连射表现'),
          sections.filter((s, i) => i >= 2 && s !== '连射表现'),
        ]
      : [sections]
  const shakeOnly = current === '手抖因子'
  const outdated = summaries.reduce((total, side) => total + side.outdated, 0)
  const factors = summaries.map((side) => side.metrics.filter((m) => m.shake && m.unit === '%'))
  const detail = metrics.find((m) => m.key === expanded)
  const noSample = summaries.some((side) => !side.count)
  return (
    <>
      <div className="comparison-aim__filters">
        <WeaponFilter weapons={weapons} value={filters.weapons} onChange={change('weapons')} />
        <Field
          label="距离"
          value={filters.distance}
          onChange={change('distance')}
          options={[
            ['', '全部距离'],
            ['near', '≤500 HU'],
            ['mid', '501–1200 HU'],
            ['far', '>1200 HU'],
          ]}
        />
        <Field
          label="交火情境"
          value={filters.situation}
          onChange={change('situation')}
          options={[
            ['', '全部情境'],
            ['hold', '架枪起手'],
            ['fast', '快速拉枪'],
            ['exchange', '互相交火'],
          ]}
        />
        <Field
          label="阵营"
          value={filters.side}
          onChange={change('side')}
          options={[
            ['', '全部阵营'],
            ['CT', 'CT'],
            ['T', 'T'],
          ]}
        />
        <Field
          label="指标分类"
          value={current}
          options={[
            ['', '全部 ' + metrics.length + ' 项'],
            ...categories.map((name): [string, string] => [name, name]),
          ]}
          onChange={selectSection}
        />
        <PistolRoundFilter checked={filters.pistolOnly} onChange={change('pistolOnly')} />
        <button
          type="button"
          className="text-btn"
          onClick={() => {
            setFilters(baseline)
            selectSection('')
          }}
          disabled={
            !current &&
            !filters.weapons.length &&
            !filters.pistolOnly &&
            !filters.distance &&
            !filters.situation &&
            !filters.side
          }
        >
          重置条件
        </button>
      </div>
      <div className="comparison-aim__summary" aria-label="单项对比结果">
        {summaries.map((side, i) => (
          <div key={players[i].id} className={`aim-side-sample ${slotClass(i)}`}>
            <strong>
              {slots[i]} · {players[i].name}
            </strong>
            <span>
              {side.games} 局 ·{' '}
              {shakeOnly ? `首发 ${factors[i][0].n} 段 · 连射 ${factors[i][1].n} 段` : side.count + ' 次交火'}
            </span>
            {!shakeOnly && <b>领先 {rows.filter(({ results }) => results[i] === 'win').length} 项</b>}
          </div>
        ))}
      </div>
      {(!current || current === '定位与开火' || current === '预瞄与首发') && (
        <AimStyle
          players={players.map((p, i) => ({
            id: p.id,
            name: slots[i] + ' · ' + p.name,
            duels: summaries[i].duels,
          }))}
        />
      )}
      <div className="comparison-aim__legend">
        {!current || shakeOnly ? (
          <button
            className="text-btn aim-shake-filter"
            type="button"
            aria-pressed={shakeOnly}
            onClick={() => selectSection(shakeOnly ? '' : '手抖因子')}
          >
            {shakeOnly ? '查看全部指标' : '只看手抖因子'}
          </button>
        ) : null}
        {shakeOnly ? (
          <span>
            手抖因子 = 异常片段数 ÷ 可判定片段数。六项仅供参考，不计排名。金色代表样本少于 10
            个，点指标查看排除原因和回放。
          </span>
        ) : (
          <>
            <span className="aim-legend-win">领先</span>
            <span className="aim-legend-loss">末位</span>
            <span>
              按显示精度比较，至少两人有数据才排名。并列第一都计入领先项，全员持平和参考项用灰色。金色表示样本不足
              10 个。
            </span>
          </>
        )}
      </div>
      {shakeOnly && <ShakeMethod />}
      {outdated > 0 && (!current || shakeOnly) && (
        <p className="fine aim-shake-outdated">
          {outdated} 份旧报告缺少手抖数据，请重新生成报告。这部分片段已从手抖统计中排除。
        </p>
      )}
      {noSample && !shakeOnly && (
        <p className="fine aim-notice">
          有选手在当前条件下没有可计时的开枪交火。请检查筛选、地图版本和报告覆盖范围。
        </p>
      )}
      <div className="table-scroll aim-matrix-wrap" role="region" tabIndex={0} aria-label="瞄准对比结果">
        <div className="aim-tables" data-split={groups.length > 1}>
          {groups.map((group, index) => (
            <table
              key={index}
              className="matrix comparison-aim__table"
              aria-label={index === 0 ? '同条件瞄准指标' : '手抖、跟枪与稳定性指标'}
            >
              <thead>
                <tr>
                  <th scope="col">
                    瞄准指标 <small>点名称看逐局</small>
                  </th>
                  {players.map((p, i) => (
                    <th className={slotClass(i)} scope="col" key={p.id} title={p.name}>
                      {slots[i]} · {p.name}
                    </th>
                  ))}
                  {pair && (
                    <th scope="col" className="comparison-aim__difference">
                      差值（A − B）
                    </th>
                  )}
                </tr>
              </thead>
              {group.map((section) => (
                <tbody key={section} aria-label={section}>
                  <tr className="aim-category-row">
                    <th scope="rowgroup" colSpan={players.length + (pair ? 2 : 1)}>
                      {section}
                      {section === '手抖因子' && !shakeOnly && (
                        <span className="aim-shake-heading">异常 / 有效片段 · 不计排名</span>
                      )}
                    </th>
                  </tr>
                  {rows
                    .filter(({ metric }) => metric.category === section)
                    .map(({ metric: left, samples, results }) => (
                      <tr key={left.key}>
                        <th scope="row" aria-label={left.label}>
                          <button
                            type="button"
                            className="aim-metric-open"
                            onClick={() => expand(left.key)}
                            title={left.description}
                          >
                            {left.label} <ChevronRight size={14} aria-hidden="true" />
                          </button>
                          <small>
                            {left.direction === 'higher'
                              ? '↑ 越高越好'
                              : left.direction === 'lower'
                                ? '↓ 越低越好'
                                : '参考项'}
                          </small>
                        </th>
                        {samples.map((sample, i) => (
                          <MetricCell
                            key={players[i].id}
                            metric={sample}
                            result={results[i]}
                            tied={results.indexOf(results[i]) !== results.lastIndexOf(results[i])}
                          />
                        ))}
                        {pair && (
                          <td className="comparison-aim__difference">
                            <Gap left={left} right={samples[1]} result={results[0]} />
                          </td>
                        )}
                      </tr>
                    ))}
                </tbody>
              ))}
            </table>
          ))}
        </div>
      </div>
      <p className="fine">
        点指标名查看计算方法、逐局数值和原报告。以所选录像的有效样本合并计算，命中率按实际命中次数和有效分母计算。差值按显示精度计算。
      </p>
      {(filters.situation || filters.distance) && (
        <p className="fine">
          静稳持枪窗口没有距离或交火情境标记。按交火情境筛选时，连射表现会隐藏，手抖因子按每组首发归属。
        </p>
      )}
      {detail && (
        <MetricDetails
          metric={detail}
          included={included}
          filters={filters}
          players={players}
          openReport={openReport}
          close={() => expand('')}
        />
      )}
    </>
  )
}

type AimPropsWithAspect = ComparisonAimProps & { setAspect: (aspect: Aspect) => void }

function AimPanel({
  players,
  matches,
  shared,
  aspect,
  setAspect,
  ignoreMap,
  toggleIgnoreMap,
  openReport,
}: AimPropsWithAspect) {
  const heading = useId()
  const [single, setSingle] = useState(false)
  const [ids, choose] = useState<Record<string, string>>({})
  const [retried, retry] = useState(false)
  const choices = useMemo(() => {
    const relevant = players.map((p) =>
      matches.filter((m) => m.players.some((candidate) => candidate.id === p.id)),
    )
    const common = relevant[0].find((m) => relevant.every((list) => list.includes(m)))
    const lists = relevant.map((rows, i) => {
      if (!single) return rows
      const demo = rows.find((m) => m.id === ids[players[i].id]) ?? common ?? rows[0]
      return demo ? [demo] : []
    })
    return { lists, relevant }
  }, [players, matches, ids, single])
  const sources = useMemo(() => {
    const result: AimSource[] = []
    for (const match of matches) {
      for (const side of players.keys()) {
        if (
          single ? choices.lists[side][0]?.id !== match.id : !match.players.some((p) => p.id === players[side].id)
        )
          continue
        result.push({ match, side, scope: { mid: match.id, pid: players[side].id, aspect, ignoreMap } })
      }
    }
    return result
  }, [matches, players, aspect, ignoreMap, choices, single])
  const { included, ready, checking, progress, errors, generate, cancel } = useAimReports(
    sources,
    shared && !single,
  )
  const complete = ready === sources.length
  const canCompare = choices.lists.every((list) => list.length > 0)
  const mismatches = new Set(
    included.filter(({ match }) => match.mapMatch === false).map(({ match }) => match.id),
  ).size
  const estimated = included.some(({ report }) => report.duels.some((d) => d.timed && d.estimate))
  const selectMatch = (side: number, id: string) => {
    choose((previous) => ({ ...previous, [players[side].id]: id }))
  }
  return (
    <section className="pane dash-card comparison-aim" aria-labelledby={heading}>
      <div className="row spread wrap comparison-aim__title">
        <h2 className="row" id={heading}>
          <Crosshair size={18} className="lime" aria-hidden="true" />
          同条件瞄准对比
        </h2>
        <span className="fine" role="status">
          {checking ? '正在读取瞄准报告 · ' : ''}已就绪 {ready} / {sources.length} 份
        </span>
        <div className="comparison-aim__scope">
          <Toggle
            label="瞄准样本范围"
            value={single ? 'single' : 'all'}
            set={(v) => setSingle(v === 'single')}
            small
            items={[
              ['all', '所选对局汇总'],
              ['single', '指定录像'],
            ]}
          />
          <Field
            label="统计画幅"
            value={aspect}
            options={[
              ['16:9', '16:9'],
              ['4:3', '4:3'],
            ]}
            onChange={(v) => setAspect(v === '4:3' ? '4:3' : '16:9')}
          />
          <label className="comparison-aim__policy">
            <input type="checkbox" role="switch" checked={ignoreMap} onChange={toggleIgnoreMap} />
            忽略地图版本差异
          </label>
        </div>
      </div>
      {single && (
        <div className="comparison-aim__sources">
          {choices.lists.map((games, i) => (
            <Field
              key={slots[i]}
              label={'选手 ' + slots[i] + ' 的录像'}
              value={games[0]?.id ?? ''}
              options={
                choices.relevant[i].length
                  ? choices.relevant[i].map((m): [string, string] => [m.id, fixtureLabel(m)])
                  : [['', '当前范围没有录像']]
              }
              onChange={(id) => selectMatch(i, id)}
            />
          ))}
        </div>
      )}
      {!canCompare ? (
        <Empty title="当前范围缺少可比录像" sub="请给每位选手至少纳入一局比赛。" />
      ) : progress ? (
        <div className="comparison-aim__progress">
          <div className="row spread wrap">
            <p className="fine" role="status">
              {progress.cancelling
                ? '正在取消'
                : `正在分析 ${progress.index + 1} / ${progress.total} · ${players[progress.source.side].name} · ${progress.source.match.label}`}
            </p>
            <button className="text-btn" disabled={progress.cancelling} type="button" onClick={cancel}>
              取消瞄准对比
            </button>
          </div>
          <Progress job={progress.job ?? null} locked />
        </div>
      ) : !checking && !complete ? (
        <div className="comparison-aim__waiting">
          <div>
            <strong>还有 {sources.length - ready} 份瞄准报告待分析</strong>
            <p className="fine">
              已就绪的报告可直接使用。{shared && !single && '共同对局仅统计所有选手报告齐全的比赛。'}
            </p>
            {errors.length > 0 && (
              <details>
                <summary>查看未完成原因</summary>
                {errors.map((error) => (
                  <p className="fine" key={error.key}>
                    {players[error.side].name} · {error.match.label} · {error.message}
                  </p>
                ))}
              </details>
            )}
          </div>
          <button
            type="button"
            className="primary"
            onClick={() => {
              retry(true)
              void generate()
            }}
          >
            {retried && errors.length ? '重试未完成报告' : '生成瞄准对比'}
          </button>
        </div>
      ) : null}
      {mismatches > 0 && !ignoreMap && (
        <p className="fine aim-notice">有 {mismatches} 场录像与地图几何版本不同，已排除仅能估算计时的片段。</p>
      )}
      {estimated && <p className="fine aim-notice">当前包含地图版本不同的估算计时。</p>}
      {canCompare &&
        (included.length ? (
          <AimResults included={included} players={players} openReport={openReport} />
        ) : (
          !checking && (
            <p className="fine comparison-aim__empty">
              生成报告后可查看各位选手的预瞄偏差、开火时机、手抖因子、跟枪、稳定性和连射表现。
            </p>
          )
        ))}
    </section>
  )
}

export default function ComparisonAim(props: ComparisonAimProps) {
  const [aspect, setAspect] = useState<Aspect>(props.aspect)
  return (
    <AimPanel
      key={props.players
        .map((p) => p.id)
        .sort()
        .join('/')}
      {...props}
      aspect={aspect}
      setAspect={setAspect}
    />
  )
}
