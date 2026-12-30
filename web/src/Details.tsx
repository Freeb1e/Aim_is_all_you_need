import { useMemo, useState } from 'react'
import { ChevronRight, ScanSearch } from 'lucide-react'
import type { Clip, Duel, Jitter, XY } from './types'
import { deg, eventNames, flags, ms, pct, show } from './format'
import { seriesPath } from './Plots'
import { Toggle } from './ui'

function findings(d: Duel): [string, string, string][] {
  const choices: [string, string, string][] = []
  if (d.ignored) return [['已排除', '这段交火保留在列表中，统计已移除。', 'show']]
  if (!d.timed) {
    const why = d.flags
      .filter((k) => k !== 'body' && k !== 'moving')
      .map((k) => flags[k])
      .join('、')
    choices.push([
      '先核对画面',
      (why ? why + '。' : '') + '本段不计入精确计时。',
      d.eventTicks.visible != null ? 'visible' : d.shots.length ? 'fire' : 'received',
    ])
  }
  if (d.timed && !d.shots.length && d.outcome !== 'contact' && d.eventTicks.received != null) {
    choices.push(['未及开火', '从目标出现到受击，先检查身位、朝向和手中武器。', 'received'])
  }
  if (d.timed && d.triggerMs != null && d.triggerMs < -20 && d.firstHit === false) {
    choices.push([
      '开火早于进区',
      '首发比准星进入目标区早 ' +
        ms(-d.triggerMs) +
        '，' +
        (d.hitSeq ? '第 ' + d.hitSeq + ' 发才造成伤害。' : '本段未记录对目标的枪械伤害。'),
      'fire',
    ])
  }
  if (d.timed && d.overshoot != null && d.overshoot > 0.1) {
    choices.push([
      '定位后回拉',
      '超过估计头区边缘 ' + deg(d.overshoot) + '，' + ms(d.recoveryMs) + ' 后回到区间。',
      'overshoot',
    ])
  }
  if (
    d.timed &&
    d.startOffset &&
    !d.flags.includes('body') &&
    Math.abs(d.startOffset[1]) > Math.max(0.65, (d.headWidth || 0) * 0.9)
  ) {
    choices.push([
      '预瞄高度',
      '对手稳定露头时，准星偏' +
        (d.startOffset[1] > 0 ? '高' : '低') +
        ' ' +
        deg(Math.abs(d.startOffset[1])) +
        '。结合高低差复查。',
      'head',
    ])
  }
  if (d.timed && d.leftBeforeFire)
    choices.push(['进区后移出', '准星曾在首次开火前移出目标区，回看是否在跟枪。', 'leave'])
  if (
    d.firstSpeed != null &&
    d.firstSpeed > 90 &&
    !d.firstAir &&
    ['M4A1-S', 'M4A4', 'AK-47'].includes(d.weapon)
  ) {
    choices.push([
      '首发仍在移动',
      '首发水平速度 ' + show(d.firstSpeed, 0, ' HU/s') + '，可检查急停时序。',
      'fire',
    ])
  }
  if (d.timed && d.firstHit && d.hitSeq === 1) {
    choices.push(['首发命中', '稳定可见后 ' + ms(d.fireMs) + ' 打出首发并造成伤害，适合作为同点位参照。', 'fire'])
  }
  if (d.timed && d.already)
    choices.push(['预瞄已覆盖', '对手稳定可见时，准星已在目标代理区。无需计算启动延迟。', 'visible'])
  if (d.timed && d.edge)
    choices.push([
      '架点留量',
      '按前景掩体估算，准星' +
        (d.edge.margin < 0 ? '压在掩体内侧' : '距掩体外沿') +
        ' ' +
        deg(Math.abs(d.edge.margin)) +
        '。',
      'visible',
    ])
  if (!choices.length && d.shots.length && d.firstEdge != null)
    choices.push([
      '首发位置',
      '开火时，准星距可见轮廓约 ' + deg(d.firstEdge) + '。静态轮廓无法代表真实命中判定。',
      'fire',
    ])
  if (!choices.length)
    choices.push([
      '可见机会',
      d.outcome === 'contact'
        ? '没有双方交火证据，先看对方露出范围和离开掩体的时机。'
        : '对照首次接触与交火结果，检查目标位置和视角变化。',
      'show',
    ])
  return choices
}

export function Diagnosis({ duel: d, jump }: { duel: Duel; jump: (tick: number) => void }) {
  const [idx, set] = useState(0)
  const list = useMemo(() => findings(d), [d])
  const [title, text, ev] = list[idx % list.length]
  return (
    <div className="pane insight">
      <button className="insight-main" onClick={() => jump(d.eventTicks[ev] ?? d.focus)} title="跳转到对应采样点">
        <ScanSearch size={18} />
        <span>
          <b>{title}</b>
          {text}
        </span>
      </button>
      {list.length > 1 && (
        <button className="tiny" onClick={() => set((idx + 1) % list.length)} title="下一条复盘提示">
          {idx + 1} / {list.length}
          <ChevronRight size={14} />
        </button>
      )}
    </div>
  )
}

