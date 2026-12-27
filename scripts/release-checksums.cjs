// Writes SHA256SUMS.txt for the installers of the current version, in the format of `sha256sum`:
//   node scripts/release-checksums.cjs release [--complete]
// `--complete` fails when a file that every release must have is missing. The release workflow uses it; a local
// build has the files of one platform only.
const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')
const { pipeline } = require('node:stream/promises')

const checksumsName = 'SHA256SUMS.txt'
const installer = /\.(?:exe|dmg|zip|AppImage|deb)$/

/** File names every release has. Linux is optional in the workflow, so its files are not here. */
function requiredFiles(version) {
  const builds = ['win.exe', 'win-x64.exe', 'win-arm64.exe', 'mac-arm64.dmg', 'mac-arm64.zip', 'mac-x64.dmg', 'mac-x64.zip']
  return [...builds.map((build) => `Git-Manager-${version}-${build}`), 'latest.yml', 'latest-mac.yml']
}

/** The installers of this version; `release/` can also hold older local builds. */
function installersOf(files, version) {
  return files.filter((file) => file.startsWith(`Git-Manager-${version}-`) && installer.test(file)).sort()
}

async function sha256(file) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

async function writeChecksums(directory, version, { complete = false } = {}) {
  const files = await fs.readdir(directory)
  if (complete) {
    const missing = requiredFiles(version).filter((file) => !files.includes(file))
    if (missing.length > 0) throw new Error(`Missing release files: ${missing.join(', ')}`)
  }
  const installers = installersOf(files, version)
  if (installers.length === 0) throw new Error(`No installers of version ${version} in ${directory}`)
  let text = ''
  // Two spaces and LF: `sha256sum -c` takes a CR as part of the file name.
  for (const file of installers) text += `${await sha256(path.join(directory, file))}  ${file}\n`
  await fs.writeFile(path.join(directory, checksumsName), text)
  return text
}

/** File name → SHA-256. */
function parseChecksums(text) {
  const sums = new Map()
  for (const line of text.split('\n').filter(Boolean)) {
    const match = /^([0-9a-f]{64}) [ *](\S+)$/.exec(line)
    if (!match) throw new Error(`Not a checksum line: ${line}`)
    sums.set(match[2], match[1])
  }
  return sums
}

module.exports = { checksumsName, requiredFiles, writeChecksums, parseChecksums }

if (require.main === module) {
  const args = process.argv.slice(2)
  const directory = args.find((arg) => !arg.startsWith('--')) ?? 'release'
  writeChecksums(directory, require('../package.json').version, { complete: args.includes('--complete') }).then(
    (text) => console.log(text.trimEnd()),
    (error) => {
      console.error(error.message)
      process.exitCode = 1
    }
  )
}
