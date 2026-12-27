import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
// The YAML parser and the UUID function electron-builder itself uses.
const { load } = createRequire(require.resolve('app-builder-lib/package.json'))('js-yaml') as { load(text: string): unknown }
const { UUID } = createRequire(require.resolve('app-builder-lib/package.json'))('builder-util-runtime') as {
  UUID: { v5(name: string, namespace: Buffer): string; parse(uuid: string): Buffer }
}
const { requiredFiles, writeChecksums, parseChecksums } = require('../scripts/release-checksums.cjs') as {
  requiredFiles(version: string): string[]
  writeChecksums(directory: string, version: string, options?: { complete?: boolean }): Promise<string>
  parseChecksums(text: string): Map<string, string>
}
const { packageIdentifier, productCode, writeManifests } = require('../scripts/winget-manifest.cjs') as {
  packageIdentifier: string
  productCode: string
  writeManifests(directory: string, output: string, version: string): Promise<string[]>
}

const version = '9.8.7'
const linuxFiles = [`Git-Manager-${version}-linux-amd64.deb`, `Git-Manager-${version}-linux-x86_64.AppImage`]
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

let directory: string
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'gitmanager-release-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

/** Each file's content is its name. */
async function addFiles(files: string[]): Promise<void> {
  await Promise.all(files.map((file) => writeFile(join(directory, file), file)))
}

describe('SHA256SUMS.txt', () => {
  it('lists every installer in the format of sha256sum, and nothing else', async () => {
    const required = requiredFiles(version)
    await addFiles([...required, ...linuxFiles, 'latest-linux.yml', `${required[0]}.blockmap`, 'Git-Manager-9.8.6-win-x64.exe'])
    const text = await writeChecksums(directory, version, { complete: true })
    const installers = [...required.filter((file) => !file.endsWith('.yml')), ...linuxFiles].sort()
    expect(text).toBe(installers.map((file) => `${sha256(file)}  ${file}\n`).join(''))
    expect(await readFile(join(directory, 'SHA256SUMS.txt'), 'utf8')).toBe(text)
    expect([...parseChecksums(text).keys()]).toEqual(installers)
  })

  it('needs every Windows and macOS file of a release, but not the Linux ones', async () => {
    const required = requiredFiles(version)
    await addFiles(required)
    await expect(writeChecksums(directory, version, { complete: true })).resolves.toContain('mac-x64.dmg')
    for (const file of required) {
      await rm(join(directory, file))
      await expect(writeChecksums(directory, version, { complete: true })).rejects.toThrow(`Missing release files: ${file}`)
      await addFiles([file])
    }
  })

  it('takes the files of one platform from a local build, but not an empty folder', async () => {
    await expect(writeChecksums(directory, version)).rejects.toThrow('No installers')
    await addFiles(linuxFiles)
    await expect(writeChecksums(directory, version)).resolves.toContain('linux-amd64.deb')
  })

  it('refuses a damaged checksum file', () => {
    expect(() => parseChecksums('abc  file.exe\n')).toThrow('Not a checksum line')
  })
})

it('electron-builder.yml builds the files a release must have', async () => {
  interface Target { target: string; arch: string[] }
  const config = load(await readFile(resolve('electron-builder.yml'), 'utf8')) as {
    artifactName: string
    win: { target: Target[] }
    mac: { target: Target[] }
  }
  expect(config.artifactName).toBe('Git-Manager-${version}-${os}-${arch}.${ext}')
  const names = (os: string, targets: Target[], ext: (target: string) => string): string[] =>
    targets.flatMap(({ target, arch }) => arch.map((name) => `Git-Manager-${version}-${os}-${name}.${ext(target)}`))
  const built = [
    ...names('win', config.win.target, () => 'exe'),
    // NSIS also makes one installer with every architecture.
    `Git-Manager-${version}-win.exe`,
    ...names('mac', config.mac.target, (target) => target)
  ]
  expect(built.sort()).toEqual(requiredFiles(version).filter((file) => !file.endsWith('.yml')).sort())
})

