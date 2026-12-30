import { useState } from 'react'
import { ChevronLeft, ChevronRight, ClipboardPlus } from 'lucide-react'
import type { Inspect, Match, OpenClip, Report } from './types'
import { clamp, inspect, nickname, results, rnum } from './format'
import { Field } from './ui'

export function roundWindow(m: Match, number: number, tick: number, target?: string): Inspect {
  const r = m.rounds[number - 1],
    span = Math.round(10 / m.interval)
  const focus = clamp(tick, r.start, r.end)
  const start = clamp(focus - Math.round(0.4 * span), r.start, Math.max(r.start, r.end - span))
  return {
    kind: 'free',
    round: number,
    title: '回合浏览',
    target: target || undefined,
    start,
    end: Math.min(r.end, start + span),
    focus,
  }
}

export function RoundBar({
  match: m,
  report,
  open,
  selection: s,
  tick,
  create,
}: {
  match: Match
  report: Report
  open: OpenClip
  selection: Inspect
  tick: number
  create: () => void
}) {
  const r = m.rounds[s.round - 1],
    actor = m.players.find((p) => p.id === report.pid)!
  const [preview, look] = useState<number>()
  const pool = report.duels.filter((d) => d.round === s.round && !d.ignored)
  const shots = report.groups.filter((g) => g.round === s.round)
  const at = (t: number) => (100 * (t - r.start)) / Math.max(1, r.end - r.start) + '%'
  const go = (t: number, target = s.target) => open(roundWindow(m, r.number, t, target))
  const span = Math.round(9 / m.interval)
  const seek = preview ?? tick
  const click = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return r.start + Math.round(clamp((e.clientX - rect.x) / rect.width, 0, 1) * (r.end - r.start))
  }
  return (
    <section className="pane round-bar">
      <div className="row spread wrap">
        <div className="row">
          <Field
            label="查看回合"
            value={String(r.number)}
            options={report.rounds.map((o) => [String(o.round), rnum(o.round) + ' · ' + o.side])}
            onChange={(v) => open(roundWindow(m, +v, m.rounds[+v - 1].start))}
          />
          <Field
            label="观察对手"
            value={s.target ?? ''}
            options={[
              ['', '不指定对手'],
              ...m.players.filter((p) => p.squad !== actor.squad).map((p) => [p.id, p.name] as [string, string]),
            ]}
            onChange={(v) => go(tick, v)}
          />
        </div>
        <div className="row">
          <button className="icon" title="前移九秒" disabled={tick <= r.start} onClick={() => go(tick - span)}>
            <ChevronLeft />
          </button>
          <span className="mono">{((seek - r.start) * m.interval).toFixed(1)}s</span>
          <button className="icon" title="后移九秒" disabled={tick >= r.end} onClick={() => go(tick + span)}>
            <ChevronRight />
          </button>
          <button className="text-btn lime" onClick={create}>
            <ClipboardPlus size={15} />
            添加交火
          </button>
        </div>
      </div>
      <div
        className="round-ruler"
        role="slider"
        aria-label="整回合时间"
        aria-valuenow={tick}
        aria-valuemin={r.start}
        aria-valuemax={r.end}
        tabIndex={0}
        onPointerMove={(e) => look(click(e))}
        onPointerLeave={() => look(undefined)}
        onPointerDown={(e) => go(click(e))}
        onKeyDown={(e) => {
          if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
            e.stopPropagation()
            e.preventDefault()
            go(tick + (e.code === 'ArrowRight' ? 1 : -1) * Math.round(1 / m.interval))
          }
        }}
      >
        <span className="round-loaded" style={{ left: at(s.start), right: 100 - parseFloat(at(s.end)) + '%' }} />
        {shots.map((g) => (
          <span
            key={g.id}
            className="burst-mark"
            style={{ left: at(g.start), width: at(r.start + g.end - g.start) }}
          />
        ))}
        {pool.map((d) => (
          <button
            key={d.id}
            title={nickname(m, d.target) + ' · ' + results[d.outcome]}
            className={'round-mark fill ' + d.outcome}
            style={{ left: at(d.focus) }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => open(inspect(d))}
          />
        ))}
        <i style={{ left: at(tick) }} />
        {preview != null && <i className="ghost" style={{ left: at(preview) }} />}
      </div>
      <div className="row spread">
        <small>回合时间 · 点击定位</small>
        <small>
          {pool.length} 次接触　{shots.length} 组射击
        </small>
      </div>
    </section>
  )
}
