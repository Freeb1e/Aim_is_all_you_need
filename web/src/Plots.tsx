import { useState } from 'react'
import type { Clip, Duel, Frame, XY, Inspect } from './types'
import { clamp, deg, nearest } from './format'
import { Toggle } from './ui'
export function seriesPath(points: ([number, number] | null)[]) {
  let lift = true,
    text = ''
  for (const p of points) {
    if (!p) {
      lift = true
      continue
    }
    text += (lift ? 'M' : ' L') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)
    lift = false
  }
  return text
}
const delta = (a: Frame, b: Frame): XY => [
  -(((a[3] - b[3] + 540) % 360) - 180) * Math.cos((b[4] * Math.PI) / 180),
  b[4] - a[4],
]
function rangeOf(data: number[]) {
  const n = Math.max(0.25, ...data.map(Math.abs))
  return (
    [0.25, 0.5, 1, 2, 3, 5, 8, 10, 15, 20, 30, 45, 60, 90, 120, 180].find((x) => x > n * 1.04) ?? Math.ceil(n)
  )
}

export function AngularPath({
  clip: c,
  index,
  selection,
  seek,
}: {
  clip: Clip
  index: number
  selection: Inspect
  seek: (n: number) => void
}) {
  const [mode, setMode] = useState<'relative' | 'start'>('relative')
  const relative = mode === 'relative' && !!c.targetData
  const from = nearest(c.ticks, selection.start),
    to = nearest(c.ticks, selection.end)
  const track = c.players.find((p) => p.pid === c.pid)!
  const first = track.frames[from]
  const positions = c.ticks.map((_, k): XY | null =>
    relative
      ? c.targetData![k][5]
        ? [-c.targetData![k][0], -c.targetData![k][1]]
        : null
      : delta(track.frames[k], first),
  )
  const section = positions.slice(from, to + 1)
  const values = section.flatMap((x) => x ?? []).filter(Number.isFinite)
  const radius = rangeOf(values)
  const scale = 80 / radius
  const point = (v: XY): XY => [149 + v[0] * scale, 93 - v[1] * scale]
  const trackPos = positions.map((x) => (x ? point(x) : null))
  const end = clamp(index, from - 1, to)
  const shots = c.shots.filter((s) => s.pid === c.pid && s.tick >= selection.start && s.tick <= selection.end)
  const current = trackPos[index]
  const record = positions[index]
  return (
    <div className="angle-plot">
      <div className="row spread plot-key">
        <h3>瞄准轨迹</h3>
        {c.targetData ? (
          <Toggle
            small
            items={[
              ['relative', '相对头部'],
              ['start', '视角'],
            ]}
            value={mode}
            set={setMode}
            label="轨迹参考点"
          />
        ) : (
          <small>相对起始角</small>
        )}
      </div>
      <svg
        viewBox="0 0 298 186"
        role="img"
        aria-label="角度平面上的准星轨迹，横向向右为正，纵向向上为正"
        className="angle-svg"
      >
        <defs>
          <clipPath id="plotarea">
            <rect width="298" height="186" rx="7" />
          </clipPath>
        </defs>
        <g clipPath="url(#plotarea)">
          {Array.from({ length: 15 }, (_, k) => (
            <path
              key={k}
              d={'M' + (149 + (k - 7) * 20) + ' 0v186 M0 ' + (93 + (k - 7) * 20) + 'h298'}
              stroke="var(--grid)"
              strokeWidth=".65"
            />
          ))}
          <path d="M0 93h298 M149 0v186" stroke="#5d6873" strokeDasharray="3 4" />
          {relative && c.targetData![index][5] > 0 && (
            <circle
              cx={149}
              cy={93}
              r={clamp(((Math.atan2(5, c.targetData![index][3]) * 180) / Math.PI) * scale, 2, 62)}
              fill="#fc886619"
              stroke="var(--orange)"
              strokeWidth="1.15"
            />
          )}
          <path d="M144 93h10 M149 88v10" stroke="#d2dbe4" strokeWidth="1.3" />
          <path
            d={seriesPath(trackPos.slice(from, to + 1))}
            stroke="#7b8390"
            strokeWidth="1.55"
            fill="none"
            strokeLinejoin="round"
          />
          <path
            d={seriesPath(trackPos.slice(from, end + 1))}
            stroke="var(--lime)"
            strokeWidth="1.85"
            fill="none"
            strokeLinejoin="round"
          />
          {shots.map((s, k) => {
            const j = nearest(c.ticks, s.tick),
              pt = trackPos[j]
            return (
              pt && (
                <g key={s.id} onClick={() => seek(j)} className="click">
                  <title>{'第 ' + (k + 1) + ' 发 · tick ' + s.tick}</title>
                  <circle
                    cx={pt[0]}
                    cy={pt[1]}
                    r={4.1}
                    fill={j <= index ? 'var(--gold)' : '#252c34'}
                    stroke="var(--gold)"
                    strokeWidth={1.5}
                  />
                  <circle cx={pt[0]} cy={pt[1]} r={7} fill="transparent" />
                </g>
              )
            )
          })}
          {current && (
            <g transform={'translate(' + current.join(' ') + ')'}>
              <circle r={7} fill="#c9fa5632" stroke="var(--lime)" />
              <circle r={3.4} fill="var(--lime)" />
            </g>
          )}
        </g>
        <g fill="#95a2ad" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
          <text x="8" y="16">
            +{radius}°
          </text>
          <text x="8" y="178">
            −{radius}°
          </text>
          <text x="291" y="177" textAnchor="end">
            {record ? deg(record[0]) + '  /  ' + deg(record[1]) : '—'}
          </text>
        </g>
        {!values.length && (
          <text x="149" y="50" textAnchor="middle" fill="#bbc3ca" fontSize="12">
            无可见头部参考点
          </text>
        )}
      </svg>
      <div className="row path-key">
        <span>
          <i className="swatch lime-line" />
          视角
        </span>
        <span>
          <i className="swatch dot gold-bg" />
          开火
        </span>
        {relative && (
          <span>
            <i className="swatch ring" />
            头部估计
          </span>
        )}
      </div>
    </div>
  )
}

