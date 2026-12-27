import { shortcutText } from '@shared/shortcuts'

export const IS_MAC = /Mac/i.test(navigator.userAgent)

export const SAVE_KEYS = shortcutText('merge-save', IS_MAC)

/** How Alt is written in a tooltip. */
export const ALT_PREFIX = IS_MAC ? '⌥' : 'Alt+'
