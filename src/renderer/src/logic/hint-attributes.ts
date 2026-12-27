export interface HintAttributes {
  title?: string
  'data-hint'?: string
  'aria-description'?: string
}

/**
 * Attributes for a control with the app's own tooltip (`.has-hint`, drawn from `data-hint`).
 *
 * The browser's tooltip must not show as well: an empty `title` turns it off, also the one of a list row around
 * the control. The app's tooltip never shows on a disabled control, so there the browser's explains it.
 * `name` is the control's accessible name; a hint that says more is given to assistive technology too.
 */
export function hintAttributes(hint: string | undefined, disabled = false, name?: string): HintAttributes {
  if (!hint) return {}
  return {
    title: disabled ? hint : '',
    'data-hint': hint,
    'aria-description': hint === name ? undefined : hint
  }
}
