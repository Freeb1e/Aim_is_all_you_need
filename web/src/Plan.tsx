import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Maximize2, Minus, Plus } from 'lucide-react'
import type { Clip, Duel, Match, OpenClip } from './types'
import { clamp, inspect, nickname, place, results, rnum } from './format'
import { Empty, Toggle } from './ui'
import type { ViewSettings } from './scene/engine'

type Plan = { x: number; y: number; width: number; height: number; unit: number; image: string }
let pending: Promise<Plan> | undefined
async function mapData(): Promise<Plan> {
  const response = await fetch('/api/plan')
  if (!response.ok) throw new Error('无法读取地图平面')
  const raw = await response.arrayBuffer()
  const [x, y, width, height, unit] = new Int32Array(raw, 0, 5)
  const z = new Uint8Array(raw, 20)
  if (width * height !== z.length || !unit) throw new Error('平面尺寸不正确')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!,
    pixels = ctx.createImageData(width, height)
  for (let i = 0; i < z.length; i++) {
    const v = z[i]
    if (!v) continue
    const near = [z[i - 1], z[i + 1], z[i - width], z[i + width]]
    const edge = near.some((n) => !n),
      step = near.some((n) => Math.abs(n - v) > 20)
    const brightness = v * 0.15 + (edge ? 32 : step ? 13 : 0)
    pixels.data[i * 4] = 40 + brightness
    pixels.data[i * 4 + 1] = 49 + brightness
    pixels.data[i * 4 + 2] = 59 + brightness
    pixels.data[i * 4 + 3] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  return { x, y, width, height, unit, image: canvas.toDataURL() }
}
function usePlan() {
  const [plan, set] = useState<Plan>()
  const [error, fail] = useState(false)
  useEffect(() => {
    let stale = false
    pending ??= mapData()
    pending
      .then((v) => {
        if (!stale) set(v)
      })
      .catch(() => {
        pending = undefined
        if (!stale) fail(true)
      })
    return () => {
      stale = true
    }
  }, [])
  return { plan, error }
}
const rad = Math.PI / 180
const point = (p: Plan, v: number[]) => [(v[0] - p.x) / p.unit, (p.y - v[1]) / p.unit] as const
const labels: [number, number, string][] = [
  [-495, -2080, 'A'],
  [-2024, 270, 'B'],
  [-733, -743, 'MID'],
  [-1390, -1770, 'CT'],
  [1275, -130, 'T'],
]
const colors: Record<string, string> = {
  kill: '#a7ef99',
  hit: '#fed28a',
  miss: '#a0acbf',
  death: '#ff7f7c',
  received: '#f3a06b',
  contact: '#a1acba',
}
function Ground({ p }: { p: Plan }) {
  return (
    <>
      <rect x="-2000" y="-2000" width="4544" height="4484" fill="#10151b" />
      <image href={p.image} width={p.width} height={p.height} />
      <g stroke="#c4dfff" strokeOpacity=".05" strokeWidth=".5">
        {Array.from({ length: 32 }, (_, k) => (
          <path key={k} d={'M' + (k * 32 - 205) + ' -200v940 M-205 ' + (k * 32 - 205) + 'h980'} />
        ))}
      </g>
      <g textAnchor="middle" fontFamily="IBM Plex Sans Variable,sans-serif" fontWeight="650" fillOpacity=".57">
        {labels.map(([x, y, text], k) => {
          const [u, v] = point(p, [x, y])
          return (
            <text key={text} x={u} y={v + 4} fontSize={k < 2 ? 21 : 11} fill={k < 2 ? '#f7c77b' : '#c1cbd5'}>
              {text}
            </text>
          )
        })}
      </g>
    </>
  )
}

function lastPresent(c: Clip, pid: string, index: number) {
  const track = c.players.find((p) => p.pid === pid)
  if (!track) return null
  if (track.frames[index]?.[9]) return track.frames[index]
  const k = track.frames.findLastIndex((f, i) => i <= index && !!f[9])
  return track.frames[k] ?? null
}
type Props = { c: Clip; index: number; match: Match; view: ViewSettings }

export function Tactical({ c, index, match, view }: Props) {
  const { plan: p, error } = usePlan()
  const [zoom, setZoom] = useState(1),
    [full, fit] = useState(false),
    [pan, setPan] = useState({ x: 0, y: 0 })
  const ref = useRef<SVGSVGElement>(null)
  const drag = useRef<{ x: number; y: number; px: number; py: number } | undefined>(undefined)
  const scaleBy = (f: number) => setZoom((z) => clamp(f * z, 0.38, 4))
  useEffect(() => {
    const el = ref.current
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      scaleBy(Math.exp(-e.deltaY * 0.0015))
    }
    el?.addEventListener('wheel', wheel, { passive: false })
    return () => el?.removeEventListener('wheel', wheel)
  }, [p])
  if (!p) return <div className="scene-load">{error ? '平面图不可用' : '投影 Mirage 地图…'}</div>
  const actor = lastPresent(c, c.pid, index) ?? c.players.find((x) => x.pid === c.pid)!.frames[index]
  const target = c.target ? lastPresent(c, c.target, index) : null
  const [x, y] = point(p, actor)
  const yaw = actor[3] * rad
  const [u, v] = target ? point(p, target) : [x + 65 * Math.cos(yaw), y - 65 * Math.sin(yaw)]
  const cx = (full ? p.width / 2 : (x + u) / 2) + pan.x
  const cy = (full ? p.height / 2 : (y + v) / 2) + pan.y
  const height = (full ? p.height : clamp(112 + Math.abs(x - u) * 0.63 + Math.abs(y - v), 175, 515)) / zoom
  const width = (height * 16) / 9,
    f = width / 760
  const polar = (a: number, length: number) => [
    x + (Math.cos(a) * length) / p.unit,
    y - (Math.sin(a) * length) / p.unit,
  ]
  const visible = c.fan?.[index] || []
  const half =
    Math.atan(Math.cos(actor[4] * rad) * Math.tan((rad * actor[7]) / 2) * (view.wide ? 4 / 3 : 1)) / rad
  const cone = visible.flatMap((d, j) => {
    const angle = j * 2 - 60
    return Math.abs(angle) <= half ? [polar(yaw + angle * rad, d).join(',')] : []
  })
  const aim = polar(yaw, (c.wall[index] > 0 ? c.wall[index] : 2600) * Math.cos(actor[4] * rad))
  const shot = c.shots.findLast((s) => s.pid === c.pid && s.tick <= c.ticks[index])
  const trail = c.players
    .find((t) => t.pid === c.pid)!
    .frames.slice(Math.max(0, index - 75), index + 1)
    .filter((a) => a[9])
    .map((a) => point(p, a).join(','))
  return (
    <div className="tactical">
      <svg
        className="tactical-map"
        ref={ref}
        viewBox={[cx - width / 2, cy - height / 2, width, height].join(' ')}
        aria-label="Mirage 俯视回放"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (d) {
            const scale = width / e.currentTarget.clientWidth
            setPan({ x: d.px - (e.clientX - d.x) * scale, y: d.py - (e.clientY - d.y) * scale })
          }
        }}
        onPointerUp={() => {
          drag.current = undefined
        }}
        onPointerCancel={() => {
          drag.current = undefined
        }}
      >
        <Ground p={p} />
        {view.smoke &&
          c.smokes
            .filter((s) => s.start <= c.ticks[index] && s.end >= c.ticks[index])
            .map((s, i) => {
              const [sx, sy] = point(p, s.pos)
              return (
                <circle
                  key={i}
                  cx={sx}
                  cy={sy}
                  r={144 / p.unit}
                  fill="#a8afb8"
                  stroke="#cad3df"
                  strokeWidth={f}
                  fillOpacity=".45"
                  strokeDasharray="3 2"
                />
              )
            })}
        {cone.length > 1 && view.frustum && (
          <polygon
            points={[[x, y].join(','), ...cone].join(' ')}
            stroke="#74f6fe"
            strokeOpacity=".48"
            strokeWidth={0.75 * f}
            fill="#00e1ec"
            fillOpacity=".14"
          />
        )}
        {target && view.guide && (
          <line
            x1={x}
            y1={y}
            x2={u}
            y2={v}
            stroke="#f0ffa5"
            strokeDasharray={3 * f + ' ' + 4 * f}
            strokeWidth={1.7 * f}
          />
        )}
        {view.trail && (
          <polyline points={trail.join(' ')} fill="none" stroke="#c3f26c" opacity=".85" strokeWidth={2.5 * f} />
        )}
        {view.axis && <line x1={x} y1={y} x2={aim[0]} y2={aim[1]} stroke="#21e6ff" strokeWidth={1.8 * f} />}
        {shot?.origin &&
          shot.angles &&
          view.fire &&
          (c.ticks[index] - shot.tick) * c.interval < 0.2 &&
          (() => {
            const [sx, sy] = point(p, shot.origin!),
              a = shot.angles![0] * rad,
              d = ((shot.wall ?? 2500) * Math.cos(shot.angles![1] * rad)) / p.unit
            return (
              <line
                x1={sx}
                y1={sy}
                x2={sx + Math.cos(a) * d}
                y2={sy - Math.sin(a) * d}
                stroke="#ffbb5b"
                strokeWidth={2 * f}
              />
            )
          })()}
        {c.players.map((t) => {
          const pos = t.frames[index]
          if (!pos[9]) return null
          const same = t.side === c.players.find((g) => g.pid === c.pid)?.side
          const focus = t.pid === c.pid || t.pid === c.target
          const color = same ? '#62d9ff' : '#ff9269'
          const [px, py] = point(p, pos)
          return (
            <g
              key={t.pid}
              transform={'translate(' + px + ' ' + py + ') scale(' + f + ')'}
              opacity={focus ? 1 : 0.77}
            >
              <title>{nickname(match, t.pid) + ' · ' + pos[6] + ' HP'}</title>
              <g transform={'rotate(' + -pos[3] + ')'}>
                <path d="M 7 -5 L18 0 L7 5Z" fill={color} />
                <circle r={focus ? 8 : 6} stroke="#11181e" strokeWidth="2" fill={color} />
                {focus && <circle r="11" fill="none" stroke={color} strokeWidth="1.4" />}
              </g>
              {view.names && (
                <text
                  textAnchor="middle"
                  y={-16}
                  fontSize={focus ? 13 : 11}
                  fontWeight="600"
                  stroke="#14191d"
                  strokeWidth="3"
                  paintOrder="stroke"
                  fill={focus ? color : '#d2dee8'}
                >
                  {nickname(match, t.pid)} {focus ? pos[6] : ''}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      <div className="zoom-panel">
        <button title="放大地图" onClick={() => scaleBy(1.25)}>
          <Plus size={14} />
        </button>
        <button title="缩小地图" onClick={() => scaleBy(0.8)}>
          <Minus size={14} />
        </button>
        <button
          title={full ? '跟随选手' : '显示全图'}
          onClick={() => {
            fit(!full)
            setPan({ x: 0, y: 0 })
            setZoom(1)
          }}
        >
          <Maximize2 size={14} />
        </button>
      </div>
      <span className="plan-caption">{view.frustum ? '眼高水平截面 · ' : ''}多层合并</span>
    </div>
  )
}

export function LocationCard({ duels, match, open }: { duels: Duel[]; match: Match; open: OpenClip }) {
  const { plan: p, error } = usePlan()
  const [which, set] = useState('self'),
    [filter, pick] = useState('duel'),
    [hover, show] = useState('')
  const points = duels.filter(
    (d) =>
      d.position &&
      d.enemyPosition &&
      (filter === 'all' || (filter === 'duel' ? d.outcome !== 'contact' : d.outcome === filter)),
  )
  const current = points.find((d) => d.id === hover) ?? points[0]
  const go = (d: Duel) =>
    open(inspect(d), { title: '点位复盘', items: points.map((i) => inspect(i)), position: points.indexOf(d) })
  return (
    <section className="pane dash-card map-panel">
      <div className="row spread wrap">
        <h2>
          交火位置 <span className="num-hint">{points.length}</span>
        </h2>
        <Toggle
          small
          value={which}
          set={set}
          label="位置参考"
          items={[
            ['self', '射手'],
            ['enemy', '对手'],
          ]}
        />
      </div>
      <Toggle
        small
        value={filter}
        set={pick}
        label="点位筛选"
        items={[
          ['duel', '交火'],
          ['kill', '击杀'],
          ['death', '阵亡'],
          ['miss', '打空'],
          ['all', '全部'],
        ]}
      />
      {p ? (
        <svg className="locations" viewBox={'0 0 ' + p.width + ' ' + p.height} aria-label="交火位置分布">
          <Ground p={p} />
          {current && (
            <line
              x1={point(p, current.position)[0]}
              y1={point(p, current.position)[1]}
              x2={point(p, current.enemyPosition)[0]}
              y2={point(p, current.enemyPosition)[1]}
              stroke="#f8ffe4"
              strokeWidth="1.8"
              strokeDasharray="4 3"
            />
          )}
          {points.map((d) => {
            const [x, y] = point(p, which === 'self' ? d.position : d.enemyPosition)
            return (
              <g
                className="location-dot"
                key={d.id}
                onMouseEnter={() => show(d.id)}
                onClick={() => go(d)}
                transform={'translate(' + x + ' ' + y + ')'}
              >
                <title>
                  {[rnum(d.round), nickname(match, d.target), d.weapon, results[d.outcome]].join(' · ')}
                </title>
                <circle r="7" fill={colors[d.outcome]} stroke="#151d27" strokeWidth="1.3" opacity=".89" />
                {d === current && <circle r="11" fill="none" stroke="#f8ffe4" strokeWidth="1.5" />}
              </g>
            )
          })}
        </svg>
      ) : (
        <Empty title={error ? '平面图不可用' : '正在准备位置数据'} />
      )}
      {current ? (
        <button className="row map-play" onClick={() => go(current)}>
          <span className={'r-tag ' + current.side}>{rnum(current.round)}</span>
          <b>{nickname(match, current.target)}</b>
          <span>
            {place(current.place)} → {place(current.enemyPlace)}
          </span>
          <span className={'result ' + current.outcome}>{results[current.outcome]}</span>
          <ArrowUpRight size={14} />
        </button>
      ) : (
        <p className="fine">暂无对应片段</p>
      )}
      <p className="fine">
        首见或事件时的位置。悬停查看敌我连线，点击逐段复盘。平面图由三维几何投影，多层区域共用同一平面。
      </p>
    </section>
  )
}
