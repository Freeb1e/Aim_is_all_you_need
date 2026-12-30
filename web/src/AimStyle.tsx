import type { Duel } from './types'
import { Tip } from './ui'
import './aim-style.css'

const styles = [
  { id: 'preaim', label: '预瞄到位', color: '#bce876', modes: ['hold', 'preaim'] },
  { id: 'adjust', label: '微调', color: '#60c9cd', modes: ['adjust'] },
  { id: 'flick', label: '大幅定位', color: '#ffa26a', modes: ['holdFlick', 'flick'] },
  { id: 'track', label: '跟枪', color: '#80b5ff', modes: ['track'] },
  { id: 'transfer', label: '转火', color: '#b89bfa', modes: ['transfer'] },
  { id: 'prefire', label: '提前枪', color: '#e88cac', modes: ['prefire'] },
]

type PlayerSamples = { id: string; name: string; duels: Duel[] }
type Props = { players: PlayerSamples[]; onInspect?: (label: string, samples: Duel[]) => void }

function StyleRow({ player, onInspect }: { player: PlayerSamples; onInspect: Props['onInspect'] }) {
  const groups = styles.map((style) => ({
    ...style,
    samples: player.duels.filter((d) => style.modes.includes(d.mode)),
  }))
  const total = groups.reduce((sum, group) => sum + group.samples.length, 0)
  const unknown = player.duels.length - total
  return (
    <div className="aim-style__row" data-player={player.id}>
      <div className="aim-style__player">
        <strong title={player.name}>{player.name}</strong>
        <small>
          已判定 {total} · 未判定 {unknown}
        </small>
        <div className="aim-style__bar" aria-hidden="true">
          {groups.map(
            ({ id, color, samples }) =>
              samples.length > 0 && <i key={id} style={{ backgroundColor: color, flexGrow: samples.length }} />,
          )}
        </div>
      </div>
      {!total && (
        <small className="aim-style__empty">
          {unknown ? '当前交火均未判定风格' : '当前条件下暂无可计时的开枪交火'}
        </small>
      )}
      {total > 0 &&
        groups.map(({ id, color, label, samples }) => {
          const count = samples.length
          const share = ((count * 100) / total).toFixed(1) + '%'
          const title = label + ' · ' + count + ' / ' + total + ' 次 · ' + share
          const content = (
            <>
              <span className="aim-style__label">
                <i style={{ backgroundColor: color }} />
                {label}
              </span>
              <b>{share}</b> <small>{count} 次</small>
            </>
          )
          return onInspect && count ? (
            <button
              type="button"
              key={id}
              data-style={id}
              title={title}
              onClick={() => onInspect(label, samples)}
            >
              {content}
            </button>
          ) : (
            <div key={id} data-style={id} title={title}>
              {content}
            </div>
          )
        })}
    </div>
  )
}

export function AimStyle({ players, onInspect }: Props) {
  return (
    <section className="aim-style" aria-label="交火风格占比">
      <div className="aim-style__heading">
        <h3>交火风格占比</h3>
        <Tip text="仅统计可计时、已开枪且未排除的交火。架枪等人和预瞄到位合为预瞄到位，架后微调归入微调，架后拉枪和直接拉枪合为大幅定位。每次交火只归一类，按已判定总次数计算占比。" />
        <small>按已判定次数计算{onInspect ? ' · 点击占比查看片段' : ''}</small>
      </div>
      <div className="aim-style__columns" aria-hidden="true">
        <span>选手 / 风格分布</span>
        {styles.map(({ id, color, label }) => (
          <span key={id} className="aim-style__label">
            <i style={{ backgroundColor: color }} />
            {label}
          </span>
        ))}
      </div>
      {players.map((p) => (
        <StyleRow key={p.id} player={p} onInspect={onInspect} />
      ))}
    </section>
  )
}
