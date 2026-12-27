import type { RepoCommandSetting } from '@shared/ipc'

/** Longer values are cut: the dialog shows what runs, not whole scripts. */
export const MAX_SETTING_CHARS = 300

/** Line breaks, control characters and direction marks, which could make a value look like something else. */
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu

function printable(text: string): string {
  const line = text.replace(UNPRINTABLE, ' ').trim()
  if (line.length <= MAX_SETTING_CHARS) return line
  return `${line.slice(0, MAX_SETTING_CHARS)}… (${line.length.toLocaleString()} characters)`
}

/** One `name = value` line per setting, with the submodule it belongs to. All are listed; the dialog scrolls. */
export function describeRepoSettings(settings: readonly RepoCommandSetting[]): string {
  return settings
    .map(({ key, value, submodule }) => {
      const line = `${printable(key)} = ${printable(value)}`
      return submodule === null ? line : `${line} (submodule ${printable(submodule)})`
    })
    .join('\n')
}