const signed = (x: number | null, unit = '°', decimals = 2) =>
  x == null ? '—' : (x > 0 ? '+' : '') + show(x, decimals, unit)
const lead = (n: number | null) =>
  n == null ? '—' : n === 0 ? '同采样点' : (n > 0 ? '我早 ' : '对手早 ') + ms(Math.abs(n))
const yn = (b: boolean | null) => (b == null ? '—' : b ? '是' : '否')
const fraction = (v: number | null | undefined) => (v == null ? '—' : pct(v))
const pair = (v: XY | null) => (v ? signed(v[0]) + ' / ' + signed(v[1]) : '—')
function Pairs({ data }: { data: [string, string][] }) {
  return (
    <>
      {data.map(([k, v]) => (
        <div className="measure-row" key={k}>
          <span>{k}</span>
          <b>{v}</b>
        </div>
      ))}
    </>
  )
}

export function Sequence({
  d,
  tick,
  interval,
  jump,
}: {
  d: Duel
  tick: number
  interval: number
  jump: (tick: number) => void
}) {
  const zero = d.eventTicks.visible ?? d.start
  const entries = Object.entries(d.eventTicks)
    .filter((v): v is [string, number] => v[1] != null)
    .sort((a, b) => a[1] - b[1])
  return (
    <div className="data-pane evidence-sequence">
      <h3>事件顺序</h3>
      <p className="fine">
        以{d.eventTicks.visible != null ? '稳定可见' : '片段开始'}为零点。点击跳转，间隔按录像 tick 换算。
      </p>
      <div className="event-track">
        {entries.map(([k, t]) => (
          <button key={k} className={t === tick ? 'on' : ''} onClick={() => jump(t)}>
            <span>{k === 'death' ? (d.outcome === 'kill' ? '击杀' : '阵亡') : (eventNames[k] ?? k)}</span>
            <small>{t}</small>
            <b>{signed(Math.round((t - zero) * interval * 1000), ' ms', 0)}</b>
          </button>
        ))}
      </div>
      <h3>交火先后</h3>
      <Pairs
        data={[
          ['视野先后', d.enemyCensored ? '对手更早在场' : lead(d.sightLeadMs)],
          ['开火先后', lead(d.shotLeadMs)],
          ['伤害先后', lead(d.damageLeadMs)],
          ['首次造成伤害', d.hitSeq ? '第 ' + d.hitSeq + ' 发' : '—'],
          ['受到伤害', String(d.damageTaken)],
          ['首发前曾移出', yn(d.leftBeforeFire)],
        ]}
      />
      <p className="fine">
        假设双方画幅相同，最多向前检查 600
        ms。对方开火只取朝向本人的可能射击，有伤害记录时优先使用。不可比时留空。
      </p>
      <h3>初始位置与首发</h3>
      <Pairs
        data={[
          ['露头时 横 / 纵', pair(d.startOffset)],
          ['首发时 横 / 纵', pair(d.firstOffset)],
          [
            '露头时相差',
            d.headWidth && d.startError != null ? show(d.startError / d.headWidth, 1, ' 个头宽') : '—',
          ],
          ['首次身体区覆盖', yn(d.already)],
          ['首次头区覆盖', yn(d.alreadyHead)],
          ['首见到可见轮廓', deg(d.firstVisibleError)],
          ['初始胸部偏差', deg(d.bodyStartError)],
          ['首发头部可见', yn(d.firstHeadVisible)],
          ['首发胸部偏差', deg(d.firstChest)],
          ['首发到可见轮廓', deg(d.firstEdge)],
          ['首发状态', !d.shots.length ? '—' : d.firstAir ? '空中' : d.firstCrouch ? '蹲姿' : '站姿'],
        ]}
      />
      <p className="fine">
        准星相对估计头部，向右、向上为正。轮廓基于可见采样点周围的近似区域。目标被遮挡时，方向仅用于解释几何关系。
      </p>
      <h3>架点与定位 · 估算</h3>
      <Pairs
        data={[
          ['稳定起手', yn(d.held)],
          ['快速拉枪', yn(d.fast)],
          ['起手波动 P90', deg(d.baselineTurn)],
          ['掩体留量', deg(d.edge?.margin)],
          ['出人方向', d.edge ? (d.edge.open === 'right' ? '向右' : '向左') : '—'],
          ['掩体距离', show(d.edge?.depth, 0, ' HU')],
          ['目标水平角速度', show(d.targetRate, 1, ' °/s')],
          ['定位转速 P95', show(d.turnP95, 1, ' °/s')],
          ['转动贡献', signed(d.split?.rotation ?? null)],
          ['相对位移贡献', signed(d.split?.translation ?? null)],
          ['只移动的剩余角差', deg(d.split?.withoutTurn)],
          ['只转动的剩余角差', deg(d.split?.withoutMove)],
        ]}
      />
      <p className="fine">
        只在掩体边缘连续且可见时估算留量，正值指开阔侧。以首见至进区或首发中较早时刻为区间，正贡献表示缩小头部角差。
        {d.borderline ? '本段接近快速拉枪阈值。' : ''}
      </p>
      <h3>移动跟枪 · 实验</h3>
      {d.track ? (
        <Pairs
          data={[
            ['有效时长', show(d.track.seconds, 3, ' s')],
            ['偏差中位数', deg(d.trackError)],
            ['偏差 P90', deg(d.track.error90)],
            ['相对滑动', show(d.track.slip, 1, ' °/s')],
            ['跟随增益', show(d.track.gain, 2, '×')],
            ['头区覆盖', fraction(d.track.headCoverage)],
            ['身体覆盖', fraction(d.track.coverage)],
          ]}
        />
      ) : (
        <p className="fine">缺少足够的目标移动与连续可见样本。</p>
      )}
      <p className="fine">
        进入目标区后，再统计移动目标上的角度变化。增益接近 1 表示沿目标运动方向的视角速度接近目标角速度。
      </p>
    </div>
  )
}

