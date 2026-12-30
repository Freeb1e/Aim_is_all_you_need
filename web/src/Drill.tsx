import { useState } from 'react'
import { ArrowUpRight, ArrowDownUp } from 'lucide-react'
import type { Duel, Inspect, Match, OpenClip } from './types'
import { inspect, modes, nickname, place, results, rnum } from './format'
import { Empty, Modal } from './ui'

export type Row = { item: Inspect; side: string; primary: string; secondary: string; value: string; sort: number }
export type Drill = { title: string; hint: string; rows: Row[] }
export type Explore = (data: Drill) => void

export function rowsFor(
  items: Duel[],
  match: Match,
  value?: (d: Duel) => string,
  order?: (d: Duel) => number,
  ev?: string,
): Row[] {
  return items.map((d) => ({
    item: inspect(d, ev ? (d.eventTicks[ev] ?? d.focus) : d.focus),
    side: d.side,
    primary: nickname(match, d.target) + ' · ' + (d.weapon || '未持枪'),
    secondary: [place(d.place), modes[d.mode], results[d.outcome]].join(' · '),
    value: value ? value(d) : results[d.outcome],
    sort: order ? order(d) : -d.start,
  }))
}

export function DrillDialog({ data, clear, open }: { data: Drill; clear: () => void; open: OpenClip }) {
  const [reverse, toggle] = useState(false),
    [search, set] = useState(''),
    [limit, more] = useState(40)
  const visible = data.rows
    .filter((r) =>
      [rnum(r.item.round), r.primary, r.secondary, r.value]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => (b.sort - a.sort) * (reverse ? -1 : 1))
  return (
    <Modal title={data.title + ' · ' + visible.length} close={clear} wide>
      <p className="fine">{data.hint}</p>
      <div className="row drill-tools">
        <input
          type="search"
          placeholder="搜索回合、地点、选手、结果"
          aria-label="筛选统计样本"
          value={search}
          onChange={(e) => set(e.target.value)}
        />
        <button className="icon" title="反转顺序" aria-label="反转顺序" onClick={() => toggle(!reverse)}>
          <ArrowDownUp />
        </button>
        <button
          className="primary"
          disabled={!visible.length}
          onClick={() =>
            open(visible[0].item, { title: data.title, items: visible.map((r) => r.item), position: 0 })
          }
        >
          连续复盘
        </button>
      </div>
      <div className="drill-list">
        {visible.slice(0, limit).map((r, i) => (
          <button
            key={i}
            onClick={() => open(r.item, { title: data.title, items: visible.map((x) => x.item), position: i })}
          >
            <span className={'r-tag ' + r.side}>{rnum(r.item.round)}</span>
            <span>
              <b>{r.primary}</b>
              <small>{r.secondary}</small>
            </span>
            <b className="mono">{r.value}</b>
            <ArrowUpRight size={15} />
          </button>
        ))}
      </div>
      {!visible.length && <Empty title="当前条件下没有可查看的样本" />}
      {limit < visible.length && (
        <button className="text-btn drill-more" onClick={() => more(limit + 50)}>
          展开更多
        </button>
      )}
    </Modal>
  )
}
