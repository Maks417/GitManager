import { EventEmitter } from 'events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExternalTool } from '../src/shared/ipc'

const fake = vi.hoisted(() => ({
  userData: '',
  picked: '',
  opened: [] as string[],
  spawned: [] as { file: string; args: string[]; options: Record<string, unknown> }[],
  spawnError: null as Error | null
}))
vi.mock('electron', () => ({
  app: { getPath: () => fake.userData },
  safeStorage: {},
  dialog: { showOpenDialog: async () => ({ canceled: !fake.picked, filePaths: fake.picked ? [fake.picked] : [] }) },
  shell: { openPath: async (path: string) => (fake.opened.push(path), '') }
}))
vi.mock('child_process', async (original) => ({
  ...(await original<typeof import('child_process')>()),
  spawn: (file: string, args: string[], options: Record<string, unknown>) => {
    fake.spawned.push({ file, args, options })
    const child = Object.assign(new EventEmitter(), { unref: () => undefined })
    queueMicrotask(() => (fake.spawnError ? child.emit('error', fake.spawnError) : (child.emit('spawn'), child.emit('exit', 0))))
    return child
  }
}))

describe('open in editor and terminal', () => {
  let root = ''
  let repo = ''
  let tools: typeof import('../src/main/open-external')
  let storage: typeof import('../src/main/storage')

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'gm-open-'))
    fake.userData = join(root, 'data')
    repo = join(root, "it's a répo")
    mkdirSync(fake.userData)
    mkdirSync(join(repo, 'sub'), { recursive: true })
    mkdirSync(join(repo, '.git'))
    for (const file of ['a b.txt', 'run.exe', join('.git', 'config')]) writeFileSync(join(repo, file), 'x')
    writeFileSync(join(root, 'outside.txt'), 'x')
    tools = await import('../src/main/open-external')
    storage = await import('../src/main/storage')
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  beforeEach(() => {
    storage.savePreferences({ externalEditor: null, externalTerminal: null })
    fake.opened.length = 0
    fake.spawned.length = 0
    fake.spawnError = null
    fake.picked = ''
  })

  it('uses the system default for a file when no editor is chosen, but never for what it might run', async () => {
    await tools.openInEditor(repo, 'a b.txt')
    expect(fake.opened).toEqual([join(repo, 'a b.txt')])
    await expect(tools.openInEditor(repo, 'run.exe')).rejects.toThrow(/might run it/)
    await expect(tools.openInEditor(repo, 'sub')).rejects.toThrow(/is a folder/)
    await expect(tools.openInEditor(repo, null)).rejects.toThrow(/No editor is chosen/)
    expect(fake.opened).toHaveLength(1)
    expect(fake.spawned).toEqual([])
  })

  it('refuses paths outside the repository, in .git and of files that are gone', async () => {
    await expect(tools.openInEditor(repo, '../outside.txt')).rejects.toThrow(/outside the repository/)
    await expect(tools.openInEditor(repo, join(root, 'outside.txt'))).rejects.toThrow(/Invalid repository path/)
    await expect(tools.openInEditor(repo, '.git/config')).rejects.toThrow(/\.git/)
    await expect(tools.openInEditor(repo, 'gone.txt')).rejects.toThrow(/not in the working tree/)
    await expect(tools.openInTerminal(join(root, 'gone'))).rejects.toThrow(/was not found/)
    // A junction needs no rights on Windows.
    symlinkSync(root, join(repo, 'link'), 'junction')
    await expect(tools.openInEditor(repo, 'link/outside.txt')).rejects.toThrow(/link to a place outside/)
    expect(fake.opened).toEqual([])
  })

  it('starts the chosen program without a shell, detached, with the path as one argument', async () => {
    storage.savePreferences({ externalEditor: process.execPath, externalTerminal: process.execPath })
    process.env.GIT_DIR = 'elsewhere'
    try {
      await tools.openInEditor(repo, 'a b.txt')
      await tools.openInEditor(repo, null)
      await tools.openInTerminal(repo)
    } finally {
      delete process.env.GIT_DIR
    }
    const [file, folder, terminal] = fake.spawned
    expect(file!.args.at(-1)).toBe(join(repo, 'a b.txt'))
    expect([file!.file, ...file!.args]).toContain(process.execPath)
    expect(folder!.args.at(-1)).toBe(repo)
    expect(terminal!.options.cwd).toBe(repo)
    for (const { options } of fake.spawned) {
      expect(options).toMatchObject({ detached: true, stdio: 'ignore', shell: false })
      expect(options.env).not.toHaveProperty('GIT_DIR')
    }
  })

  it('names the program that could not be started', async () => {
    storage.savePreferences({ externalEditor: process.execPath })
    fake.spawnError = new Error('spawn EPERM')
    await expect(tools.openInEditor(repo, 'a b.txt')).rejects.toThrow(/Could not start node.*spawn EPERM/)
    const gone = join(root, 'gone.exe')
    storage.savePreferences({ externalEditor: gone })
    await expect(tools.openInEditor(repo, 'a b.txt')).rejects.toThrow(/Could not start gone.*not found/)
    storage.savePreferences({ externalEditor: 'code' })
    await expect(tools.openInEditor(repo, 'a b.txt')).rejects.toThrow(/not the full path/)
  })

  it('lets the window save only programs that were found or picked', async () => {
    const own = join(repo, 'run.exe')
    expect(() => tools.assertToolsAllowed({ externalEditor: own })).toThrow(/Choose the editor/)
    expect(() => tools.assertToolsAllowed({ externalTerminal: own })).toThrow(/Choose the terminal/)
    for (const partial of [{ theme: 'dark' }, { externalEditor: null }, null, 'x']) tools.assertToolsAllowed(partial)

    expect(await tools.pickProgram(null, 'editor')).toBeNull()
    fake.picked = process.execPath
    const picked = (await tools.pickProgram(null, 'editor')) as ExternalTool
    expect(picked).toEqual({ name: 'node', path: process.execPath })
    tools.assertToolsAllowed({ externalEditor: picked.path })

    fake.picked = join(repo, 'a b.txt')
    await expect(tools.pickProgram(null, 'editor')).rejects.toThrow(/cannot be used/)
  })
})
