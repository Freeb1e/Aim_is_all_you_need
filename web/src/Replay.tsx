import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowLeftRight,
  Camera,
  Map as MapIcon,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  ClipboardEdit,
  Eye,
  Focus,
  Info,
  Layers3,
  Maximize,
  Minimize,
  MousePointer2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  ScanEye,
  SkipBack,
  SkipForward,
  User,
  View,
  X,
} from 'lucide-react'
import { CopyBookmark } from './Bookmark'
import { RoundBar, roundWindow } from './RoundBar'
import { ClipList } from './ClipList'
import { Choice, Empty, Pop, Toggle, Warn } from './ui'
import type { Clip, DashboardProps, Duel, Inspect, Match, Report, Playlist } from './types'
import {
  clamp,
  confidence,
  deg,
  faces,
  flags,
  inspect,
  modes,
  moves,
  ms,
  nearest,
  nickname,
  place,
  results,
  rnum,
  safeGet,
  save,
  show,
  body,
  pct,
} from './format'
import { request } from './api'
import { defaults, Engine, type ViewSettings } from './scene/engine'
import { readWorld } from './scene/map'
import { AngularPath, TimePlot } from './Plots'
import Review from './Review'
import { Tactical } from './Plan'
import { Diagnosis, Sequence, JitterReview } from './Details'

type Props = DashboardProps & {
  reverse: (tick: number) => void
  selection: Inspect
  edited: (id?: string, deleted?: boolean) => void
  playlist?: Playlist
  exitQueue: () => void
  lastTick: React.MutableRefObject<number | undefined>
}
type PlayProps = { clip: Clip; index: number; seek: (k: number) => void }

