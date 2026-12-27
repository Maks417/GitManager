import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import ts from 'typescript'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { IpcChannels, MenuChannels } from '../src/shared/ipc'

/** What a preload method did when it was called: the channel, and the arguments it passed on. */
interface Recorded {
  via: 'invoke' | 'send' | 'on' | 'off'
  channel: string
  args: unknown[]
}
type Method = (...args: unknown[]) => unknown

const electron = vi.hoisted(() => {
  const exposed: Record<string, unknown> = {}
  return {
    handlers: new Map<string, 'handle' | 'on'>(),
    exposed,
    recorded: [] as { via: string; channel: string; args: unknown[] }[],
    menuIds: new Set<string>()
  }
})
vi.mock('electron', () => {
  const register = (kind: 'handle' | 'on') => (channel: string) => {
    if (electron.handlers.has(channel)) throw new Error(`Two handlers for ${channel}`)
    electron.handlers.set(channel, kind)
  }
  const record = (via: string) => (channel: string, ...args: unknown[]) => void electron.recorded.push({ via, channel, args })
  interface Item { id?: string; submenu?: Item[] }
  const collect = (items: Item[]): void => {
    for (const item of items) {
      if (item.id) electron.menuIds.add(item.id)
      if (Array.isArray(item.submenu)) collect(item.submenu)
    }
  }
  return {
    app: { name: 'Git Manager', getPath: () => '', getAppPath: () => '', getVersion: () => '1.0.0' },
    safeStorage: {},
    BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
    Menu: { buildFromTemplate: collect, setApplicationMenu: () => undefined, getApplicationMenu: () => null },
    dialog: {},
    shell: {},
    ipcMain: { handle: register('handle'), on: register('on') },
    contextBridge: { exposeInMainWorld: (name: string, value: unknown) => void (electron.exposed[name] = value) },
    ipcRenderer: { invoke: record('invoke'), send: record('send'), on: record('on'), removeListener: record('off') },
    webUtils: { getPathForFile: (file: unknown) => file }
  }
})
vi.mock('../src/main/updater', () => ({ subscribeUpdateStatus: () => undefined }))
vi.mock('../src/main/quit', () => ({ quitGuard: {} }))

/** Every channel as `group.name`, the way channels.ts, the preload and the API type all name it. */
const channels = Object.entries(IpcChannels).flatMap(([group, names]) =>
  Object.entries(names).map(([name, channel]): { key: string; group: string; name: string; channel: string } => ({
    key: `${group}.${name}`,
    group,
    name,
    channel
  }))
)
/** Main → window: named `onSomething`. All others go from the window to main. */
const isEvent = (name: string): boolean => /^on[A-Z]/.test(name)
const events = channels.filter(({ name }) => isEvent(name))
const requests = channels.filter(({ name }) => !isEvent(name))

const parseSource = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node)
  ts.forEachChild(node, (child) => walk(child, visit))
}

/** `git.stage` for the expression `IpcChannels.git.stage`. */
function channelKey(node: ts.Node | undefined): string | null {
  return /^IpcChannels\.(\w+\.\w+)$/.exec(node?.getText() ?? '')?.[1] ?? null
}