describe('winget manifest', () => {
  const read = async (output: string, suffix: string): Promise<Record<string, unknown>> =>
    load(await readFile(join(output, `${packageIdentifier}${suffix}.yaml`), 'utf8')) as Record<string, unknown>

  it('describes both installers with the checksums of the release', async () => {
    await addFiles(requiredFiles(version))
    await writeChecksums(directory, version)
    const output = join(directory, 'winget')
    expect(await writeManifests(directory, output, version)).toHaveLength(3)

    const common = { PackageIdentifier: packageIdentifier, PackageVersion: version, ManifestVersion: '1.28.0' }
    expect(await read(output, '')).toEqual({ ...common, DefaultLocale: 'en-US', ManifestType: 'version' })
    expect(await read(output, '.locale.en-US')).toMatchObject({ ...common, PackageLocale: 'en-US', ManifestType: 'defaultLocale' })
    const installer = await read(output, '.installer')
    expect(installer).toMatchObject({ ...common, InstallerType: 'nullsoft', ManifestType: 'installer' })
    const entry = (architecture: string): Record<string, unknown> => ({
      Architecture: architecture,
      InstallerUrl: `https://github.com/Maks417/GitManager/releases/download/v${version}/Git-Manager-${version}-win-${architecture}.exe`,
      InstallerSha256: sha256(`Git-Manager-${version}-win-${architecture}.exe`).toUpperCase()
    })
    const user = { Scope: 'user', InstallerSwitches: { Custom: '/currentuser' } }
    const machine = { Scope: 'machine', InstallerSwitches: { Custom: '/allusers' }, ElevationRequirement: 'elevationRequired' }
    expect(installer.Installers).toEqual([
      { ...entry('x64'), ...user },
      { ...entry('x64'), ...machine },
      { ...entry('arm64'), ...user },
      { ...entry('arm64'), ...machine }
    ])
  })

  it('fails without the checksum of an installer', async () => {
    await addFiles(linuxFiles)
    await writeChecksums(directory, version)
    await expect(writeManifests(directory, join(directory, 'winget'), version)).rejects.toThrow('win-x64.exe')
  })

  it('names the app as the installer registers it in Windows', async () => {
    const config = load(await readFile(resolve('electron-builder.yml'), 'utf8')) as { appId: string; productName: string }
    const { author } = JSON.parse(await readFile(resolve('package.json'), 'utf8')) as { author: string }
    // The namespace is fixed in electron-builder's NsisTarget.
    expect(productCode).toBe(UUID.v5(config.appId, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3')))
    await addFiles(requiredFiles(version))
    await writeChecksums(directory, version)
    await writeManifests(directory, directory, version)
    expect(await read(directory, '.locale.en-US')).toMatchObject({ Publisher: author, PackageName: config.productName })
  })
})

it('the website finds each download among the files of a release', async () => {
  const page = await readFile(resolve('site/index.html'), 'utf8')
  const block = /const PATTERNS = \{([^}]*)\}/.exec(page)?.[1] ?? ''
  const patterns = [...block.matchAll(/'([\w-]+)': \/(.+)\/,?$/gm)].map(([, key, source]) => [key, new RegExp(source ?? '')] as const)
  const files = [...requiredFiles(version), ...linuxFiles, 'latest-linux.yml', 'SHA256SUMS.txt']
  const assets = files.flatMap((file) => (/\.(?:exe|dmg|zip)$/.test(file) ? [file, `${file}.blockmap`] : [file]))
  const found = Object.fromEntries(patterns.map(([key, pattern]) => [key, assets.filter((name) => pattern.test(name))]))
  const name = (build: string): string[] => [`Git-Manager-${version}-${build}`]
  expect(found).toEqual({
    'win-x64': name('win-x64.exe'),
    'win-arm64': name('win-arm64.exe'),
    'mac-arm64': name('mac-arm64.dmg'),
    'mac-arm64-zip': name('mac-arm64.zip'),
    'mac-x64': name('mac-x64.dmg'),
    'mac-x64-zip': name('mac-x64.zip'),
    'linux-appimage': name('linux-x86_64.AppImage'),
    'linux-deb': name('linux-amd64.deb')
  })
  const links = [...page.matchAll(/data-asset="([\w-]+)"/g)].map(([, key]) => key)
  expect(links.sort()).toEqual(Object.keys(found).sort())
})