function Evidence({
  clip: c,
  index,
  seek,
  match,
  report,
  duel: d,
  selection,
  annotate,
  reverse,
}: PlayProps & {
  reverse: (tick: number) => void
  match: Match
  report: Report
  duel?: Duel
  selection: Inspect
  annotate: () => void
}) {
  const [tab, setTab] = useState<'stats' | 'shots' | 'data' | 'sequence'>('stats')
  const a = c.players.find((p) => p.pid === c.pid)!
  const frame = a.frames[index],
    point = c.targetData?.[index]
  const jitter =
    selection.kind === 'jitter'
      ? report.windows.find((w) => w.round === selection.round && w.start === selection.start)
      : undefined
  const scroll = useRef<HTMLDivElement>(null)
  const activeShot = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [tab])
  const shots = c.shots.filter((s) => s.pid === c.pid)
  const active = shots.findLastIndex((s) => s.tick <= c.ticks[index])
  const current = shots[active]
  useEffect(() => {
    const el = activeShot.current,
      root = scroll.current
    if (tab !== 'shots' || !el || !root) return
    const box = el.getBoundingClientRect(),
      r = root.getBoundingClientRect()
    if (box.y < r.y || box.bottom > r.bottom) root.scrollTop += box.y - r.y - 12
  }, [tab, active])
  const list = [
    ['预瞄偏差', deg(d?.startError), '首个稳定露头时，视角中心到估计头部的夹角', 'head'],
    ['启动延迟', ms(d?.startMs), '稳定可见至向目标有效转动。已架准、转动中接敌或干扰时不计', 'move'],
    ['定位耗时', ms(d?.acquireMs), '修正启动至准星首次进入身体代理区', 'enter'],
    ['首发用时', ms(d?.fireMs), '稳定可见到首发，负值为提前枪', 'fire'],
    ['首伤用时', ms(d?.hitMs), '稳定可见到首次枪械伤害', 'hit'],
    ['首发速度', show(d?.firstSpeed, 0, ' HU/s'), '首发时按水平位移估计的移动速度', 'fire'],
  ]
  const more = [
    ['首次进区', ms(d?.entryMs)],
    ['进区到首发', ms(d?.triggerMs)],
    ['首发至首伤', ms(d?.fireToHitMs)],
    ['首发视角误差', deg(d?.firstError)],
    ['首发开火误差', deg(d?.shotError)],
    ['进区前角速度', show(d?.turnSpeed, 1, ' °/s')],
    ['过冲幅度', deg(d?.overshoot)],
    ['回拉用时', ms(d?.recoveryMs)],
    ['跟枪偏差', deg(d?.trackError)],
    ['路径效率', d?.efficiency != null ? pct(d.efficiency) : '—'],
    ['覆盖时间占比', d?.coverRatio != null ? pct(d.coverRatio) : '—'],
    ['减速过线至开火', ms(d?.stopMs)],
    ['头部估计宽度', deg(d?.headWidth)],
    ['首见距离', show(d?.distance, 0, ' HU')],
  ]
  const seekTick = (t: number) => seek(nearest(c.ticks, t))
  const exchange = c.target && (
    <button
      className="flip-pov"
      aria-label="交换对枪视角"
      title={'交换复盘双方 (R) · 同一帧查看 ' + nickname(match, c.target)}
      onClick={() => reverse(c.ticks[index])}
    >
      <ArrowLeftRight size={14} />
    </button>
  )
  return (
    <aside className="pane evidence">
      <div className="evidence-tabs">
        <button className={tab === 'stats' ? 'on' : ''} onClick={() => setTab('stats')}>
          瞄准分析
        </button>
        <button className={tab === 'shots' ? 'on' : ''} onClick={() => setTab('shots')}>
          逐发记录
        </button>
        {d && (
          <button className={tab === 'sequence' ? 'on' : ''} onClick={() => setTab('sequence')}>
            时序拆解
          </button>
        )}
        <button className={tab === 'data' ? 'on' : ''} onClick={() => setTab('data')}>
          帧数据
        </button>
      </div>
      <div className="evidence-content" ref={scroll}>
        {tab === 'stats' ? (
          <>
            {d ? (
              <div className="duel-summary">
                <div className="row spread">
                  <div className="row player-pair">
                    <b>{nickname(match, c.pid)}</b>
                    {exchange}
                    <b>{nickname(match, d.target)}</b>
                  </div>
                  <span className={'outcome-chip ' + d.outcome}>{results[d.outcome]}</span>
                </div>
                <div className="caption">
                  {moves[d.movement]}
                  <i /> {modes[d.mode]}
                  <i /> {faces[d.front]}
                </div>
                <div className="duel-nums">
                  {[
                    ['开火', d.shots.length],
                    ['命中', match.rawCounts.player_hurt ? d.hitShots : '—'],
                    ['记录伤害', match.rawCounts.player_hurt ? d.damage : '—'],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <small>{k}</small>
                      <strong>{v}</strong>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="duel-summary">
                <h3 className="row">
                  {selection.title} {exchange}
                </h3>
                <p className="caption">
                  {place(a.places[index])} · {a.guns[index]}
                </p>
              </div>
            )}
            {jitter && <JitterReview c={c} w={jitter} index={index} seek={seek} />}
            <AngularPath clip={c} index={index} seek={seek} selection={selection} />
            {d ? (
              <div className="measurements">
                <div className="row spread">
                  <h3>交火指标</h3>
                  <span className={'confidence ' + d.confidence}>计时证据{confidence[d.confidence]}</span>
                </div>
                {list.map(([k, v, desc, ev]) => (
                  <button
                    key={k}
                    className="measure-row"
                    title={desc}
                    disabled={d.eventTicks[ev] == null}
                    onClick={() => seekTick(d.eventTicks[ev]!)}
                  >
                    <span>{k}</span>
                    <b>{v}</b>
                  </button>
                ))}
                <details>
                  <summary>
                    分类依据 · {modes[d.mode]} <ChevronDown size={14} />
                  </summary>
                  {[
                    ['接敌前视角波动 P90', deg(d.baselineTurn)],
                    ['接敌前转速中位数', show(d.preTurn, 1, ' °/s')],
                    ['接敌前移动中位数', show(d.preSpeed, 1, ' HU/s')],
                    ['起手净转角 / 拉枪门槛', deg(d.initialTurn) + ' / ' + deg(d.turnThreshold)],
                    ['峰值转速', show(d.peakTurn, 1, ' °/s')],
                    ['目标角差变化范围', deg(d.closure)],
                    ['转动缩小的角差', deg(d.split?.rotation)],
                  ].map(([k, v]) => (
                    <div className="measure-row" key={k}>
                      <span>{k}</span>
                      <b>{v}</b>
                    </div>
                  ))}
                  <p className="fine">
                    {d.review?.mode
                      ? '当前动作由人工指定。'
                      : d.borderline
                        ? '数值接近分类阈值，建议人工核对。'
                        : ''}
                    接敌前约 300 ms
                    的持枪稳定性用于判断架枪。修正方向、净转角、峰值转速和收敛幅度共同决定拉枪。计时证据强弱不能代表动作分类准确率。
                  </p>
                </details>
                <details>
                  <summary>
                    更多指标 <ChevronDown size={14} />
                  </summary>
                  {more.map(([k, v]) => (
                    <div className="measure-row" key={k}>
                      <span>{k}</span>
                      <b>{v}</b>
                    </div>
                  ))}
                  <p className="fine">减速过线参考值为 50 HU/s。瞄准位置使用近似人体，缺少证据的指标显示为 —。</p>
                </details>
                {!!d.flags.length && (
                  <div className="risk-note">
                    <Info size={14} />
                    <span>
                      {d.flags.map((f) => flags[f]).join(' · ')}
                      {d.estimate
                        ? d.timed
                          ? '，时间为估算值'
                          : '，此处显示近似时间，不纳入严格汇总'
                        : !d.timed
                          ? '，不计入精确时间汇总'
                          : ''}
                    </span>
                  </div>
                )}
                {d.review?.note && <p className="review-note">{d.review.note}</p>}
                {d.ignored && <p className="amber fine">已从交火统计排除</p>}
              </div>
            ) : (
              <div className="measurements">
                <div className="measure-row">
                  <span>当前速度</span>
                  <b>{show(frame[8], 1, ' HU/s')}</b>
                </div>
                <div className="measure-row">
                  <span>视角 yaw</span>
                  <b>{deg(frame[3])}</b>
                </div>
                <div className="measure-row">
                  <span>视角 pitch</span>
                  <b>{deg(frame[4])}</b>
                </div>
                <div className="measure-row">
                  <span>本段射击</span>
                  <b>{shots.filter((s) => s.tick >= selection.start && s.tick <= selection.end).length}</b>
                </div>
                {selection.kind === 'jitter' && (
                  <p className="fine">
                    稳定性窗口从 {selection.start} 到 {selection.end}。曲线保留前后动作，便于核对是否有主动调整。
                  </p>
                )}
              </div>
            )}
          </>
        ) : tab === 'sequence' && d ? (
          <Sequence d={d} tick={c.ticks[index]} interval={c.interval} jump={seekTick} />
        ) : tab === 'shots' ? (
          <div className="shot-list">
            <div className="row spread">
              <h3>
                {nickname(match, c.pid)} · {shots.length} 发
              </h3>
              <span className="fine">含前后片段</span>
            </div>
            {!shots.length && <Empty title="此处没有开火记录" />}
            {shots.map((s, k) => (
              <button
                key={s.id}
                ref={active === k ? activeShot : null}
                className={'shot-row ' + (active === k ? 'on' : '')}
                onClick={() => seekTick(s.tick)}
              >
                <span className="row spread">
                  <b>
                    #{k + 1}　{s.weapon}
                  </b>
                  <small className="mono">{s.tick}</small>
                </span>
                <span className="row spread">
                  <span className={s.hits.length ? 'lime' : 'muted'}>
                    {s.hits
                      .map((h) => nickname(match, h.target) + ' · ' + (body[h.part] || h.part))
                      .join(' / ') || '无伤害记录'}
                  </span>
                  {!!s.hits.length && <b>{s.hits.reduce((a, h) => a + h.damage, 0)} DMG</b>}
                </span>
                {k === active && (
                  <span className="shot-extra">
                    <span>
                      开火 yaw / pitch　{deg(s.angles?.[0])} / {deg(s.angles?.[1])}
                    </span>
                    <span>
                      视角 yaw / pitch　{deg(a.frames[nearest(c.ticks, s.tick)][3])} /{' '}
                      {deg(a.frames[nearest(c.ticks, s.tick)][4])}
                    </span>
                    <span>
                      后坐序号 {show(s.recoil, 2)}　不精准度 {show(s.inaccuracy, 4)}
                    </span>
                    <span>开火射线到静态表面 {show(s.wall, 0, ' HU')}</span>
                    <span>弹着记录 {s.impacts.length || '未提供'}</span>
                    {s.impacts.map((v, n) => (
                      <span key={n}>
                        #{n + 1}　{v.map((x) => show(x, 1)).join(' / ')} HU
                      </span>
                    ))}
                  </span>
                )}
              </button>
            ))}
            <p className="fine">伤害为 Demo 事件记录，可能包含致死溢出。无伤害记录不能单独证明弹着位置。</p>
          </div>
        ) : (
          <div className="data-pane">
            <h3>
              {nickname(match, c.pid)} · tick {c.ticks[index]}
            </h3>
            {[
              ['位置 X / Y', show(frame[0]) + ' / ' + show(frame[1])],
              ['位置 Z', show(frame[2])],
              ['视角 yaw', deg(frame[3])],
              ['视角 pitch', deg(frame[4])],
              ['蹲伏比例', pct(frame[5])],
              ['移动速度', show(frame[8], 1, ' HU/s')],
              ['生命值', String(frame[6])],
              ['武器', a.guns[index] || '—'],
              ['中心到表面', c.wall[index] > 0 ? show(c.wall[index], 1, ' HU') : '—'],
              ['上次射击 tick', current ? String(current.tick) : '—'],
              ['当前头部角差', point?.[5] ? deg(point[2]) : '—'],
              ['目标距离', show(point?.[3], 0, ' HU')],
              ['可见采样点', point ? point[4] + ' / 10' : '—'],
              ['烟雾风险', !point ? '—' : point[8] ? '有' : '未检出'],
              ['闪光剩余估计', show(frame[10], 2, ' s')],
              ['统计画幅', report.aspect],
              ['录像 FOV 字段', frame[13] ? deg(frame[13]) : '0 · 默认'],
              ['建模基础 FOV', deg(frame[7])],
              ['采样间隔', show(c.interval * match.step * 1000, 3, ' ms')],
              ['地图补丁', match.patch],
            ].map(([k, v]) => (
              <div className="measure-row" key={k}>
                <span>{k}</span>
                <b>{v}</b>
              </div>
            ))}
            {!!frame[14] && <p className="risk-note">本帧同时开火和退镜，回放沿用上一采样的镜头倍率。</p>}
            <p className="fine">
              帧数据保留源采样与统计画幅。回放中的平滑补间和临时画幅不参与计算。死亡时使用上一个存活姿态。
            </p>
          </div>
        )}
      </div>
      <button className="annotate" onClick={annotate}>
        <ClipboardEdit size={15} />
        {!d ? '添加交火' : d.review ? '编辑标注' : '标注与纠错'}
      </button>
    </aside>
  )
}

export function Transport({
  blind,
  clip: c,
  index,
  seek,
  duel,
  duration,
  playing,
  toggle,
  rate,
  setRate,
  loop,
  setLoop,
  stepShot,
  selection,
  step,
  custom,
  setCustom,
}: PlayProps & {
  blind?: boolean
  duel?: Duel
  duration: number
  playing: boolean
  toggle: () => void
  rate: number
  setRate: (n: number) => void
  loop: boolean
  setLoop: (n: boolean) => void
  stepShot: (n: number) => void
  selection: Inspect
  step: (n: number) => void
  custom: boolean
  setCustom: (v: boolean) => void
}) {
  const elapsed = c.times[index] - c.times[0]
  const pct = (i: number) => (100 * (c.times[i] - c.times[0])) / Math.max(1, duration)
  const at = (tick: number) => pct(nearest(c.ticks, tick)) + '%'
  const shots = c.shots.filter((s) => s.pid === c.pid)
  const firstShot =
    duel?.eventTicks.fire ??
    shots.find((s) => s.tick >= selection.start && s.tick <= selection.end)?.tick ??
    shots[0]?.tick
  const markers = [
    ['visible', '首见'],
    ['move', '启动'],
    ['enter', '进区'],
    ['hit', '首伤'],
    ['death', duel?.outcome === 'kill' ? '击杀' : '阵亡'],
  ]
  const [drag, setDrag] = useState(false)
  const [preview, setPreview] = useState<number | null>(null)
  const scrub = (e: React.PointerEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return nearest(c.times, c.times[0] + duration * clamp((e.clientX - rect.left) / rect.width, 0, 1))
  }
  return (
    <div className="transport">
      <div
        className="scrub"
        role="slider"
        tabIndex={0}
        aria-label="比赛时间轴"
        aria-valuemin={0}
        aria-valuemax={c.ticks.length - 1}
        aria-valuenow={index}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          setDrag(true)
          seek(scrub(e))
        }}
        onPointerMove={(e) => {
          setPreview(scrub(e))
          if (drag) seek(scrub(e))
        }}
        onPointerLeave={() => setPreview(null)}
        onPointerCancel={() => setDrag(false)}
        onPointerUp={() => setDrag(false)}
        onKeyDown={(e) => {
          if (e.key === 'Home') seek(0)
          if (e.key === 'End') seek(c.ticks.length - 1)
        }}
      >
        <div
          className="clip-interval"
          style={{ left: at(selection.start), right: 100 - parseFloat(at(selection.end)) + '%' }}
        />
        <i className="scrub-track" />
        <i className="scrub-current" style={{ width: pct(index) + '%' }} />
        {!!duel &&
          markers.map(([ev, name]) => {
            const tick = duel.eventTicks[ev]
            return tick == null ? null : (
              <i
                key={ev}
                className={'timeline-mark ' + ev}
                title={name + ' · ' + tick}
                style={{ left: at(tick) }}
              />
            )
          })}
        {shots.map((s) => (
          <i
            className={'shot-mark ' + (s.hits.length ? 'yes' : '')}
            key={s.id}
            style={{ left: at(s.tick) }}
            title={'开火 · ' + s.tick}
          />
        ))}
        {c.hits
          .filter((h) => h.target === c.pid)
          .map((h, k) => (
            <i
              className="injury"
              key={k}
              style={{ left: at(h.tick) }}
              title={'受到 ' + h.damage + ' 伤害 · ' + h.tick}
            />
          ))}
        {duel?.eventTicks.leave != null && (
          <i
            className="leave-mark"
            style={{ left: at(duel.eventTicks.leave) }}
            title={'准星离开目标区 · ' + duel.eventTicks.leave}
          />
        )}
        <i className="playhead" style={{ left: pct(index) + '%' }} />
        {preview != null && (
          <span className="plot-tooltip" style={{ left: clamp(pct(preview), 9, 91) + '%' }}>
            tick {c.ticks[preview]}
          </span>
        )}
      </div>
      <div className="row playback">
        <button
          className="play"
          aria-label={playing ? '暂停' : '播放'}
          title="播放 / 暂停 (空格)"
          onClick={toggle}
        >
          {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </button>
        <button
          className="icon seek-shot"
          onClick={() => stepShot(-1)}
          title="上一发"
          aria-label="上一发"
          disabled={!shots.some((s) => s.tick < c.ticks[index])}
        >
          <ChevronsLeft />
        </button>
        <button
          className="icon"
          onClick={() => step(-1)}
          disabled={index === 0}
          aria-label="上一帧"
          title="上一帧"
        >
          <SkipBack />
        </button>
        <button
          className="icon"
          onClick={() => step(1)}
          disabled={index === c.ticks.length - 1}
          aria-label="下一帧"
          title="下一帧"
        >
          <SkipForward />
        </button>
        <button
          className="icon seek-shot"
          onClick={() => stepShot(1)}
          title="下一发"
          aria-label="下一发"
          disabled={!shots.some((s) => s.tick > c.ticks[index])}
        >
          <ChevronsRight />
        </button>
        <div className="clock mono">
          <b>{(elapsed / 1000).toFixed(2)}</b> / {(duration / 1000).toFixed(2)}s
        </div>
        <div className="spacer" />
        <button className="tiny range-toggle" title="扩展片段前后各 2 秒" onClick={() => setCustom(!custom)}>
          {custom ? '标准片段' : '扩展 ±2s'}
        </button>
        <Pop
          label="播放速度"
          className="speed-button"
          button={
            <>
              {rate}× <ChevronDown size={13} />
            </>
          }
        >
          {(hide) => (
            <div className="menu-list">
              {[0.1, 0.25, 0.5, 1, 2].map((r) => (
                <Choice
                  key={r}
                  on={rate === r}
                  action={() => {
                    hide()
                    setRate(r)
                  }}
                >
                  {r}×
                </Choice>
              ))}
            </div>
          )}
        </Pop>
        <button
          className={'icon ' + (loop ? 'lime' : '')}
          aria-label="循环播放"
          aria-pressed={loop}
          title="循环播放"
          onClick={() => setLoop(!loop)}
        >
          <Repeat />
        </button>
      </div>
      <div className="markers-row">
        {duel &&
          markers
            .filter(([ev]) => duel.eventTicks[ev] != null)
            .map(([ev, name]) => (
              <button key={ev} onClick={() => seek(nearest(c.ticks, duel.eventTicks[ev]!))}>
                <i className={ev} />
                {name}
              </button>
            ))}
        {duel?.eventTicks.received != null && (
          <button onClick={() => seek(nearest(c.ticks, duel.eventTicks.received!))}>
            <i className="received" />
            受伤
          </button>
        )}
        {firstShot != null && (
          <button onClick={() => seek(nearest(c.ticks, firstShot))}>
            <i className="fire" />
            开火
          </button>
        )}
        <span className="spacer" />
        {blind ? (
          <span className="mono">TICK {c.ticks[index]}</span>
        ) : (
          <CopyBookmark clip={c} item={selection} tick={c.ticks[index]} />
        )}
      </div>
    </div>
  )
}

