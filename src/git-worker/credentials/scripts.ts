/**
 * The small programs Git and SSH start to ask a question (GIT_ASKPASS, SSH_ASKPASS). They pass the question to the app
 * and print its answer. Shell scripts, because the packaged app cannot run as Node (Electron fuses), Electron prints
 * an empty line on Windows before any of the app's code runs, and Git comes with a shell on Windows too.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { AskpassSource } from './classify'

/** Where the app listens: a folder with named pipes on macOS and Linux, a port of 127.0.0.1 on Windows. */
export const CHANNEL_VAR = 'GIT_MANAGER_ASKPASS_CHANNEL'
export const SECRET_VAR = 'GIT_MANAGER_ASKPASS_SECRET'
/** Process the script waits for, on macOS and Linux. */
export const PID_VAR = 'GIT_MANAGER_ASKPASS_PID'

/** Fields of a request, each ended by a NUL: secret, who asks, working folder, question. */
export const REQUEST_FIELDS = 4

const HEADER = `#!/bin/sh
# Written by Git Manager. Passes a question from Git or SSH to the running app and prints the answer.
# With "none", SSH only says that a security key waits to be touched.
[ "$SSH_ASKPASS_PROMPT" = none ] && exit 0
[ -n "$${CHANNEL_VAR}" ] || exit 1
`

const sendRequest = (source: AskpassSource, folder: string): string =>
  `printf '%s\\0%s\\0%s\\0%s\\0' "$${SECRET_VAR}" ${source} "${folder}" "$1"`

/** Git for Windows: its sh is Bash, which connects to a port by itself. It cannot open Windows' named pipes. */
export function windowsAskpassScript(source: AskpassSource): string {
  return `${HEADER}exec 3<>"/dev/tcp/127.0.0.1/$${CHANNEL_VAR}" || exit 1
${sendRequest(source, '$(pwd -W)')} >&3
IFS= read -r answer <&3 || exit 1
printf '%s\\n' "$answer"
`
}

/**
 * macOS and Linux: any POSIX shell with mkfifo. The app keeps `requests` open while the operation runs; opening it
 * with `1<>` does not wait when the app is gone. The loop in the background ends a script whose app has died, or has
 * finished with the operation and removed the folder.
 */
export function posixAskpassScript(source: AskpassSource): string {
  return `${HEADER}umask 077
q="$${CHANNEL_VAR}/$$.q"
a="$${CHANNEL_VAR}/$$.a"
mkfifo "$q" "$a" || exit 1
( while [ -p "$a" ] && kill -0 "$${PID_VAR}"; do sleep 2; done; kill $$ ) </dev/null >/dev/null 2>&1 &
printf '%s\\n' $$ 1<>"$${CHANNEL_VAR}/requests"
${sendRequest(source, '$(pwd -P)')} >"$q"
IFS= read -r answer <"$a"
got=$?
kill $! 2>/dev/null
[ $got = 0 ] || exit 1
printf '%s\\n' "$answer"
`
}

export function askpassScript(platform: NodeJS.Platform, source: AskpassSource): string {
  return platform === 'win32' ? windowsAskpassScript(source) : posixAskpassScript(source)
}

/** Writes the two scripts into `dir` where they are missing or differ, and returns their paths. */
export function installAskpassScripts(
  dir: string,
  platform: NodeJS.Platform = process.platform
): Record<AskpassSource, string> {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const install = (source: AskpassSource): string => {
    const path = join(dir, `${source}-askpass.sh`)
    const script = askpassScript(platform, source)
    if (!existsSync(path) || readFileSync(path, 'utf8') !== script) {
      const next = `${path}.${process.pid}`
      writeFileSync(next, script)
      renameSync(next, path)
    }
    if (platform !== 'win32') chmodSync(path, 0o700)
    return path
  }
  return { git: install('git'), ssh: install('ssh') }
}
