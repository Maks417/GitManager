import type React from 'react'
import { hintAttributes } from '../../logic/hint-attributes'

interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  label: string
  /** Focus/hover hint; defaults to `label`. */
  hint?: string
}

export function IconButton({
  label,
  hint,
  className = '',
  type = 'button',
  children,
  ...rest
}: IconButtonProps): React.JSX.Element {
  return (
    <button
      type={type}
      aria-label={label}
      {...hintAttributes(hint ?? label, rest.disabled, label)}
      className={['icon-btn', 'has-hint', className].filter(Boolean).join(' ')}
      {...rest}
    >
      {children}
    </button>
  )
}