function LayerPicker({ view, set }: { view: ViewSettings; set: (v: ViewSettings) => void }) {
  const keys: [keyof Omit<ViewSettings, 'first' | 'wide' | 'orbit' | 'plan'>, string, string?][] = [
    ['axis', '视角中心线', 'cyan'],
    ['guide', '目标参考线', 'guide'],
    ['fire', '开火方向', 'gold'],
    ['trail', '视角轨迹', 'lime'],
    ['points', '人体采样点'],
    ['impacts', '实际弹着', 'impact'],
    ['frustum', '玩家视锥'],
    ['proxies', '人体代理'],
    ['smoke', '烟闪估计'],
    ['names', '玩家名牌'],
    ['xray', '第三人称穿墙辅助'],
    ['clean', '隐藏辅助标记 (H)'],
  ]
  return (
    <Pop label="回放图层" className="icon" button={<Layers3 />}>
      {() => (
        <div className="layers">
          <div className="row spread">
            <b>图层</b>
            <button
              className="text-btn"
              onClick={() =>
                set({ ...defaults, first: view.first, wide: view.wide, plan: view.plan, frustum: view.plan })
              }
            >
              重置
            </button>
          </div>
          {keys.map(([k, label, col]) => (
            <label className="row spread" key={k}>
              <span className="row">
                {col && <i className={'swatch ' + col + '-line'} />}
                {label}
              </span>
              <input
                type="checkbox"
                checked={view[k]}
                onChange={() => set({ ...view, [k]: !view[k] })}
                disabled={
                  (view.first && ['axis', 'frustum', 'xray'].includes(k)) ||
                  (view.plan && ['clean', 'points', 'xray', 'proxies', 'impacts'].includes(k)) ||
                  (!view.plan && view.clean && !['clean', 'proxies', 'smoke'].includes(k))
                }
              />
            </label>
          ))}
          {!view.first && !view.plan && (
            <div className="row spread orbit-choices">
              {(['actor', 'middle', 'target'] as const).map((o, i) => (
                <button
                  key={o}
                  className={o === view.orbit ? 'on' : ''}
                  onClick={() => set({ ...view, orbit: o })}
                >
                  {['射手', '全景', '目标'][i]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Pop>
  )
}

export function Viewer({
  c,
  index,
  match,
  view,
  setView,
  expand,
  toggleExpand,
  engine,
  error,
  setError,
  selection,
  duel,
  playing,
}: {
  c?: Clip
  index: number
  match: Match
  view: ViewSettings
  playing: boolean
  setView: (v: ViewSettings) => void
  expand: boolean
  toggleExpand: () => void
  engine: React.RefObject<Engine | null>
  error: string
  setError: (s: string) => void
  selection: Inspect
  duel?: Duel
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    over = useRef<HTMLCanvasElement>(null)
  const [ready, mark] = useState(false)
  const last = useRef(view)
  last.current = view
  useEffect(() => {
    let stop = false
    readWorld()
      .then((g) => {
        if (stop) return
        engine.current = new Engine(canvas.current!, over.current!, g, last.current)
        mark(true)
      })
      .catch(() => {
        if (!stop) {
          setError('WebGL 2 不可用，已切换俯视图')
          setView({ ...last.current, plan: true, first: false, frustum: true })
        }
      })
    return () => {
      stop = true
      engine.current?.destroy()
      engine.current = null
    }
  }, [])
  useEffect(() => {
    if (ready && c) engine.current?.setClip(c, match, index)
  }, [c, ready, match.id])
  useEffect(() => {
    if (ready && c && !playing) engine.current?.draw(index, view)
  }, [index, c, view, ready, playing])
  const a = c?.players.find((p) => p.pid === c.pid),
    f = a?.frames[index],
    s = c?.targetData?.[index]
  const shot = c ? c.shots.findLast((s) => s.pid === c.pid && s.tick <= c.ticks[index]) : undefined
  const current = shot && c && (c.ticks[index] - shot.tick) * c.interval < 0.11 ? shot : undefined
  const displayWide = view.wide
  const tactical = view.plan || error.startsWith('WebGL')
  const switchCamera = (v: string) =>
    setView({ ...view, first: v === 'first', plan: v === 'plan', frustum: v === 'plan' || view.frustum })
  const alt = displayWide !== (c?.aspect === '16:9') ? c?.altView?.[index] : undefined
  const inView = alt?.[2] ?? s?.[9],
    visible = alt?.[0] ?? s?.[4]
  return (
    <div className="viewer">
      <div className="viewer-top">
        <Toggle
          small
          label="回放视角"
          value={tactical ? 'plan' : view.first ? 'first' : 'third'}
          set={switchCamera}
          items={[
            [
              'first',
              <>
                <User size={14} />
                第一人称
              </>,
            ],
            [
              'third',
              <>
                <Camera size={15} />
                第三人称
              </>,
            ],
            [
              'plan',
              <>
                <MapIcon size={14} />
                俯视
              </>,
            ],
          ]}
        />
        <Toggle
          small
          label="临时画幅"
          value={view.wide ? 'wide' : 'narrow'}
          set={(v) => setView({ ...view, wide: v === 'wide' })}
          items={[
            ['wide', '16:9'],
            ['narrow', '4:3 拉伸'],
          ]}
        />
        <div className="spacer" />
        {view.clean && !tactical && (
          <button
            className="tiny recover-hud lime"
            title="恢复辅助标记 (H)"
            onClick={() => setView({ ...view, clean: false })}
          >
            H
          </button>
        )}
        <button
          className="icon"
          aria-label="复位相机"
          title="复位相机"
          disabled={view.first || tactical}
          onClick={() => engine.current?.reset()}
        >
          <RotateCcw />
        </button>
        <LayerPicker view={view} set={setView} />
        <button
          className="icon"
          aria-label={expand ? '还原回放' : '展开回放'}
          title="展开 / 还原 (F)"
          onClick={toggleExpand}
        >
          {expand ? <Minimize /> : <Maximize />}
        </button>
      </div>
      <div className={'scene-wrap ' + (view.first ? 'pov' : 'orbit')}>
        <canvas className="world" ref={canvas} />
        <canvas className="overlay" ref={over} />
        {c && tactical && <Tactical key={selection.start} c={c} index={index} match={match} view={view} />}
        {tactical && error && <div className="fallback-msg">{error}</div>}
        {((!tactical && (error || !ready)) || !c) && (
          <div className="scene-load">
            {error ? (
              <Warn>{error}</Warn>
            ) : (
              <>
                <View size={24} />
                载入三维场景
              </>
            )}
          </div>
        )}
        {!!c && (ready || tactical) && (!view.clean || tactical) && (
          <>
            {view.points && !tactical && s && (
              <div className="probe-legend">
                <i />
                几何可见　
                {!view.first && (
                  <>
                    <i />
                    遮挡或画外
                  </>
                )}
              </div>
            )}
            <div className="hud hud-left">
              <span className="round-number">{rnum(selection.round)}</span>
              <span>{place(duel?.place || a?.places[index])}</span>
              {duel && (
                <>
                  <ArrowRight size={12} />
                  <span>{place(duel.enemyPlace)}</span>
                </>
              )}
            </div>
            <div className="hud hud-right">
              {tactical ? <MapIcon size={13} /> : view.first ? <Eye size={13} /> : <Focus size={13} />}
              <span>
                {tactical
                  ? '俯视'
                  : view.first
                    ? 'POV'
                    : view.orbit === 'actor'
                      ? '跟随'
                      : view.orbit === 'middle'
                        ? '全景'
                        : '目标'}
              </span>
              <b>
                {f?.[14] ? '≈ ' : ''}
                {(
                  (Math.atan(Math.tan(((f?.[7] ?? 90) * Math.PI) / 360) * (displayWide ? 4 / 3 : 1)) * 360) /
                  Math.PI
                ).toFixed(1)}
                °
              </b>
            </div>
            <div className="hud-bottom">
              <div className="weapon-hud">
                <span>{f?.[9] ? a?.guns[index] || '—' : '已阵亡'}</span>
                <b>{f?.[9] ? show(f[8], 0, ' HU/s') : ''}</b>
              </div>
              {current?.hits.length ? (
                <span className="event-hud">
                  {current.hits.map((h) => body[h.part] || h.part).join(' + ')} ·{' '}
                  {current.hits.reduce((total, h) => total + h.damage, 0)} DMG
                </span>
              ) : s?.[8] ? (
                <span className="event-hud dim">烟雾风险</span>
              ) : (
                s && (
                  <span className="event-hud dim">
                    {c.target && <span className="event-target">{nickname(match, c.target)} · </span>}
                    {!f?.[9]
                      ? '视角结束'
                      : !c.players.find((t) => t.pid === c.target)?.frames[index][9]
                        ? '目标离场'
                        : visible
                          ? '可见 ' + visible + '/10'
                          : inView
                            ? '几何遮挡'
                            : '视野外'}
                  </span>
                )
              )}
            </div>
            {displayWide !== (c.aspect === '16:9') && (
              <span className="sim-badge">临时画幅 · 统计仍为 {c.aspect}</span>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export default function Replay({
  match,
  player,
  report,
  selection,
  open,
  edited,
  playlist,
  exitQueue,
  lastTick,
  reverse,
}: Props) {
  const [view, setView] = useState<ViewSettings>(() => ({
    ...defaults,
    ...safeGet('view', {}),
    clean: false,
    wide: report.aspect === '16:9',
  }))
  const [c, load] = useState<Clip>(),
    [error, setError] = useState(''),
    [cameraErr, setCameraErr] = useState('')
  const [index, stepTo] = useState(0),
    [playing, play] = useState(false)
  const [expand, showBig] = useState(false),
    [loop, setLoop] = useState(false),
    [rate, setRate] = useState(0.5)
  const [custom, setCustom] = useState(false),
    [edit, annotate] = useState(false)
  const [sideList, setSideList] = useState(false)
  const engine = useRef<Engine | null>(null)
  const cursor = useRef(0)
  const keepFocus = useRef<number | null>(null)
  useEffect(() => {
    if (c) lastTick.current = c.ticks[index]
  }, [index, c])
  const changeRange = (expand: boolean) => {
    keepFocus.current = c?.ticks[cursor.current] ?? null
    setCustom(expand)
  }
  const switchInList = (n: number) => {
    if (!playlist) return
    const position = playlist.position + n
    if (position < 0 || position >= playlist.items.length) return
    setCustom(false)
    open(playlist.items[position], { ...playlist, position })
  }
  const rawDuel = selection.kind === 'duel' ? report.duels.find((x) => x.id === selection.id) : undefined
  const d =
    report.ignoreMap && rawDuel?.flags.includes('map')
      ? { ...rawDuel, flags: rawDuel.flags.filter((flag) => flag !== 'map') }
      : rawDuel
  const duration = c ? c.times.at(-1)! - c.times[0] : 0
  const seek = useCallback(
    (k: number) => {
      if (!c) return
      const i = clamp(k, 0, c.ticks.length - 1)
      play(false)
      cursor.current = i
      stepTo(i)
    },
    [c],
  )
  const step = (n: number) => seek(cursor.current + n)
  const toggle = () => {
    if (!c) return
    if (!playing && cursor.current >= c.ticks.length - 1) {
      cursor.current = 0
      stepTo(0)
    }
    play(!playing)
  }
  const stepShot = (n: number) => {
    if (!c) return
    const own = c.shots.filter((s) => s.pid === c.pid)
    const current = c.ticks[cursor.current]
    const s = n > 0 ? own.find((s) => s.tick > current) : own.findLast((s) => s.tick < current)
    if (s) seek(nearest(c.ticks, s.tick))
  }
  const toggleExpand = () => showBig(!expand)
  const openHere = (item: Inspect) => {
    setCustom(false)
    open(item)
    setSideList(false)
  }
  useEffect(() => {
    save('view', view)
  }, [view])
  useEffect(() => {
    let stale = false
    const ac = new AbortController()
    load(undefined)
    play(false)
    setError('')
    const r = match.rounds[selection.round - 1]
    const begin = selection.start - Math.round((custom ? 3 : 1) / match.interval)
    const finish = selection.end + Math.round((custom ? 2.5 : 0.52) / match.interval)
    const q = new URLSearchParams({
      number: String(selection.round),
      start: String(Math.max(r.start, Math.min(begin, selection.focus))),
      end: String(Math.min(r.end, Math.max(finish, selection.focus))),
      aspect: report.aspect,
    })
    if (selection.target) q.set('target', selection.target)
    request<Clip>('/api/clip/' + match.id + '/' + player.id + '?' + q, { signal: ac.signal })
      .then((clip) => {
        if (stale) return
        const i = nearest(clip.ticks, keepFocus.current ?? selection.focus)
        keepFocus.current = null
        stepTo(i)
        cursor.current = i
        load(clip)
      })
      .catch((e) => {
        if (!stale) setError(e.message)
      })
    return () => {
      stale = true
      ac.abort()
    }
  }, [match.id, player.id, selection, report.aspect, custom])
  useEffect(() => {
    if (!playing || !c || !duration) return
    let handle = 0,
      t0 = performance.now(),
      initial = c.times[cursor.current] - c.times[0]
    const advance = (time: number) => {
      let t = initial + Math.max(0, time - t0) * rate
      if (t >= duration) {
        if (loop) {
          t0 = time
          initial = 0
          t = 0
        } else {
          stepTo(c.ticks.length - 1)
          cursor.current = c.ticks.length - 1
          play(false)
          return
        }
      }
      const absolute = t + c.times[0]
      const i = nearest(c.times, absolute)
      const k = absolute < c.times[i] ? Math.max(i - 1, 0) : i
      const mix = (absolute - c.times[k]) / Math.max(0.001, c.times[k + 1] - c.times[k] || 1)
      if (cursor.current !== k) {
        stepTo(k)
        cursor.current = k
      }
      engine.current?.draw(k, view, mix)
      handle = requestAnimationFrame(advance)
    }
    handle = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(handle)
  }, [c, playing, loop, rate, view, duration])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        document.querySelector('dialog[open]') ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)
      )
        return
      if (e.code === 'Space') {
        e.preventDefault()
        toggle()
      } else if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
        e.preventDefault()
        const n = e.code === 'ArrowLeft' ? -1 : 1
        if (e.shiftKey) stepShot(n)
        else step(n)
      } else if (e.code === 'BracketLeft') switchInList(-1)
      else if (e.code === 'BracketRight') switchInList(1)
      else if (e.code === 'KeyV') setView({ ...view, plan: false, first: !view.first })
      else if (e.code === 'KeyM') setView({ ...view, plan: !view.plan, first: false, frustum: true })
      else if (e.code === 'KeyR' && c && selection.target && !e.repeat) reverse(c.ticks[index])
      else if (e.code === 'KeyH' && !view.plan) setView({ ...view, clean: !view.clean })
      else if (e.code === 'KeyF') toggleExpand()
      else if (e.code === 'Escape') {
        showBig(false)
        setSideList(false)
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })
  const browse = () =>
    openHere(roundWindow(match, selection.round, c?.ticks[index] ?? selection.focus, selection.target))
  const listProps = { match, report, selection, open: openHere, browse }
  const nav = useMemo(() => report.duels.filter((d) => d.outcome !== 'contact' && !d.ignored), [report])
  const itemPos = nav.findIndex((e) => e.id === selection.id)
  return (
    <main className={'workspace' + (expand ? ' expanded' : '') + (sideList ? ' show-list' : '')}>
      {sideList && <button className="list-veil" aria-label="关闭片段列表" onClick={() => setSideList(false)} />}
      <ClipList {...listProps} />
      <section className="stage">
        {playlist && (
          <div className="row playlist pane">
            <b>{playlist.title}</b>
            <small>
              {playlist.position + 1} / {playlist.items.length}
            </small>
            <span className="spacer" />
            <button
              className="text-btn"
              disabled={!playlist.position}
              title="上一个 ["
              onClick={() => switchInList(-1)}
            >
              上一段
            </button>
            <button
              className="text-btn lime"
              disabled={playlist.position === playlist.items.length - 1}
              title="下一个 ]"
              onClick={() => switchInList(1)}
            >
              下一段
            </button>
            <button className="icon" aria-label="返回报告" title="返回报告" onClick={exitQueue}>
              <X />
            </button>
          </div>
        )}
        <div className="mobile-list">
          <button className="secondary" onClick={() => setSideList(true)}>
            <ScanEye /> 交火片段
          </button>
          <button className="text-btn" onClick={browse}>
            回合浏览
          </button>
          {itemPos >= 0 && (
            <span>
              {itemPos + 1} / {nav.length}
            </span>
          )}
          {itemPos >= 0 && itemPos < nav.length - 1 && (
            <button className="text-btn" onClick={() => openHere(inspect(nav[itemPos + 1]))}>
              下一次 <ArrowRight size={14} />
            </button>
          )}
        </div>
        {selection.kind === 'free' && (
          <RoundBar
            match={match}
            report={report}
            selection={selection}
            tick={c?.ticks[index] ?? selection.focus}
            open={openHere}
            create={() => {
              if (c) {
                play(false)
                annotate(true)
              }
            }}
          />
        )}
        <section className="pane player-pane">
          <Viewer
            c={c}
            index={index}
            match={match}
            view={view}
            setView={setView}
            expand={expand}
            toggleExpand={toggleExpand}
            playing={playing}
            engine={engine}
            error={error || cameraErr}
            setError={setCameraErr}
            selection={selection}
            duel={d}
          />
          {c && (
            <Transport
              clip={c}
              index={index}
              seek={seek}
              duration={duration}
              playing={playing}
              toggle={toggle}
              rate={rate}
              setRate={setRate}
              loop={loop}
              setLoop={setLoop}
              step={step}
              stepShot={stepShot}
              selection={selection}
              duel={d}
              custom={custom}
              setCustom={changeRange}
            />
          )}
        </section>
        {c && d && <Diagnosis key={d.id} duel={d} jump={(t) => seek(nearest(c.ticks, t))} />}
        {c && (
          <section className="pane curve-pane">
            <TimePlot clip={c} index={index} seek={seek} duel={d} />
          </section>
        )}
        <div className="view-foot">
          <span className="line-key">
            {!view.clean && (
              <>
                {view.axis && !view.first && (
                  <>
                    <i className="view-color" />
                    视角
                  </>
                )}
                {view.guide && (
                  <>
                    <i className="guide-color" />
                    目标
                  </>
                )}
                {view.fire && (
                  <>
                    <i className="fire-color" />
                    开火
                  </>
                )}
                {view.trail && (
                  <>
                    <i className="trail-color" />
                    轨迹
                  </>
                )}
              </>
            )}
          </span>
          <span title="空格 播放 · 方向键 逐帧 · M 俯视 · H 纯净视图">
            <MousePointer2 size={13} /> 拖动旋转　V 视角　{selection.target && 'R 交换双方'}
          </span>
        </div>
      </section>
      {c ? (
        <Evidence
          reverse={reverse}
          clip={c}
          index={index}
          seek={seek}
          match={match}
          report={report}
          duel={d}
          selection={selection}
          annotate={() => {
            play(false)
            annotate(true)
          }}
        />
      ) : (
        <div className="pane evidence">
          <Empty title={error ? '片段加载失败' : '正在读取指标'} />
        </div>
      )}
      {edit && c && (
        <Review
          selection={selection}
          duel={d}
          report={report}
          match={match}
          close={() => annotate(false)}
          done={edited}
          tick={c.ticks[index]}
        />
      )}
      {expand && (
        <button className="exit-cinema icon" onClick={toggleExpand} title="退出展开">
          <X />
        </button>
      )}
    </main>
  )
}