export function TimePlot({
  clip: c,
  index,
  seek,
  duel,
}: {
  clip: Clip
  index: number
  seek: (n: number) => void
  duel?: Duel
}) {
  const [axis, setAxis] = useState<'err' | 'speed' | 'turn'>(c.targetData ? 'err' : 'speed')
  const [hover, setHover] = useState<number | null>(null)
  const actor = c.players.find((p) => p.pid === c.pid)!
  const measure = axis === 'err' && !c.targetData ? 'speed' : axis
  const vals = actor.frames.map((f, i) => {
    if (!f[9]) return null
    if (measure === 'err') return c.targetData?.[i]?.[5] ? c.targetData[i][2] : null
    if (measure === 'speed') return f[8]
    return i && c.good[i]
      ? (Math.hypot(...delta(f, actor.frames[i - 1])) * 1000) / Math.max(0.001, c.times[i] - c.times[i - 1])
      : null
  })
  const start = duel ? nearest(c.ticks, duel.start) : 0
  const stop = duel ? nearest(c.ticks, duel.end) : vals.length - 1
  const visibleValues = vals.slice(start, stop + 1).filter((v): v is number => v != null)
  const peak = Math.max(...visibleValues, measure === 'err' ? 1 : 10)
  const cap = measure === 'err' ? rangeOf([peak]) : Math.ceil(peak / 50) * 50
  const tx = (i: number) => ((c.times[i] - c.times[0]) / (c.times.at(-1)! - c.times[0] || 1)) * 1000
  const path = seriesPath(vals.map((v, i) => (v == null ? null : [tx(i), 86 - (clamp(v, 0, cap) / cap) * 80])))
  const unit = measure === 'err' ? '°' : measure === 'speed' ? ' HU/s' : ' °/s'
  const pick = (e: React.PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return nearest(
      c.times,
      c.times[0] + (c.times.at(-1)! - c.times[0]) * clamp((e.clientX - box.left) / box.width, 0, 1),
    )
  }
  const cursor = hover ?? index
  const title = measure === 'err' ? '头部角误差' : measure === 'turn' ? '转动速度' : '水平移动速度'
  return (
    <div className="time-chart">
      <div className="row spread">
        <div className="row">
          <h3>{title}</h3>
          <b className="mono lime">
            {vals[cursor] == null ? '—' : vals[cursor]!.toFixed(measure === 'err' ? 2 : 0) + unit}
          </b>
        </div>
        <Toggle
          small
          label="时间曲线"
          value={measure}
          set={setAxis}
          items={
            c.targetData
              ? [
                  ['err', '角误差'],
                  ['speed', '移动'],
                  ['turn', '转动'],
                ]
              : [
                  ['speed', '移动'],
                  ['turn', '转动'],
                ]
          }
        />
      </div>
      <div
        className="time-plot"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          seek(pick(e))
        }}
        onPointerMove={(e) => {
          setHover(pick(e))
          if (e.buttons === 1) seek(pick(e))
        }}
        onPointerLeave={() => setHover(null)}
      >
        <svg preserveAspectRatio="none" viewBox="0 0 1000 90" aria-label={title + '随时间变化'}>
          {[6, 46, 86].map((y) => (
            <path key={y} d={'M0 ' + y + 'h1000'} stroke="var(--grid)" strokeDasharray={y === 86 ? '' : '3 5'} />
          ))}
          {duel && <rect x={tx(start)} width={tx(stop) - tx(start)} y={6} height={80} fill="#b7f54909" />}
          {c.shots
            .filter((s) => s.pid === c.pid)
            .map((s) => (
              <line
                key={s.id}
                x1={tx(nearest(c.ticks, s.tick))}
                x2={tx(nearest(c.ticks, s.tick))}
                y1="6"
                y2="86"
                stroke={s.hits.length ? '#f4a85266' : '#79828880'}
                strokeDasharray="3 3"
              />
            ))}
          <path
            d={path}
            fill="none"
            stroke="var(--lime)"
            strokeWidth="1.8"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="y-labels">
          <small>{cap}</small>
          <small>{cap / 2}</small>
          <small>0</small>
        </div>
        <i className="cursor-line" style={{ left: tx(index) / 10 + '%' }} />
        {hover != null && (
          <span className="plot-tooltip" style={{ left: clamp(tx(hover) / 10, 8, 92) + '%' }}>
            tick {c.ticks[hover]}
          </span>
        )}
      </div>
    </div>
  )
}