// Reproduce the same local least-squares fit as aim.global_metrics.jitter_fit
// for visualization. The stored backend measurements remain authoritative.
function detrend(c: Clip, w: Jitter) {
  const a = c.players.find((p) => p.pid === c.pid)!
  const from = c.ticks.indexOf(w.start),
    to = c.ticks.indexOf(w.end)
  if (from < 0 || to < from + 2) return []
  let x = 0,
    y = 0
  const trace = a.frames.slice(from, to + 1).map((f, k) => {
    const prev = a.frames[from + Math.max(0, k - 1)]
    x -= (((f[3] - prev[3] + 540) % 360) - 180) * Math.cos((f[4] * Math.PI) / 180)
    y -= f[4] - prev[4]
    return { x, y, t: c.times[from + k], i: from + k }
  })
  const avg = (values: number[]) => values.reduce((a, v) => a + v, 0) / values.length
  const t = avg(trace.map((v) => v.t)),
    mx = avg(trace.map((v) => v.x)),
    my = avg(trace.map((v) => v.y))
  const denom = avg(trace.map((v) => (v.t - t) ** 2)) || 1
  const sx = avg(trace.map((v) => (v.t - t) * (v.x - mx))) / denom
  const sy = avg(trace.map((v) => (v.t - t) * (v.y - my))) / denom
  return trace.map((v) => ({ ...v, rx: v.x - mx - sx * (v.t - t), ry: v.y - my - sy * (v.t - t) }))
}

export function JitterReview({
  c,
  w,
  index,
  seek,
}: {
  c: Clip
  w: Jitter
  index: number
  seek: (k: number) => void
}) {
  const [kind, pick] = useState<'original' | 'fit'>('fit')
  const trace = useMemo(() => detrend(c, w), [c, w])
  if (!trace.length) return null
  const series = trace.map((v) => (kind === 'original' ? [v.x, v.y] : [v.rx, v.ry]))
  const max = Math.max(0.001, ...series.flat().map(Math.abs))
  const px = (k: number) => (k / (trace.length - 1)) * 274 + 8
  const py = (n: number) => 71 - (54 * n) / max
  const cursor = trace.findIndex((v) => v.i === index)
  return (
    <div className="data-pane jitter-review">
      <div className="row spread">
        <h3>视角波动</h3>
        <Toggle
          small
          label="波动曲线"
          value={kind}
          set={pick}
          items={[
            ['original', '原始'],
            ['fit', '去趋势'],
          ]}
        />
      </div>
      <svg
        viewBox="0 0 290 145"
        aria-label="稳定性窗口原始与去趋势角位移"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect(),
            x = (e.clientX - r.left) / r.width
          seek(
            trace[Math.min(trace.length - 1, Math.max(0, Math.round(((x * 290 - 8) / 274) * (trace.length - 1))))]
              .i,
          )
        }}
      >
        {[17, 44, 71, 98, 125].map((y) => (
          <path key={y} d={'M8 ' + y + 'h274'} stroke={y === 71 ? '#596575' : 'var(--grid)'} />
        ))}
        {[0, 1].map((k) => (
          <path
            key={k}
            d={seriesPath(series.map((v, j) => [px(j), py(v[k])]))}
            stroke={k ? 'var(--sky)' : 'var(--lime)'}
            strokeWidth="1.65"
            fill="none"
          />
        ))}
        {cursor >= 0 && <line x1={px(cursor)} x2={px(cursor)} y1="14" y2="130" stroke="#fff" />}
        <text x="10" y="12" fill="var(--muted)" fontSize="10.5">
          ± {show(max, 3, '°')}
        </text>
        <text x="8" y="140" fill="var(--lime)" fontSize="11">
          横向
        </text>
        <text x="44" y="140" fill="var(--sky)" fontSize="11">
          纵向
        </text>
      </svg>
      <Pairs
        data={[
          ['波动 RMS', show(w.rms, 4, '°')],
          ['横向', show(w.x, 4, '°')],
          ['纵向', show(w.y, 4, '°')],
          ['残差 P95', show(w.p95, 4, '°')],
          ['有效反向', show(w.reversals, 1, ' 次/s')],
          ['慢漂移', show(w.drift, 2, ' °/s')],
          ['视角更新', String(w.updates)],
          ['目标相对 RMS', show(w.relative, 4, '°')],
        ]}
      />
    </div>
  )
}
