import type React from 'react'

type Tone = 'danger' | 'warning' | 'info'

interface BannerProps {
  tone?: Tone
  children: React.ReactNode
  className?: string
}

/** A danger banner is read out when it appears. `ErrorText` inside one does that itself, without its buttons. */
export function Banner({
  tone = 'danger',
  children,
  className = ''
}: BannerProps): React.JSX.Element {
  const base = tone === 'danger' ? 'error-banner' : `banner ${tone}`
  return (
    <div
      className={[base, className].filter(Boolean).join(' ')}
      role={tone === 'danger' && typeof children === 'string' ? 'alert' : undefined}
    >
      {children}
    </div>
  )
}
