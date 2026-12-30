import { useState } from 'react'
import { Save, Undo2 } from 'lucide-react'
import type { Duel, Edit, Job, Match, Report, Inspect } from './types'
import { contextTags, modes, moves, nickname, rnum } from './format'
import { submitReview, waitJob } from './api'
import { Modal, Field, Progress, Warn } from './ui'

export default function Review({
  duel: d,
  report,
  match,
  close,
  done,
  tick,
  selection,
}: {
  duel?: Duel
  selection: Inspect
  report: Report
  match: Match
  close: () => void
  done: (id?: string, deleted?: boolean) => void
  tick: number
}) {
  const [busy, setBusy] = useState(false)
  const [job, update] = useState<Job | null>(null),
    [error, fail] = useState('')
  const squad = match.players.find((p) => p.id === report.pid)?.squad
  const r = match.rounds[selection.round - 1]
  const [data, set] = useState<Edit>(() =>
    d
      ? { target: d.target, start: d.start, end: d.end, ...d.review }
      : {
          target: selection.target ?? match.players.find((p) => p.squad !== squad)?.id,
          start: Math.max(r.start, tick - Math.round(0.45 / match.interval)),
          end: Math.min(r.end, tick + Math.round(1.1 / match.interval)),
        },
  )
  const commit = async (patch: Edit | null) => {
    setBusy(true)
    fail('')
    try {
      const j = await submitReview(report, d?.id ?? 'new', report.revision, patch, selection.round)
      await waitJob(j, update)
      done(j.duel, !patch && d?.review?.manual)
    } catch (e) {
      fail((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal
      wide
      title={(d ? '标注交火 · ' : '添加交火 · ') + rnum(selection.round) + ' / ' + nickname(match, data.target)}
      close={close}
      locked={busy}
    >
      {busy ? (
        <Progress job={job} locked />
      ) : (
        <div className="form-stack">
          {error && <Warn>{error}</Warn>}
          {!d && (
            <p className="fine">
              以 tick {tick}{' '}
              为中心预填起止范围。请核查对手和边界，已有同目标交火应从原片段编辑。原始伤害记录保持不变。
            </p>
          )}
          <div className="filter-grid">
            <Field
              label="目标"
              value={data.target!}
              options={match.players
                .filter((p) => p.squad !== squad || p.id === d?.target)
                .map((p) => [p.id, p.name])}
              onChange={(target) => set({ ...data, target })}
            />
            <Field
              label="瞄准方式"
              value={data.mode ?? ''}
              options={[['', '自动判断'], ...Object.entries(modes)]}
              onChange={(v) => set({ ...data, mode: v || undefined })}
            />
            <Field
              label="接敌身法"
              value={data.movement ?? ''}
              options={[['', '自动判断'], ...Object.entries(moves)]}
              onChange={(v) => set({ ...data, movement: v || undefined })}
            />
            <div className="field">
              <span>回合范围</span>
              <b className="mono">
                {r.start} – {r.end}
              </b>
            </div>
            {(['start', 'end'] as const).map((k) => (
              <label key={k} className="field">
                <span className="row spread">
                  {k === 'start' ? '开始' : '结束'} tick{' '}
                  <button className="text-btn" onClick={() => set({ ...data, [k]: tick })}>
                    取当前帧
                  </button>
                </span>
                <input
                  type="number"
                  value={data[k] ?? ''}
                  min={r.start}
                  max={r.end}
                  onChange={(e) => set({ ...data, [k]: e.target.value ? Number(e.target.value) : undefined })}
                />
              </label>
            ))}
          </div>
          <div className="chips">
            {Object.entries(contextTags).map(([k, name]) => (
              <button
                key={k}
                className={(data.tags ?? []).includes(k) ? 'on' : ''}
                onClick={() =>
                  set({
                    ...data,
                    tags: data.tags?.includes(k) ? data.tags.filter((x) => x !== k) : [...(data.tags ?? []), k],
                  })
                }
              >
                {name}
              </button>
            ))}
          </div>
          <label className="field">
            复盘笔记
            <textarea
              placeholder="记录这一枪想练习的动作…"
              value={data.note ?? ''}
              rows={3}
              maxLength={500}
              onChange={(e) => set({ ...data, note: e.target.value })}
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={data.ignored ?? false}
              onChange={(e) => set({ ...data, ignored: e.target.checked })}
            />
            从交火统计中排除，保留原始射击与持枪时段
          </label>
          <div className="actions">
            {d?.review && (
              <button className="secondary" onClick={() => commit(null)}>
                <Undo2 />
                {d.review.manual ? '移除手动片段' : '恢复自动判断'}
              </button>
            )}
            <button
              className="primary"
              onClick={() => commit(data)}
              disabled={
                !data.target ||
                data.start == null ||
                data.end == null ||
                data.start > data.end ||
                data.start < r.start ||
                data.end > r.end
              }
            >
              <Save /> 保存并重算
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}
