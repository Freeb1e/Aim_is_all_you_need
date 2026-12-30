import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, ClipboardCheck, Download, Plus, Trash2 } from 'lucide-react'
import { listLibrary, request, send } from './api'
import { clamp, modes, nearest, nickname, pct, rnum } from './format'
import { Empty, Field, Modal, Progress, Toggle, Warn } from './ui'
import { Viewer, Transport } from './Replay'
import { Engine, defaults, type ViewSettings } from './scene/engine'
import type { Clip, Library, Match, Inspect } from './types'
import './audit.css'

type Case = {
  mid: string
  pid: string
  round: number
  interval: number
  start: number
  end: number
  focus: number
  kind: 'case' | 'round'
  id: string
}
type Entry = { target: string; mode: string; start?: number; end?: number }
type Label = { revision: number; decision: string; entries: Entry[]; note: string }
type SetData = { items: Case[]; labels: Record<string, Label>; algorithm: number; aspect: string }
type Score = {
  cases: Record<string, number>
  rounds: Record<string, number>
  confusion: Record<string, Record<string, number>>
  differences: {
    item: string
    reason: string
    tick?: number
    target?: string
    actual?: string
    prediction?: string
  }[]
}

function ScoreTable({ close, locate }: { close: () => void; locate: (id: string) => void }) {
  const [score, setScore] = useState<Score>(),
    [error, fail] = useState('')
  useEffect(() => {
    request<Score>('/api/audit/result')
      .then(setScore)
      .catch((e) => fail(e.message))
  }, [])
  const c = score?.cases ?? {},
    r = score?.rounds ?? {}
  const metric = (a = 0, b = 0) => (b > 0 ? pct(a, b) + ' · ' + a + '/' + b : '待标注')
  const names: Record<string, string> = {
    extra: '未被确认',
    missed: '未检出',
    false: '无有效接触',
    target: '目标不同',
    class: '动作不同',
  }
  return (
    <Modal title="独立复核结果" close={close} wide>
      {error ? (
        <Warn>{error}</Warn>
      ) : !score ? (
        <Progress job={null} />
      ) : (
        <div className="stack">
          <p className="fine">
            候选按类别抽样，整回合按同一目标、区间相交或间隔不超过 125 ms
            做一对一匹配。动作矩阵只纳入目标一致的候选。
          </p>
          <div className="audit-summary">
            <section>
              <h3>
                候选片段 · {c.reviewed || 0} / {c.total}
              </h3>
              <p>确认有接触　{metric(c.true, (c.true || 0) + (c.false || 0))}</p>
              <p>目标一致　{metric(c.correct, c.true)}</p>
              <p>动作一致　{metric(c.agree, c.classifiable)}</p>
              <p>不可判定　{metric(c.uncertain, c.reviewed)}</p>
            </section>
            <section>
              <h3>
                连续回合 · {r.reviewed || 0} / {r.total}
              </h3>
              <p>检出精确率　{metric(r.tp, (r.tp || 0) + (r.fp || 0))}</p>
              <p>检出召回率　{metric(r.tp, (r.tp || 0) + (r.fn || 0))}</p>
              <p>
                误检 {r.fp || 0} · 漏检 {r.fn || 0}
              </p>
              <p>不可判定回合 {r.uncertain || 0}</p>
            </section>
          </div>
          {Object.keys(score.confusion).length > 0 && (
            <div className="table-wrap">
              <table className="matrix">
                <thead>
                  <tr>
                    <th>手动 ↓ / 自动 →</th>
                    {Object.values(modes).map((m) => (
                      <th key={m}>{m}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(score.confusion).map(([k, counts]) => (
                    <tr key={k}>
                      <td>{modes[k]}</td>
                      {Object.keys(modes).map((m) => (
                        <td key={m} className={k === m ? 'lime' : ''}>
                          {counts[m] || '·'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!!score.differences.length && (
            <div className="chips">
              {score.differences.map((x, k) => (
                <button key={k} onClick={() => locate(x.item)}>
                  {x.item}　{names[x.reason]} {x.tick ? ' · ' + x.tick : ''}{' '}
                  {x.prediction ? ' · ' + modes[x.prediction] : ''}
                </button>
              ))}
            </div>
          )}
          <p className="fine">
            标注来自本机复核者。分层抽样、同源几何和小样本会影响结果。只有独立标注完成且样本足够后，才适合评价准确率。
          </p>
          <a className="secondary" href="/api/audit/result" download="mirage-audit.json">
            <Download />
            导出复核结果
          </a>
        </div>
      )}
    </Modal>
  )
}

function Task({
  item: o,
  match: m,
  label,
  done,
  go,
}: {
  item: Case
  match: Match
  label?: Label
  done: (v: Label, next: boolean) => void
  go: (offset: number) => void
}) {
  const round = o.kind === 'round'
  const [decision, decide] = useState(label?.decision ?? '')
  const [entries, change] = useState<Entry[]>(label?.entries ?? [])
  const [target, setTarget] = useState(!round ? (label?.entries[0]?.target ?? '') : '')
  const [mode, setMode] = useState(!round ? (label?.entries[0]?.mode ?? 'unknown') : 'unknown')
  const [note, write] = useState(label?.note ?? '')
  const [from, start] = useState<number>(),
    [to, end] = useState<number>()
  const [error, fail] = useState(''),
    [busy, lock] = useState(false)
  const [c, setClip] = useState<Clip>(),
    [i, stepTo] = useState(0),
    [windowTick, move] = useState(o.focus)
  const [view, changeView] = useState<ViewSettings>({
    ...defaults,
    first: true,
    axis: true,
    guide: false,
    fire: false,
    trail: false,
    names: true,
  })
  const engine = useRef<Engine | null>(null),
    focus = useRef(o.focus)
  const [cameraErr, cameraFail] = useState(''),
    [expanded, expand] = useState(false)
  const [playing, play] = useState(false),
    [loop, setLoop] = useState(!round),
    [rate, setRate] = useState(round ? 1 : 0.5)
  const [more, widen] = useState(false)
  const actor = m.players.find((p) => p.id === o.pid)!
  const opponents = m.players.filter((p) => p.squad !== actor.squad)
  const bounds = m.rounds[o.round - 1]
  const tick = c?.ticks[i] ?? focus.current
  const span = Math.round(12 / o.interval)
  const selection: Inspect = useMemo(() => {
    const a = clamp(windowTick - Math.round(span / 3), bounds.start, Math.max(bounds.start, bounds.end - span))
    const padding = more ? Math.round(2 / o.interval) : 0
    const lo = round ? a : o.start,
      hi = round ? a + span : o.end
    return {
      kind: 'free',
      round: o.round,
      start: Math.max(bounds.start, lo - padding),
      end: Math.min(bounds.end, hi + padding),
      focus: windowTick,
      target: target || undefined,
    }
  }, [o, windowTick, more, bounds, span, target, round])
  useEffect(() => {
    const ac = new AbortController()
    const params = new URLSearchParams({
      number: String(o.round),
      start: String(selection.start),
      end: String(selection.end),
      aspect: '16:9',
    })
    if (target) params.set('target', target)
    setClip(undefined)
    play(false)
    fail('')
    request<Clip>('/api/clip/' + o.mid + '/' + o.pid + '?' + params, { signal: ac.signal })
      .then((v) => {
        if (ac.signal.aborted) return
        const next = nearest(v.ticks, focus.current)
        focus.current = v.ticks[next]
        stepTo(next)
        setClip(v)
      })
      .catch((e) => {
        if (!ac.signal.aborted) fail(e.message)
      })
    return () => ac.abort()
  }, [selection, o, target])
  const jump = (index: number) => {
    if (!c) return
    play(false)
    const k = clamp(index, 0, c.ticks.length - 1)
    focus.current = c.ticks[k]
    stepTo(k)
  }
  const seek = (t: number) => {
    t = clamp(t, bounds.start, bounds.end)
    play(false)
    focus.current = t
    if (c && t >= c.ticks[0] && t <= c.ticks.at(-1)!) jump(nearest(c.ticks, t))
    else move(t)
  }
  const shot = (sign: number) => {
    if (!c) return
    const mine = c.shots.filter((x) => x.pid === c.pid)
    const s = sign > 0 ? mine.find((x) => x.tick > tick) : mine.findLast((x) => x.tick < tick)
    if (s) jump(nearest(c.ticks, s.tick))
  }
  const toggle = () => {
    if (!c) return
    if (!playing && i === c.ticks.length - 1) jump(0)
    play(!playing)
  }
  useEffect(() => {
    if (!playing || !c) return
    let origin = performance.now(),
      at = c.times[i],
      handle = 0
    const run = (time: number) => {
      const t = at + (time - origin) * rate
      let k = nearest(c.times, t)
      if (t >= c.times.at(-1)!) {
        if (!loop) {
          jump(c.ticks.length - 1)
          return
        }
        origin = time
        at = c.times[0]
        k = 0
      }
      focus.current = c.ticks[k]
      stepTo(k)
      engine.current?.draw(k, view)
      handle = requestAnimationFrame(run)
    }
    handle = requestAnimationFrame(run)
    return () => cancelAnimationFrame(handle)
  }, [c, view, playing, rate, loop])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        document.querySelector('dialog[open]') ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)
      )
        return
      if (e.code === 'Space') {
        e.preventDefault()
        toggle()
      }
      if (e.code === 'KeyV') changeView({ ...view, plan: false, first: !view.first })
      if (e.code === 'KeyH') changeView({ ...view, clean: !view.clean })
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault()
        const step = e.code === 'ArrowRight' ? 1 : -1
        e.shiftKey ? shot(step) : jump(i + step)
      }
      if (e.code === 'Escape') expand(false)
    }
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  })
  const save = async (status: string, advance = true) => {
    if (!round && status === 'yes' && !target) {
      fail('请选择一名对手')
      return
    }
    const rows = round ? entries : status === 'yes' ? [{ target, mode }] : []
    lock(true)
    fail('')
    play(false)
    try {
      const saved = await send<Label>('/api/audit/' + o.id, {
        revision: label?.revision ?? 0,
        entries: rows,
        note,
        decision: status,
      })
      decide(saved.decision)
      done(saved, advance)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      lock(false)
    }
  }
  const add = () => {
    if (!target || from == null || to == null || from > to) return
    change([...entries, { target, mode, start: from, end: to }])
    start(undefined)
    end(undefined)
    setMode('unknown')
    setTarget('')
  }
  return (
    <div className={'audit-work' + (expanded ? ' wide-view' : '')}>
      <div>
        <div className="row spread wrap audit-title">
          <h2>
            {o.id}　{actor.name}　
            <span className="muted">
              {rnum(o.round)} · {round ? '整回合' : '候选片段'}
            </span>
          </h2>
          <span className="mono">{m.label}</span>
        </div>
        <section className="pane player-pane">
          <Viewer
            c={c}
            match={m}
            index={i}
            view={view}
            setView={changeView}
            expand={expanded}
            toggleExpand={() => expand(!expanded)}
            engine={engine}
            error={cameraErr}
            setError={cameraFail}
            selection={selection}
            playing={playing}
          />
          {c && (
            <Transport
              clip={c}
              index={i}
              seek={jump}
              step={(n) => jump(i + n)}
              duration={c.times.at(-1)! - c.times[0]}
              playing={playing}
              toggle={toggle}
              rate={rate}
              setRate={setRate}
              loop={loop}
              setLoop={setLoop}
              stepShot={shot}
              selection={selection}
              custom={more}
              setCustom={widen}
              blind
            />
          )}
        </section>
        {round && (
          <div className="pane audit-ruler">
            <div className="row spread">
              <button
                className="text-btn"
                onClick={() => seek(Math.max(o.start, selection.start - Math.round(7 / o.interval)))}
              >
                前一段
              </button>
              <span>
                整回合　{((tick - o.start) * o.interval).toFixed(1)} /{' '}
                {((o.end - o.start) * o.interval).toFixed(1)} s
              </span>
              <button
                className="text-btn lime"
                onClick={() => seek(Math.min(o.end, selection.end + Math.round(3 / o.interval)))}
              >
                后一段
              </button>
            </div>
            <input
              type="range"
              min={o.start}
              max={o.end}
              value={tick}
              aria-label="整回合复核时间"
              onChange={(e) => seek(+e.target.value)}
            />
          </div>
        )}
        <p className="fine">
          复核时隐藏自动分段、推荐目标和分类。空格播放，方向键逐帧，V
          切换视角。任选一位对手以查看该玩家的名牌。几何和视野仍是近似重建。
        </p>
      </div>

      <section className="pane audit-label stack">
        <div className="row spread">
          <h2>{round ? '记录整回合接触' : '独立判断'}</h2>
          {label && <span className="lime">已存 · v{label.revision}</span>}
        </div>
        {error && <Warn>{error}</Warn>}
        <p className="fine">
          {round
            ? '从回合开始至结束，依次加入所有真实接触。相同对手脱离超过约 280 ms 可分段。完成前可先存草稿。'
            : '请以中心 tick ' +
              o.focus +
              ' 附近的主要接触为准。看见敌人、朝对手射击或被直接攻击都属于接触。无法确定主要对手时请标记存疑。'}
        </p>
        {!round && (
          <Toggle
            label="接触判断"
            items={[
              ['yes', '有接触'],
              ['no', '无接触'],
              ['unsure', '存疑'],
            ]}
            value={decision}
            set={decide}
          />
        )}
        <Field
          label="观察对手"
          options={[['', '未指定'], ...opponents.map((p) => [p.id, p.name] as [string, string])]}
          value={target}
          onChange={setTarget}
        />
        {(round || decision === 'yes') && (
          <Field label="瞄准动作" value={mode} options={Object.entries(modes)} onChange={setMode} />
        )}
        {round && (
          <>
            <div className="row">
              <button className="secondary" onClick={() => start(tick)}>
                起点 {from ?? '—'}
              </button>
              <button className="secondary" onClick={() => end(tick)}>
                终点 {to ?? '—'}
              </button>
              <button
                className="icon"
                aria-label="记录接触"
                title="记录接触"
                disabled={!target || from == null || to == null || to < from}
                onClick={add}
              >
                <Plus />
              </button>
            </div>
            <div className="audit-events">
              {entries.map((e, k) => (
                <div key={k} className="row spread">
                  <button
                    className="text-btn"
                    onClick={() => {
                      setTarget(e.target)
                      seek(e.start!)
                    }}
                  >
                    {e.start}–{e.end}　{nickname(m, e.target)} · {modes[e.mode]}
                  </button>
                  <button
                    className="icon"
                    aria-label="移除接触"
                    onClick={() => change(entries.filter((_, i) => i !== k))}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        <label className="field">
          复核笔记
          <textarea
            rows={3}
            value={note}
            maxLength={500}
            onChange={(e) => write(e.target.value)}
            placeholder="记录判断证据或不确定的原因"
          />
        </label>
        <button
          className="primary"
          disabled={
            busy ||
            (!round && (!decision || (decision === 'yes' && !target))) ||
            (round && (from != null || to != null))
          }
          onClick={() => save(round ? 'complete' : decision)}
        >
          <Check />
          {round ? '完成本回合' : '保存并继续'}
        </button>
        {round && (
          <div className="row spread">
            <button className="text-btn" disabled={busy} onClick={() => save('draft', false)}>
              保存草稿 · {entries.length} 段
            </button>
            {from != null || to != null ? (
              <button
                className="text-btn"
                onClick={() => {
                  start(undefined)
                  end(undefined)
                }}
              >
                清除起止点
              </button>
            ) : (
              <button className="text-btn" disabled={busy} onClick={() => save('unsure')}>
                本回合存疑
              </button>
            )}
          </div>
        )}
        <div className="row spread">
          <button className="text-btn" disabled={busy} onClick={() => go(-1)}>
            <ArrowLeft size={14} />
            上一项
          </button>
          <button className="text-btn" disabled={busy} onClick={() => go(1)}>
            跳过 <ArrowRight size={14} />
          </button>
        </div>
      </section>
    </div>
  )
}

export default function Audit() {
  const [lib, setLib] = useState<Library>(),
    [data, load] = useState<SetData>(),
    [index, pick] = useState(0)
  const [show, report] = useState(false),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const init = async (create = false) => {
    wait(true)
    fail('')
    try {
      const [l, d] = await Promise.all([
        listLibrary(),
        request<SetData>('/api/audit', { method: create ? 'POST' : 'GET' }),
      ])
      setLib(l)
      load(d)
      pick(
        Math.max(
          0,
          d.items.findIndex((i) => !d.labels[i.id] || d.labels[i.id].decision === 'draft'),
        ),
      )
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void init()
  }, [])
  const selected = data?.items[index],
    m = lib?.matches.find((m) => m.id === selected?.mid)
  const complete = (id: string) => !!data?.labels[id] && data.labels[id].decision !== 'draft'
  const change = (n: number) => {
    if (data) pick((index + n + data.items.length) % data.items.length)
  }
  const done = (saved: Label, next: boolean) => {
    if (!data || !selected) return
    const labels = { ...data.labels, [selected.id]: saved }
    load({ ...data, labels })
    if (next) {
      const remaining = data.items
        .map((_, i) => (i + 1 + index) % data.items.length)
        .find((i) => !labels[data.items[i].id] || labels[data.items[i].id].decision === 'draft')
      if (remaining == null) report(true)
      else pick(remaining)
    }
  }
  return (
    <main className="audit-root">
      <div className="row spread wrap audit-header">
        <a className="secondary" href="/">
          <ArrowLeft />
          复盘工作台
        </a>
        <span className="row">
          <ClipboardCheck size={18} className="lime" />
          独立复核　<span className="muted">16:9</span>
        </span>
        <button className="secondary" disabled={!selected} onClick={() => report(true)}>
          复核结果
        </button>
      </div>
      {error && <Warn>{error}</Warn>}
      {busy ? (
        <Progress job={null} />
      ) : !selected ? (
        <div className="centered">
          <Empty
            title="开始独立复核"
            sub="从已生成、未修改的 16:9 报告抽取最多 60 个候选和 3 个完整回合。复核集生成后固定，标注与日常笔记分开。"
          >
            <button className="primary" onClick={() => init(true)}>
              建立复核集
            </button>
          </Empty>
        </div>
      ) : !m ? (
        <Warn>本地比赛或报告已缺失</Warn>
      ) : (
        <>
          <section className="pane audit-nav">
            <div className="row spread wrap">
              <b>
                复核进度　{data!.items.filter((i) => complete(i.id)).length} / {data!.items.length}
              </b>
              <small>算法 v{data!.algorithm} · 已完成的项目有绿色标记 · 切换前请保存</small>
            </div>
            {['case', 'round'].map((kind) => (
              <div className="row audit-steps" key={kind}>
                <span>{kind === 'case' ? '候选' : '整回合'}</span>
                {data!.items.map(
                  (o, i) =>
                    o.kind === kind && (
                      <button
                        key={o.id}
                        className={(index === i ? 'picked ' : '') + (complete(o.id) ? 'done' : '')}
                        onClick={() => pick(i)}
                      >
                        {o.id}
                      </button>
                    ),
                )}
              </div>
            ))}
          </section>
          <Task
            key={selected.id}
            item={selected}
            match={m}
            label={data?.labels[selected.id]}
            go={change}
            done={done}
          />
        </>
      )}
      {show && (
        <ScoreTable
          close={() => report(false)}
          locate={(id) => {
            pick(data!.items.findIndex((i) => i.id === id))
            report(false)
          }}
        />
      )}
    </main>
  )
}
