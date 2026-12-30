import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, X, LoaderCircle, ArrowRight, Check, Info, AlertTriangle } from 'lucide-react'
import type { Job } from './types'
import { cancelJob } from './api'

export function Modal({
  title,
  children,
  close,
  wide = false,
  locked = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
  locked?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={'dialog' + (wide ? ' wide' : '')}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        if (!locked) close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !locked) close()
      }}
    >
      <div>
        <header className="dialog-title">
          <h2>{title}</h2>
          <button disabled={locked} className="icon subtle" aria-label="关闭" onClick={close}>
            <X />
          </button>
        </header>
        <div className="dialog-body">{children}</div>
      </div>
    </dialog>
  )
}
export function Pop({
  button,
  children,
  label,
  align = 'right',
  className = '',
  openClass = 'active',
}: {
  button: ReactNode
  children: (hide: () => void) => ReactNode
  label: string
  align?: 'left' | 'right'
  className?: string
  openClass?: string
}) {
  const [open, set] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) set(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        set(false)
        e.stopPropagation()
      }
    }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('pointerdown', out)
      document.removeEventListener('keydown', esc, true)
    }
  }, [open])
  return (
    <div className="pop" ref={ref}>
      <button
        className={className + ' ' + (open ? openClass : '')}
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => set(!open)}
      >
        {button}
      </button>
      {open && <div className={'dropdown ' + align}>{children(() => set(false))}</div>}
    </div>
  )
}

export function Toggle<T extends string>({
  items,
  value,
  set,
  label,
  small = false,
}: {
  items: [T, ReactNode][]
  value: T
  set: (v: T) => void
  label: string
  small?: boolean
}) {
  return (
    <div role="group" aria-label={label} className={'toggle' + (small ? ' small' : '')}>
      {items.map(([v, c]) => (
        <button key={v} onClick={() => set(v)} aria-pressed={value === v} className={value === v ? 'on' : ''}>
          {c}
        </button>
      ))}
    </div>
  )
}
export function Field({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: [string, string][]
  onChange: (s: string) => void
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="select-box">
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map(([id, v]) => (
            <option key={id} value={id}>
              {v}
            </option>
          ))}
        </select>
        <ChevronDown size={14} />
      </div>
    </label>
  )
}
export function Progress({
  job,
  onCancel,
  locked = false,
}: {
  job: Job | null
  onCancel?: () => void
  locked?: boolean
}) {
  return (
    <div className="busy">
      <div className="busy-title">
        <LoaderCircle className="spin lime" size={18} />
        <span>{job?.message || '正在读取比赛'}</span>
        <span className="mono">{Math.round(100 * (job?.fraction ?? 0))}%</span>
      </div>
      <div className="track">
        <span style={{ width: Math.round((job?.fraction ?? 0) * 100) + '%' }} />
      </div>
      {!locked && job && job.state !== 'done' && (
        <button
          className="text-btn"
          onClick={() => {
            if (onCancel) onCancel()
            else void cancelJob(job)
          }}
        >
          取消
        </button>
      )}
    </div>
  )
}
export function Empty({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {sub && <p>{sub}</p>}
      {children}
    </div>
  )
}
export function Warn({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="warn">
      <AlertTriangle size={16} />
      {children}
    </div>
  )
}
export function Tip({ text }: { text: string }) {
  return (
    <Pop className="tip-button" label="口径说明" button={<Info size={14} />}>
      {() => <p className="tip-text">{text}</p>}
    </Pop>
  )
}
export function Choice({ on, children, action }: { on: boolean; children: ReactNode; action: () => void }) {
  return (
    <button className={'choice' + (on ? ' selected' : '')} onClick={action}>
      {children}
      {on ? <Check className="lime" size={15} /> : <ArrowRight className="choice-go" size={14} />}
    </button>
  )
}
export function Stat({
  label,
  value,
  detail,
  color,
  action,
}: {
  label: string
  value: ReactNode
  detail?: ReactNode
  color?: string
  action?: () => void
}) {
  if (action)
    return (
      <button className="stat interactive" onClick={action} title={'查看' + label + '的样本'}>
        <span>
          {label} <ArrowRight size={13} />
        </span>
        <strong className={color}>{value}</strong>
        {detail && <small>{detail}</small>}
      </button>
    )
  return (
    <div className="stat">
      <span>{label}</span>
      <strong className={color}>{value}</strong>
      {detail && <small>{detail}</small>}
    </div>
  )
}
