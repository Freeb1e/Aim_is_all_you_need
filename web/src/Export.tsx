import { useState } from 'react'
import { ChevronDown, FileSpreadsheet } from 'lucide-react'
import { bookmarkUrl } from './Bookmark'
import {
  supportsReplay,
  body,
  confidence,
  deg,
  eventNames,
  faces,
  flags,
  fromBurst,
  fromJitter,
  inspect,
  modes,
  moves,
  ms,
  nickname,
  pct,
  place,
  results,
  show,
} from './format'
import type { Match, Report, Summary, Maybe } from './types'
import { Pop, Toggle } from './ui'

type Row = Record<string, unknown>
// CSV values from filenames, nicknames and notes are untrusted strings. Numeric
// fields (including negative angles) remain numbers.
function cell(v: unknown) {
  if (v == null) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  if (typeof v === 'boolean') return v ? '1' : '0'
  const t = String(v)
  const value = /^[\s\uFEFF]*[=+\-@]/.test(t) ? "'" + t : t
  return '"' + value.replaceAll('"', '""') + '"'
}
function download(rows: Row[], name: string) {
  if (!rows.length) return
  const columns = Object.keys(rows[0])
  const content = [columns.map(cell).join(','), ...rows.map((r) => columns.map((k) => cell(r[k])).join(','))]
  const url = URL.createObjectURL(
    new Blob(['\ufeff' + content.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8;' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = name + '.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 3000)
}

export function CSVExport({ match: m, report: r }: { match: Match; report: Report }) {
  const base = {
    比赛: m.label,
    地图: m.map,
    选手: nickname(m, r.pid),
    画幅: r.aspect,
    算法: r.algorithm,
    修订: r.revision,
  }
  const hasDamage = !!m.rawCounts.player_hurt
  const options = [
    {
      key: 'duels',
      name: '交火与接触',
      n: r.duels.length,
      rows: () =>
        r.duels.map((d) => ({
          ...base,
          回合: d.round,
          阵营: d.side,
          对手: nickname(m, d.target),
          位置: place(d.place),
          对手位置: place(d.enemyPlace),
          武器: d.weapon,
          距离_HU: d.distance,
          结果: results[d.outcome],
          身法: moves[d.movement],
          情境: faces[d.front],
          瞄准方式: modes[d.mode],
          架枪起手: d.held,
          拉枪动作: d.fast,
          分类临界: d.borderline,
          置信度: confidence[d.confidence],
          可计时: d.timed,
          粗估: d.estimate,
          人工排除: d.ignored,
          风险: d.flags.map((f) => flags[f] ?? f).join(' / '),
          开始_tick: d.start,
          结束_tick: d.end,
          焦点_tick: d.focus,
          ...Object.fromEntries(
            Object.entries(eventNames).map(([key, label]) => [label + '_tick', d.eventTicks[key]]),
          ),
          预瞄总偏差_deg: d.startError,
          预瞄水平_deg: d.startOffset?.[0],
          预瞄垂直_deg: d.startOffset?.[1],
          启动_ms: d.startMs,
          定位耗时_ms: d.acquireMs,
          首见进区_ms: d.entryMs,
          定位角速_deg_s: d.turnSpeed,
          定位角速P95_deg_s: d.turnP95,
          路径效率: d.efficiency,
          过冲_deg: d.overshoot,
          回拉_ms: d.recoveryMs,
          跟枪误差_deg: d.trackError,
          进区至开火_ms: d.triggerMs,
          首发_ms: d.fireMs,
          首发准星误差_deg: d.firstError,
          首发方向误差_deg: d.shotError,
          首发移动速度_HU_s: d.firstSpeed,
          首伤_ms: d.hitMs,
          首伤发序: d.hitSeq,
          发数: d.shots.length,
          命中发数: hasDamage ? d.hitShots : null,
          首发命中: d.firstHit,
          输出伤害: hasDamage ? d.damage : null,
          受到伤害: hasDamage ? d.damageTaken : null,
          标注: d.review?.note,
          本机回放: supportsReplay(m) ? bookmarkUrl(r, inspect(d)).href : '',
        })),
    },
    {
      key: 'shots',
      name: '逐发记录',
      n: r.summary.gunShots,
      rows: () =>
        r.groups.flatMap((g) =>
          g.points.map((p) => ({
            ...base,
            回合: g.round,
            阵营: g.side,
            位置: place(g.place),
            武器: g.weapon,
            组号: 'G' + g.id,
            组长: g.count,
            发序: p.seq,
            tick: p.tick,
            对手: p.target ? nickname(m, p.target) : null,
            目标存疑: p.ambiguous,
            转火: g.transfer,
            疑似击杀后续射: p.postKill,
            移动速度_HU_s: p.speed,
            视角_X_deg: p.view?.[0],
            视角_Y_deg: p.view?.[1],
            开火方向_X_deg: p.fire?.[0],
            开火方向_Y_deg: p.fire?.[1],
            相对头部_X_deg: p.aim?.[0],
            相对头部_Y_deg: p.aim?.[1],
            原始弹着数: p.rawImpactCount,
            弹着投影_X_deg: p.impact?.[0],
            弹着投影_Y_deg: p.impact?.[1],
            方向组R50_deg: g.fireCircle.r50,
            方向组R90_deg: g.fireCircle.r90,
            弹着组R50_deg: g.impactCircle.r50,
            弹着组R90_deg: g.impactCircle.r90,
            命中: hasDamage ? p.hit : null,
            伤害: hasDamage ? p.damage : null,
            部位: p.parts.map((k) => body[k] || k).join(' / '),
            本机回放: supportsReplay(m) ? bookmarkUrl(r, fromBurst(g, p.tick)).href : '',
          })),
        ),
    },
    {
      key: 'windows',
      name: '稳定性窗口',
      n: r.windows.length,
      rows: () =>
        r.windows.map((w) => ({
          ...base,
          回合: w.round,
          阵营: w.side,
          位置: place(w.place),
          武器: w.weapon,
          时段: w.kind === 'still' ? '静止架枪' : w.kind === 'mobile' ? '移动预瞄' : '稳定跟随',
          开始_tick: w.start,
          结束_tick: w.end,
          中心_tick: w.tick,
          质量合格: w.quality,
          移动速度_HU_s: w.speed,
          角波动RMS_deg: w.rms,
          横向RMS_deg: w.x,
          纵向RMS_deg: w.y,
          角波动P95_deg: w.p95,
          反转次数_每秒: w.reversals,
          去趋势前漂移: w.drift,
          跟随相对RMS_deg: w.relative,
          本机回放: supportsReplay(m) ? bookmarkUrl(r, fromJitter(w)).href : '',
        })),
    },
  ]
  return (
    <Pop
      label="导出 CSV"
      className="secondary"
      button={
        <>
          <FileSpreadsheet /> CSV <ChevronDown />
        </>
      }
    >
      {(close) => (
        <div className="menu-list csv-list">
          <div className="menu-head">整场明细 · 含本机链接</div>
          {options.map((opt) => (
            <button
              key={opt.key}
              className="choice"
              disabled={!opt.n}
              onClick={() => {
                download(
                  opt.rows(),
                  'aim-' + opt.key + '-' + r.mid + '-' + r.pid + '-' + r.aspect.replace(':', 'x'),
                )
                close()
              }}
            >
              {opt.name} <small className="mono">{opt.n}</small>
            </button>
          ))}
          <p className="fine">包括排除和低置信样本。缺失值留空，布尔值为 1 或 0。</p>
        </div>
      )}
    </Pop>
  )
}

export function HistoryGraph({
  matches,
  history,
  current,
  select,
}: {
  matches: Match[]
  history: { mid: string; summary: Summary | null }[]
  current: string
  select: (id: string) => void
}) {
  const [metric, set] = useState<'startError' | 'fireMs' | 'first' | 'jitter'>('fireMs')
  const series = matches.map((m) => {
    const summary = history.find((d) => d.mid === m.id)?.summary
    const value = summary
      ? metric === 'first'
        ? summary.firstN
          ? summary.firstHits / summary.firstN
          : null
        : summary[metric]
      : null
    return { m, value }
  })
  const available = series.filter((d) => d.value != null)
  if (available.length < 2 && history.filter((h) => h.summary).length < 2) return null
  const values = available.map((a) => a.value!)
  const lo = metric === 'first' ? 0 : Math.min(0, ...values),
    hi = metric === 'first' ? 1 : Math.max(0.001, ...values)
  const format = (v: Maybe) =>
    metric === 'first'
      ? v != null
        ? pct(v, 1, 1)
        : '—'
      : metric === 'fireMs'
        ? ms(v)
        : metric === 'jitter'
          ? show(v, 3, '°')
          : deg(v)
  const width = Math.max(630, series.length * 100),
    x = (i: number) => 42 + (i * (width - 84)) / (matches.length - 1)
  const y = (v: number) => 101 - ((v - lo) / (hi - lo)) * 70
  return (
    <div className="history-graph">
      <div className="row spread wrap">
        <span className="fine">按文件日期排列 · 点击数据点打开比赛</span>
        <Toggle
          small
          label="趋势指标"
          value={metric}
          set={set}
          items={[
            ['fireMs', '首发用时'],
            ['startError', '预瞄偏差'],
            ['first', '首发命中'],
            ['jitter', '静稳 RMS'],
          ]}
        />
      </div>
      <div className="table-scroll">
        <svg
          width={width}
          height={132}
          style={{ minWidth: width }}
          viewBox={'0 0 ' + width + ' 132'}
          role="img"
          aria-label="选手跨场趋势"
        >
          {[34, 68, 102].map((row) => (
            <line
              key={row}
              x1="15"
              y1={row}
              x2={width - 15}
              y2={row}
              stroke="var(--line)"
              strokeDasharray="3 4"
            />
          ))}
          {series.map(({ value: v, m }, i) => {
            const prev = series[i - 1]?.value
            return (
              <g
                key={m.id}
                className="click"
                onClick={() => {
                  if (v != null) select(m.id)
                }}
              >
                <title>{m.label + ' · ' + format(v)}</title>
                {v != null && prev != null && (
                  <line
                    x1={x(i - 1)}
                    y1={y(prev)}
                    x2={x(i)}
                    y2={y(v)}
                    stroke="var(--sky)"
                    strokeWidth="2"
                    opacity=".72"
                  />
                )}
                {v != null && (
                  <>
                    <circle
                      cx={x(i)}
                      cy={y(v)}
                      r={current === m.id ? 6 : 4.5}
                      fill={current === m.id ? 'var(--lime)' : 'var(--sky)'}
                    />
                    <circle cx={x(i)} cy={y(v)} r="13" fill="transparent" />
                  </>
                )}
                <text x={x(i)} y={v != null ? y(v) - 13 : 61} textAnchor="middle" fill="var(--ink)">
                  {format(v)}
                </text>
                <text x={x(i)} y="123" textAnchor="middle" fill="var(--muted)">
                  {new Date(m.modified).toLocaleDateString('zh-CN')}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
