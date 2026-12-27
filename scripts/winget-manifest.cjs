// Writes the three winget manifest files of the current version, from the SHA256SUMS.txt of its release:
//   node scripts/winget-manifest.cjs release [output directory]
// It only writes files. Submitting them is a manual step, see docs/releases.md.
const fs = require('node:fs/promises')
const path = require('node:path')
const { checksumsName, parseChecksums } = require('./release-checksums.cjs')

/** A proposal: the owner decides before the first submission, and it cannot be changed easily afterwards. */
const packageIdentifier = 'Maks417.GitManager'

const manifestVersion = '1.28.0'
const locale = 'en-US'
const repository = 'https://github.com/Maks417/GitManager'

/**
 * The installer's key under Windows' "Uninstall", by which winget recognizes an installed copy. electron-builder
 * derives it from `appId`; tests/release-files.test.ts checks that it still matches.
 */
const productCode = '1f5bfab8-d0d6-597b-8509-f0e736d4b2dd'

const scopes = [
  { Scope: 'user', InstallerSwitches: { Custom: '/currentuser' } },
  // A silent installer does not ask for administrator rights itself, so winget has to.
  { Scope: 'machine', InstallerSwitches: { Custom: '/allusers' }, ElevationRequirement: 'elevationRequired' }
]

/** Manifest file name → content, before it is written as YAML. */
function buildManifests(version, sums) {
  const common = { PackageIdentifier: packageIdentifier, PackageVersion: version }
  const installers = ['x64', 'arm64'].flatMap((architecture) => {
    const file = `Git-Manager-${version}-win-${architecture}.exe`
    const sha256 = sums.get(file)
    if (!sha256) throw new Error(`${checksumsName} has no line for ${file}`)
    return scopes.map((scope) => ({
      Architecture: architecture,
      ...scope,
      InstallerUrl: `${repository}/releases/download/v${version}/${file}`,
      InstallerSha256: sha256.toUpperCase()
    }))
  })
  return {
    [`${packageIdentifier}.yaml`]: {
      schema: 'version',
      content: { ...common, DefaultLocale: locale }
    },
    [`${packageIdentifier}.installer.yaml`]: {
      schema: 'installer',
      content: {
        ...common,
        Platform: ['Windows.Desktop'],
        MinimumOSVersion: '10.0.0.0',
        // NSIS; winget knows its silent switch (/S).
        InstallerType: 'nullsoft',
        InstallModes: ['interactive', 'silent', 'silentWithProgress'],
        UpgradeBehavior: 'install',
        ProductCode: productCode,
        Installers: installers
      }
    },
    [`${packageIdentifier}.locale.${locale}.yaml`]: {
      schema: 'defaultLocale',
      content: {
        ...common,
        PackageLocale: locale,
        // As the installer registers it (`author` in package.json); winget compares the two.
        Publisher: 'GitManager',
        PublisherUrl: 'https://github.com/Maks417',
        PublisherSupportUrl: `${repository}/issues`,
        PrivacyUrl: `${repository}/blob/HEAD/docs/privacy.md`,
        PackageName: 'Git Manager',
        PackageUrl: repository,
        License: 'MIT',
        LicenseUrl: `${repository}/blob/HEAD/LICENSE`,
        ShortDescription: 'Desktop Git client built around the commit graph.',
        Tags: ['git', 'git-client', 'git-gui', 'version-control'],
        ReleaseNotesUrl: `${repository}/releases/tag/v${version}`
      }
    }
  }
}

/** A mapping as lines of block YAML. Strings are quoted as JSON, which YAML reads the same way. */
function yamlLines(mapping) {
  return Object.entries(mapping).flatMap(([key, value]) => {
    if (typeof value === 'string') return [`${key}: ${JSON.stringify(value)}`]
    if (!Array.isArray(value)) return [`${key}:`, ...yamlLines(value).map((line) => `  ${line}`)]
    const items = value.map((item) => (typeof item === 'string' ? [JSON.stringify(item)] : yamlLines(item)))
    return [`${key}:`, ...items.flatMap((lines) => lines.map((line, index) => `${index === 0 ? '- ' : '  '}${line}`))]
  })
}

function manifestText({ schema, content }) {
  const url = `https://aka.ms/winget-manifest.${schema}.${manifestVersion}.schema.json`
  const lines = yamlLines({ ...content, ManifestType: schema, ManifestVersion: manifestVersion })
  return `# yaml-language-server: $schema=${url}\n${lines.join('\n')}\n`
}

async function writeManifests(directory, output, version) {
  const sums = parseChecksums(await fs.readFile(path.join(directory, checksumsName), 'utf8'))
  const manifests = buildManifests(version, sums)
  await fs.mkdir(output, { recursive: true })
  for (const [name, manifest] of Object.entries(manifests)) await fs.writeFile(path.join(output, name), manifestText(manifest))
  return Object.keys(manifests)
}

module.exports = { packageIdentifier, productCode, buildManifests, manifestText, writeManifests }

if (require.main === module) {
  const directory = process.argv[2] ?? 'release'
  const { version } = require('../package.json')
  const output = process.argv[3] ?? path.join(directory, 'winget', packageIdentifier, version)
  writeManifests(directory, output, version).then(
    (names) => console.log(`${output}\n${names.join('\n')}`),
    (error) => {
      console.error(error.message)
      process.exitCode = 1
    }
  )
}
