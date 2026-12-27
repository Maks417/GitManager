import type React from 'react'
import { hintAttributes } from '../../logic/hint-attributes'

interface Option<T extends string> {
  value: T
  label: string
  icon?: React.ReactNode
  hint?: string
}

interface SegmentedControlProps<T extends string> {
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
  ariaLabel?: string
  className?: string
  disabled?: boolean
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = '',
  disabled = false
}: SegmentedControlProps<T>): React.JSX.Element {
  return (
    <div className={['segmented', className].filter(Boolean).join(' ')} role="group" aria-label={ariaLabel}>
      {options.map((opt) => {
        // A label that is always shown needs no tooltip repeating it; one with an icon may be hidden in a narrow window.
        const hint = opt.hint ?? (opt.icon ? opt.label : undefined)
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled}
            className={[value === opt.value ? 'active' : '', opt.icon ? 'btn-icon' : '', hint ? 'has-hint' : '']
              .filter(Boolean)
              .join(' ')}
            aria-pressed={value === opt.value}
            aria-label={opt.label}
            {...hintAttributes(hint, disabled, opt.label)}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}
