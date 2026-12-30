import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { weaponPresets } from './weapons'
import './weapon-filter.css'

type Props = {
  weapons: readonly string[]
  value: readonly string[]
  onChange: (value: string[]) => void
  label?: string
}

function positionPanel(trigger: HTMLElement, panel: HTMLElement) {
  const box = trigger.getBoundingClientRect()
  const gutter = 8
  const below = window.innerHeight - box.bottom - gutter
  const above = box.top - gutter
  const cramped = Math.max(above, below) < 280
  const upward = !cramped && below < 380 && above > below
  const width = Math.min(368, window.innerWidth - 2 * gutter)
  panel.style.width = width + 'px'
  panel.style.left = Math.max(gutter, Math.min(box.left, window.innerWidth - width - gutter)) + 'px'
  panel.style.top = upward ? 'auto' : (cramped ? gutter : box.bottom + 5) + 'px'
  panel.style.bottom = upward ? window.innerHeight - box.top + 5 + 'px' : 'auto'
  const space = upward ? above : below
  panel.style.maxHeight = (cramped ? window.innerHeight - gutter * 2 : space - 5) + 'px'
}

export default function WeaponFilter({ weapons, value, onChange, label = '武器' }: Props) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const names = [...new Set(weapons.filter(Boolean))]
  const selected = new Set(value)
  const choices = [...new Set([...names, ...selected])]
  const presets = weaponPresets(names)
  const equal = (items: readonly string[]) =>
    items.length > 0 && items.length === selected.size && items.every((name) => selected.has(name))
  const preset = presets.find((p) => equal(p.weapons))
  const summary = !selected.size
    ? '全部武器'
    : selected.size === 1
      ? value[0]
      : preset
        ? preset.label + ' · ' + selected.size
        : selected.size === 2
          ? value.join(' + ')
          : value[0] + ' +' + (selected.size - 1)

  useLayoutEffect(() => {
    if (!open) return
    const button = trigger.current!
    const popup = panel.current!
    const align = () => positionPanel(button, popup)
    // Escape should close this picker before an enclosing filter menu or dialog.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      popup.hidePopover()
      button.focus({ preventScroll: true })
    }
    align()
    window.addEventListener('resize', align)
    window.addEventListener('scroll', align, true)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('resize', align)
      window.removeEventListener('scroll', align, true)
      window.removeEventListener('keydown', escape, true)
    }
  }, [open])

  const toggle = (name: string) => {
    onChange(selected.has(name) ? value.filter((item) => item !== name) : [...value, name])
  }

  return (
    <div className="field weapon-filter">
      <span>{label}</span>
      <button
        ref={trigger}
        type="button"
        className="weapon-filter__trigger"
        aria-label={label}
        aria-haspopup="dialog"
        aria-describedby={id + '-summary'}
        aria-expanded={open}
        popoverTarget={id}
        title={value.join('、') || '全部武器'}
      >
        <span id={id + '-summary'}>{summary}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div
        id={id}
        ref={panel}
        popover="auto"
        className="weapon-panel"
        role="dialog"
        aria-label={label}
        onBeforeToggle={(event) => setOpen(event.newState === 'open')}
      >
        <header>
          <strong>{label}</strong>
          <small aria-live="polite">{selected.size ? `已选 ${selected.size} 把` : '全部武器'}</small>
          <button type="button" aria-label="关闭" popoverTarget={id} popoverTargetAction="hide">
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="weapon-panel__presets" role="group" aria-label="按类别替换选择">
          <button type="button" aria-pressed={!selected.size} onClick={() => onChange([])}>
            全部武器
          </button>
          {presets.map(({ label, weapons }) => (
            <button
              key={label}
              type="button"
              disabled={!weapons.length}
              aria-pressed={equal(weapons)}
              title={label === '长枪' ? '步枪和狙击枪' : weapons.join('、')}
              onClick={() => onChange(weapons)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="weapon-panel__options" role="group" aria-label="逐把选择">
          {choices.map((name) => (
            <label key={name} title={name}>
              <input type="checkbox" checked={selected.has(name)} onChange={() => toggle(name)} />
              <span>{name}</span>
            </label>
          ))}
        </div>
        <footer>
          <small>长枪含步枪和狙击枪 · 可多选</small>
          <button type="button" disabled={!selected.size} onClick={() => onChange([])}>
            重置
          </button>
        </footer>
      </div>
    </div>
  )
}

export function PistolRoundFilter({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <label className="checkbox" title="上、下半场首回合（R01 和 R13）">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      仅手枪局
    </label>
  )
}
