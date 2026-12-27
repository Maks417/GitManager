export const IS_MAC = /Mac/i.test(navigator.userAgent)

export const SAVE_KEYS = IS_MAC ? '⌘S' : 'Ctrl+S'

/** How Alt is written in a tooltip. */
export const ALT_PREFIX = IS_MAC ? '⌥' : 'Alt+'