/** The parameter names of every method the API type declares, by `group.name`. */
function declaredMethods(): Map<string, string[]> {
  const declared = new Map<string, string[]>()
  const api = parseSource(resolve('src/shared/ipc/api.ts')).statements.find(
    (s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === 'GitManagerApi'
  )
  for (const group of api?.members ?? []) {
    if (!ts.isPropertySignature(group) || !group.type || !ts.isTypeLiteralNode(group.type)) continue
    for (const method of group.type.members) {
      const type = ts.isPropertySignature(method) ? method.type : method
      if (!type || !(ts.isFunctionTypeNode(type) || ts.isMethodSignature(type))) continue
      declared.set(
        `${group.name.getText()}.${method.name?.getText()}`,
        type.parameters.map((p) => p.name.getText())
      )
    }
  }
  return declared
}

type Fn = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration

/** Checks of the handler sources: what arrives from the window is parsed before anything else sees it. */
function argumentProblems(fn: Fn, index: number, file: ts.SourceFile): string[] {
  const param = fn.parameters[index]!
  const name = param.name.getText()
  if (param.type?.kind !== ts.SyntaxKind.UnknownKeyword) return [`\`${name}\` must be typed unknown until it is parsed`]
  const problems: string[] = []
  let used = false
  if (fn.body) {
    walk(fn.body, (node) => {
      if (!ts.isIdentifier(node) || node.text !== name) return
      const { parent } = node
      // A property that happens to have the same name.
      if (ts.isPropertyAccessExpression(parent) && parent.name === node) return
      if (ts.isPropertyAssignment(parent) && parent.name === node) return
      used = true
      if (ts.isBinaryExpression(parent) && /^[!=]==$/.test(parent.operatorToken.getText())) return
      if (ts.isCallExpression(parent) && parent.expression !== node) {
        const callee = parent.expression
        // A zod schema, or one of the parse… helpers of parse.ts and known-repo.ts.
        if (ts.isPropertyAccessExpression(callee) && /^(safeP|p)arse$/.test(callee.name.text)) return
        if (ts.isIdentifier(callee)) {
          if (/^parse[A-Z]/.test(callee.text)) return
          // A helper of the same file has to do the same with its parameter.
          const helper = file.statements.find(
            (s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === callee.text
          )
          if (helper) {
            problems.push(...argumentProblems(helper, parent.arguments.indexOf(node), file))
            return
          }
        }
      }
      problems.push(`\`${name}\` is used without being parsed: ${parent.getText().split('\n')[0]}`)
    })
  }
  return used ? problems : [`\`${name}\` is never read`]
}

describe('IPC contract', () => {
  const declared = declaredMethods()
  /** Handlers as written in src/main/ipc, by channel key. */
  const handlerSources = new Map<string, { fn: Fn; file: ts.SourceFile }>()
  /** Channels main sends on, by channel key. */
  const sent = new Set<string>()
  let api: Record<string, Record<string, Method>>
  let menuApi: { on: (event: string, callback: () => void) => () => void }

  const method = (group: string, name: string): Method => {
    const found = api[group]?.[name]
    if (!found) throw new Error(`${group}.${name} is missing from src/preload/index.ts`)
    return found
  }
  const record = (run: () => unknown): Recorded[] => {
    electron.recorded.length = 0
    run()
    return [...electron.recorded] as Recorded[]
  }

  beforeAll(async () => {
    const main = resolve('src/main')
    for (const entry of readdirSync(main, { recursive: true, encoding: 'utf8' })) {
      if (!entry.endsWith('.ts')) continue
      const file = parseSource(join(main, entry))
      walk(file, (node) => {
        if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return
        const key = channelKey(node.arguments[0])
        if (!key) return
        if (node.expression.name.text === 'send') sent.add(key)
        const fn = node.arguments[1]
        if (/^ipcMain\.(handle|on)$/.test(node.expression.getText()) && fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
          handlerSources.set(key, { fn, file })
        }
      })
    }
    const { registerIpcHandlers } = await import('../src/main/ipc')
    registerIpcHandlers()
    const { buildAppMenu } = await import('../src/main/menu')
    buildAppMenu()
    await import('../src/preload/index')
    api = electron.exposed.gitManager as typeof api
    menuApi = electron.exposed.gitManagerMenu as typeof menuApi
  }, 60_000)

  it('has the same methods in channels.ts, the API type and the preload', () => {
    const keys = channels.map(({ key }) => key)
    const exposed = Object.entries(api).flatMap(([group, methods]) => Object.keys(methods).map((name) => `${group}.${name}`))
    expect(keys.filter((key) => !declared.has(key)), 'channels missing from GitManagerApi (src/shared/ipc/api.ts)').toEqual([])
    expect(keys.filter((key) => !exposed.includes(key)), 'channels missing from src/preload/index.ts').toEqual([])
    expect([...declared.keys()].filter((key) => !keys.includes(key)), 'methods of GitManagerApi without a channel').toEqual([])
    expect(exposed.filter((key) => !keys.includes(key)), 'preload methods without a channel').toEqual([])
  })

  it('uses every channel name once', () => {
    const names = [...channels.map(({ channel }) => channel), ...Object.values(MenuChannels)]
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([])
  })

  it('handles every request in main, and nothing that is not a channel', () => {
    expect(
      requests.filter(({ channel }) => !electron.handlers.has(channel)).map(({ key }) => key),
      'channels without a handler in src/main/ipc'
    ).toEqual([])
    const known = new Set(requests.map(({ channel }) => channel))
    expect([...electron.handlers.keys()].filter((channel) => !known.has(channel)), 'handlers of unknown channels').toEqual([])
  })

  it('sends every event from main', () => {
    expect(events.filter(({ key }) => !sent.has(key)).map(({ key }) => key), 'events that src/main never sends').toEqual([])
  })

  it.each(requests)('$key: the preload passes every argument on, the way main listens', ({ key, group, name, channel }) => {
    const args = (declared.get(key) ?? []).map((param) => `<${param}>`)
    // A handler registered with `handle` answers `invoke`; one registered with `on` only hears `send`.
    const via = electron.handlers.get(channel) === 'on' ? 'send' : 'invoke'
    expect(record(() => method(group, name)(...args)), `${key} in src/preload/index.ts`).toEqual([{ via, channel, args }])
  })

  it.each(events)('$key: the preload subscribes and unsubscribes', ({ key, group, name, channel }) => {
    const callback = vi.fn()
    let off: unknown
    const [subscribed, ...rest] = record(() => (off = method(group, name)(callback)))
    expect(subscribed, `${key} in src/preload/index.ts`).toMatchObject({ via: 'on', channel })
    expect(rest).toEqual([])
    const listener = subscribed!.args[0] as Method
    listener({ sender: 'the IPC event, not for the page' }, 'payload')
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback.mock.calls[0]).not.toContainEqual({ sender: 'the IPC event, not for the page' })
    expect(record(off as () => void)).toEqual([{ via: 'off', channel, args: [listener] }])
  })

  it.each(requests)('$key: main parses every argument', ({ key }) => {
    const source = handlerSources.get(key)
    if (!source) throw new Error(`${key}: no ipcMain.handle(IpcChannels.${key}, (event, …) => …) in src/main/ipc`)
    const { fn, file } = source
    const params = fn.parameters.slice(1).map((param) => param.name.getText())
    expect(params.length, `${key}: the handler takes (${params.join(', ')}), GitManagerApi declares (${(declared.get(key) ?? []).join(', ')})`)
      .toBe((declared.get(key) ?? []).length)
    const problems = params.flatMap((_, index) => argumentProblems(fn, index + 1, file))
    expect(problems.join('\n'), `${key}: arguments from the window`).toBe('')
  })

  it.each(Object.entries(MenuChannels))('menu %s: has a menu item, and the preload lets the page listen', (name, channel) => {
    expect(electron.menuIds.has(channel), `MenuChannels.${name} has no item in src/main/menu.ts`).toBe(true)
    const callback = vi.fn()
    let off: (() => void) | undefined
    const [subscribed] = record(() => (off = menuApi.on(channel, callback)))
    expect(subscribed, `MenuChannels.${name} in src/preload/index.ts`).toMatchObject({ via: 'on', channel })
    ;(subscribed!.args[0] as Method)({}, 'payload')
    expect(callback.mock.calls).toEqual([[]])
    expect(record(() => off?.())).toMatchObject([{ via: 'off', channel }])
  })

  it('lets the page listen to menu channels only', () => {
    expect(() => menuApi.on(IpcChannels.git.onProgress, () => undefined)).toThrow('Unknown menu channel')
  })
})
