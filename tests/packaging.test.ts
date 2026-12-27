import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

interface BuilderConfig {
  asar?: boolean
  disableAsarIntegrity?: boolean
  electronFuses?: Record<string, boolean>
}

const require = createRequire(import.meta.url)
// electron-builder's own YAML parser, so the test reads the file as the build does.
const { load } = createRequire(require.resolve('app-builder-lib/package.json'))('js-yaml') as { load(text: string): unknown }
const { encodeManifest, filesUnder, thirdPartyNotices, verifyFuses } = require('../scripts/after-pack.cjs') as {
  encodeManifest(files: string[]): Buffer
  filesUnder(directory: string): Promise<string[]>
  thirdPartyNotices(projectDir: string): Promise<string>
  verifyFuses(config: BuilderConfig): void
}
const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))) })

describe('Windows compression manifest', () => {
  it('contains exact relative Unicode filenames in UTF-16LE for the NSIS reader', () => {
    const encoded = encodeManifest(['resources/app.asar', 'Git Manager.exe', 'locales/日本語.pak', 'resources/app.asar'])
    expect(encoded.toString('utf16le')).toBe('Git Manager.exe\r\nlocales\\日本語.pak\r\nresources\\app.asar\r\n')
    expect(encoded.subarray(0, 2)).toEqual(Buffer.from('G', 'utf16le'))
  })

  it.each(['../outside', 'resources/../../outside', '/absolute', 'C:\\outside', 'file:stream', 'resources/*.pak', 'a?b', 'a"b', 'a\nb', './file', 'a//b'])('rejects unsafe path %j', (file) => {
    expect(() => encodeManifest([file])).toThrow('Unsafe compression manifest path')
  })

  it('rejects paths the NSIS reader could truncate', () => {
    expect(() => encodeManifest(['a'.repeat(501)])).toThrow('too long')
  })

  it('lists only files in the staged application, including nested resources', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gitmanager-packaging-'))
    directories.push(directory)
    await mkdir(join(directory, 'resources'))
    await writeFile(join(directory, 'Git Manager.exe'), 'binary')
    await writeFile(join(directory, 'resources/app.asar'), 'archive')
    expect(await filesUnder(directory)).toEqual(['Git Manager.exe', 'resources/app.asar'])
  })

  it('rejects a junction instead of following it into another directory', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gitmanager-packaging-'))
    directories.push(directory)
    await mkdir(join(directory, 'staged'))
    await mkdir(join(directory, 'outside'))
    await writeFile(join(directory, 'outside', 'user-data'), 'untouched')
    await symlink(join(directory, 'outside'), join(directory, 'staged', 'resources'), 'junction')
    await expect(filesUnder(join(directory, 'staged'))).rejects.toThrow('Unexpected link')
  })
})

describe('Electron fuses', () => {
  const readConfig = async (): Promise<BuilderConfig> => load(await readFile(resolve('electron-builder.yml'), 'utf8')) as BuilderConfig

  it('are configured in electron-builder.yml as the build requires', async () => {
    const config = await readConfig()
    expect(() => verifyFuses(config)).not.toThrow()
    expect(config.electronFuses).toEqual({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      onlyLoadAppFromAsar: true,
      enableEmbeddedAsarIntegrityValidation: true,
      enableCookieEncryption: true,
      grantFileProtocolExtraPrivileges: true
    })
  })

  it('fail the build when missing, changed or without the asar hash', async () => {
    const config = await readConfig()
    expect(() => verifyFuses({ ...config, electronFuses: undefined })).toThrow('electronFuses.runAsNode must be false')
    for (const [name, value] of Object.entries(config.electronFuses ?? {})) {
      const electronFuses = { ...config.electronFuses, [name]: !value }
      expect(() => verifyFuses({ ...config, electronFuses })).toThrow(`electronFuses.${name} must be ${value}`)
    }
    expect(() => verifyFuses({ ...config, disableAsarIntegrity: true })).toThrow('integrity fuse')
    expect(() => verifyFuses({ ...config, asar: false })).toThrow('integrity fuse')
  })
})

it('keeps complete license notices for backend and renderer dependencies', async () => {
  const notices = await thirdPartyNotices(resolve('.'))
  for (const name of ['electron-updater', 'zod', 'react-dom', 'monaco-editor', 'lucide-react', '@fontsource/ibm-plex-sans', '@fontsource/ibm-plex-mono']) {
    expect(notices).toContain(`${name}@`)
  }
  expect(notices).toContain('SIL OPEN FONT LICENSE')
  expect(notices).toContain('Permission is hereby granted')
})
