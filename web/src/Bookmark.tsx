import { useEffect, useRef, useState } from 'react'
import { Check, Link2 } from 'lucide-react'
import { fromBurst, fromJitter, inspect } from './format'
import { roundWindow } from './RoundBar'
import { Modal } from './ui'
import type { Clip, Inspect, Library, Match, Report, Scope } from './types'

// Only select existing data in the local library. Never accept file paths, remote
// URLs or a request to import or mutate data from a link.
export function bookmarkScope(l: Library, q: URLSearchParams): Scope | undefined {
  const m = l.matches.find((m) => m.id === q.get('mid'))
  const p = m?.players.find((p) => p.id === q.get('pid'))
  if (m && p) return { mid: m.id, pid: p.id, aspect: q.get('aspect') === '4:3' ? '4:3' : '16:9' }
}
export function bookmarkSelection(m: Match, report: Report, q: URLSearchParams): Inspect | undefined {
  const r = m.rounds.find((r) => r.number === Number(q.get('round')))
  const tick = Number(q.get('tick'))
  if (!r || !q.has('tick') || !Number.isSafeInteger(tick) || tick < r.start || tick > r.end) return
  const target = m.players.find(
    (p) => p.id === q.get('target') && p.squad !== m.players.find((a) => a.id === report.pid)?.squad,
  )?.id
  const kind = q.get('kind'),
    id = q.get('clip')
  let chosen: Inspect | undefined
  if (kind === 'spray') {
    const burst = report.groups.find((b) => b.round === r.number && b.id === id)
    if (burst) chosen = fromBurst(burst, tick)
  } else if (kind === 'jitter') {
    const window = report.windows.find((w) => w.round === r.number && w.start === Number(q.get('start')))
    if (window) chosen = { ...fromJitter(window), focus: tick }
  } else if (id) {
    const d = report.duels.find((d) => d.round === r.number && d.id === id)
    if (d) chosen = inspect(d, tick)
  }
  // If an annotation moved or removed this contact, preserve the original time.
  if (chosen && tick >= chosen.start - 3 / m.interval && tick <= chosen.end + 2.5 / m.interval) return chosen
  return roundWindow(m, r.number, tick, target)
}

export function bookmarkUrl(scope: Scope, item: Inspect, tick = item.focus) {
  const url = new URL(location.pathname, location.origin)
  const q = url.searchParams
  q.set('mid', scope.mid)
  q.set('pid', scope.pid)
  q.set('aspect', scope.aspect)
  q.set('round', String(item.round))
  q.set('tick', String(tick))
  q.set('kind', item.kind)
  if (item.id) q.set('clip', item.id)
  if (item.kind === 'jitter') q.set('start', String(item.start))
  if (item.target) q.set('target', item.target)
  return url
}

export function CopyBookmark({ clip: c, item, tick }: { clip: Clip; item: Inspect; tick: number }) {
  const [copied, mark] = useState(false),
    [manual, setManual] = useState('')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    const url = bookmarkUrl(c, item, tick)
    try {
      await navigator.clipboard.writeText(url.href)
      clearTimeout(timer.current)
      mark(true)
      timer.current = window.setTimeout(() => mark(false), 1800)
    } catch {
      setManual(url.href)
    }
  }
  return (
    <>
      <button
        className={'copy-link' + (copied ? ' lime' : '')}
        onClick={copy}
        aria-label="复制本机帧链接"
        title="复制本机回放链接，定位到当前帧"
      >
        {copied ? <Check size={13} /> : <Link2 size={14} />}
        <span className="mono">{copied ? '已复制' : 'TICK ' + tick}</span>
      </button>
      {manual && (
        <Modal title="复制本机帧链接" close={() => setManual('')}>
          <p className="fine">当前浏览器阻止了直接复制。请选中链接后复制，链接只在这台电脑的本地服务上有效。</p>
          <input aria-label="本机帧链接" value={manual} readOnly autoFocus onFocus={(e) => e.target.select()} />
        </Modal>
      )}
    </>
  )
}
