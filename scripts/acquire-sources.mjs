/**
 * @file Acquires unchanged, versioned NIST release schemas and records their provenance.
 * @description Network acquisition is a separate operation from offline generation.
 */
import { createHash } from 'node:crypto'
import { execFile as execFileCallback } from 'node:child_process'
import { access, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs, promisify } from 'node:util'

/** @section Acquisition constants @description Identifies the authoritative public repository and supported source locations. */
const ROOT = fileURLToPath(new URL('../', import.meta.url))
const REPOSITORY = 'https://github.com/usnistgov/OSCAL'
const RELEASES_API = 'https://api.github.com/repos/usnistgov/OSCAL/releases'
const COMPILER_PATHS = ['build/metaschema', 'build/metaschema-xslt']
const STABLE_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const execFile = promisify(execFileCallback)

/**
 * Computes a hexadecimal SHA-256 digest without changing the acquired bytes.
 * @param {Uint8Array} bytes Source bytes.
 * @returns {string} Lowercase hexadecimal digest.
 */
function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Compares stable strings independently of the machine's locale.
 * @param {string} left First string.
 * @param {string} right Second string.
 * @returns {number} Stable code-unit ordering.
 */
function compareStrings(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Runs Git against the explicitly supplied upstream clone without changing it.
 * @param {string} repository Local clone path.
 * @param {string[]} args Git arguments.
 * @returns {Promise<Buffer>} Exact standard-output bytes.
 */
async function git(repository, args) {
  const { stdout } = await execFile('git', ['-C', repository, ...args], {
    encoding: 'buffer',
    maxBuffer: 64 * 1024 * 1024
  })
  return stdout
}

/**
 * Distinguishes an absent output from a pre-existing file or directory.
 * @param {string} path Output path.
 * @returns {Promise<boolean>} Whether the path already exists.
 */
async function exists(path) {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

/**
 * Fetches one HTTPS resource with bounded retries and per-request timeouts.
 * @param {string} url Authoritative source URL.
 * @param {boolean} [api=false] Whether GitHub API response headers are required.
 * @returns {Promise<Buffer>} Unmodified response bytes.
 */
async function fetchBytes(url, api = false) {
  if (new URL(url).protocol !== 'https:') {
    throw new Error(`Acquisition requires HTTPS: ${url}`)
  }
  const headers = { 'User-Agent': 'oscal-typescript-source-acquisition' }
  if (api) {
    headers.Accept = 'application/vnd.github+json'
    headers['X-GitHub-Api-Version'] = '2022-11-28'
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
    }
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(60_000)
      })
      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500
        if (retryable && attempt < 2) {
          await response.body?.cancel()
          await new Promise((done) => setTimeout(done, 1000 * (attempt + 1)))
          continue
        }
        throw new Error(`HTTP ${response.status} acquiring ${url}`)
      }
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      if (attempt === 2 || error.message.startsWith('HTTP ')) throw error
      await new Promise((done) => setTimeout(done, 1000 * (attempt + 1)))
    }
  }
  throw new Error(`Unable to acquire ${url}`)
}

/**
 * Reads every published release page directly from GitHub's NIST release API.
 * @returns {Promise<object[]>} Complete release records at acquisition time.
 */
async function listReleases() {
  const releases = []
  for (let page = 1; ; page += 1) {
    const records = JSON.parse(await fetchBytes(`${RELEASES_API}?per_page=100&page=${page}`, true))
    if (!Array.isArray(records)) throw new Error('Invalid GitHub release list.')
    releases.push(...records)
    if (records.length < 100) return releases
  }
}

/**
 * Resolves public remote tags, preferring peeled commits for annotated tags.
 * @returns {Promise<Map<string, string>>} Stable mapping from tag to public commit.
 */
async function remoteTags() {
  const { stdout } = await execFile('git', ['ls-remote', '--tags', REPOSITORY], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024
  })
  const tags = new Map()
  const peeled = new Map()
  for (const line of stdout.trim().split('\n')) {
    const match = /^([a-f0-9]{40})\s+refs\/tags\/(.+?)(\^\{\})?$/.exec(line)
    if (!match) throw new Error(`Unexpected public tag record: ${line}`)
    ;(match[3] ? peeled : tags).set(match[2], match[1])
  }
  for (const [tag, commit] of peeled) tags.set(tag, commit)
  return tags
}

/**
 * Identifies the exact Metaschema compiler submodule recorded by an OSCAL commit.
 * @param {string} repository Local upstream clone.
 * @param {string} commit Verified OSCAL source commit.
 * @returns {Promise<{repository: string, commit: string, path: string}>} Associated compiler provenance.
 */
async function compilerIdentity(repository, commit) {
  const tree = (await git(repository, ['ls-tree', commit, ...COMPILER_PATHS]))
    .toString('utf8')
    .trim()
  const entries = tree.split('\n').filter(Boolean)
  if (entries.length !== 1) {
    throw new Error(`Expected one Metaschema compiler submodule at ${commit}.`)
  }
  const match = /^160000 commit ([a-f0-9]{40})\t(.+)$/.exec(entries[0])
  if (!match || !COMPILER_PATHS.includes(match[2])) {
    throw new Error(`Invalid Metaschema compiler submodule at ${commit}.`)
  }
  const config = (
    await git(repository, [
      'config',
      '--blob',
      `${commit}:.gitmodules`,
      '--get-regexp',
      '^submodule\\..*\\.path$'
    ])
  ).toString('utf8')
  const pathRecord = config.split('\n').find((line) => line.endsWith(` ${match[2]}`))
  if (!pathRecord) throw new Error(`Missing compiler configuration at ${commit}.`)
  const key = `${pathRecord.slice(0, pathRecord.indexOf(' ')).slice(0, -5)}.url`
  const url = (await git(repository, ['config', '--blob', `${commit}:.gitmodules`, '--get', key]))
    .toString('utf8')
    .trim()
  if (!/^https:\/\/github\.com\/usnistgov\/metaschema(?:-xslt)?(?:\.git)?$/.test(url)) {
    throw new Error(`Unexpected public Metaschema repository at ${commit}.`)
  }
  return {
    repository: url.replace(/\.git$/, ''),
    commit: match[1],
    path: match[2]
  }
}

/**
 * Looks up a published schema's historical Git copy when one exists.
 * @param {string} repository Local upstream clone.
 * @param {string} commit Verified OSCAL commit.
 * @param {string} assetName Published schema filename.
 * @returns {Promise<Buffer|null>} Pinned Git bytes, or null when that file is absent.
 */
async function schemaGitBytes(repository, commit, assetName) {
  const path = `json/schema/${assetName}`
  const tree = (await git(repository, ['ls-tree', commit, '--', path])).toString('utf8')
  if (!tree.trim()) return null
  if (!/^100644 blob [a-f0-9]{40}\t/.test(tree)) {
    throw new Error(`Unexpected schema Git object: ${commit}:${path}`)
  }
  return git(repository, ['show', `${commit}:${path}`])
}

/**
 * Writes exact source bytes into the temporary acquisition tree.
 * @param {string} staging Temporary root directory.
 * @param {string} path Relative locked output path.
 * @param {Buffer} bytes Unchanged upstream content.
 * @returns {Promise<void>} Completion after the new file is written exclusively.
 */
async function writeSource(staging, path, bytes) {
  const destination = resolve(staging, path)
  await mkdir(dirname(destination), { recursive: true })
  await writeFile(destination, bytes, { flag: 'wx' })
}

/**
 * Acquires one published release and validates every independently available digest.
 * @param {object} release GitHub's release record.
 * @param {string} repository Explicit upstream clone path.
 * @param {Map<string, string>} publicTags Public remote tag identities.
 * @param {string} staging Temporary acquisition root.
 * @returns {Promise<object>} Locked release provenance and schema inventory.
 */
async function acquireRelease(release, repository, publicTags, staging) {
  const tag = release.tag_name
  const commit = (await git(repository, ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`]))
    .toString('utf8')
    .trim()
  if (!/^[a-f0-9]{40}$/.test(commit) || publicTags.get(tag) !== commit) {
    throw new Error(`Local ${tag} does not match the public NIST tag commit.`)
  }
  const assets = release.assets.filter((asset) => asset.name.endsWith('_schema.json'))
  if (!assets.length) throw new Error(`Stable release ${tag} has no schema assets.`)
  const models = new Set()
  const schemas = []
  for (const asset of assets) {
    const match = /^oscal_([a-z][a-z0-9_-]*)_schema\.json$/.exec(asset.name)
    if (!match || models.has(match[1])) {
      throw new Error(`Invalid or duplicate schema asset in ${tag}: ${asset.name}`)
    }
    models.add(match[1])
    const url = `${REPOSITORY}/releases/download/${tag}/${asset.name}`
    if (asset.browser_download_url !== url) {
      throw new Error(`Unexpected release download URL for ${tag}/${asset.name}.`)
    }
    const bytes = await fetchBytes(url)
    const digest = sha256(bytes)
    const parsed = JSON.parse(bytes)
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
      throw new Error(`Release asset is not a JSON schema object: ${tag}/${asset.name}`)
    }
    const publishedSha256 = asset.digest ? /^sha256:([a-f0-9]{64})$/.exec(asset.digest)?.[1] : null
    if (asset.digest && !publishedSha256) {
      throw new Error(`Unsupported published digest for ${tag}/${asset.name}.`)
    }
    if (publishedSha256 && digest !== publishedSha256) {
      throw new Error(`Published digest mismatch for ${tag}/${asset.name}.`)
    }
    const gitBytes = await schemaGitBytes(repository, commit, asset.name)
    const gitSha256 = gitBytes ? sha256(gitBytes) : null
    if (gitSha256 && digest !== gitSha256) {
      throw new Error(`Pinned Git schema differs from release asset ${tag}/${asset.name}.`)
    }
    const path = `vendor/oscal/${tag}/${asset.name}`
    await writeSource(staging, path, bytes)
    schemas.push({
      model: match[1],
      assetName: asset.name,
      path,
      url,
      sha256: digest,
      verification: publishedSha256
        ? 'published-sha256'
        : gitSha256
          ? 'git-blob'
          : 'https-acquisition',
      publishedSha256: publishedSha256 ?? null,
      gitSha256
    })
  }
  schemas.sort((left, right) => compareStrings(left.model, right.model))
  const noticeBytes = await git(repository, ['show', `${commit}:LICENSE.md`])
  const noticePath = `vendor/oscal/${tag}/LICENSE.md`
  await writeSource(staging, noticePath, noticeBytes)
  return {
    tag,
    sourceCommit: commit,
    metaschema: await compilerIdentity(repository, commit),
    notice: {
      path: noticePath,
      url: `https://raw.githubusercontent.com/usnistgov/OSCAL/${commit}/LICENSE.md`,
      sha256: sha256(noticeBytes)
    },
    schemas
  }
}

/**
 * Acquires all stable published releases into a fresh lock and vendored source tree.
 * @param {{upstreamRepository: string, root?: string}} options Explicit public upstream clone and output root.
 * @returns {Promise<object>} Complete source lock after successful acquisition.
 */
export async function acquireSources({ upstreamRepository, root = ROOT }) {
  if (!upstreamRepository) throw new Error('--upstream-repository is required.')
  const repository = resolve(upstreamRepository)
  const origin = (await git(repository, ['remote', 'get-url', 'origin'])).toString('utf8').trim()
  if (origin.replace(/\.git$/, '') !== REPOSITORY) {
    throw new Error('The upstream clone must use the public NIST OSCAL HTTPS origin.')
  }
  const destinationRoot = resolve(root)
  const lockPath = resolve(destinationRoot, 'sources.lock.json')
  const vendorPath = resolve(destinationRoot, 'vendor/oscal')
  if ((await exists(lockPath)) || (await exists(vendorPath))) {
    throw new Error('Acquisition requires an absent sources.lock.json and vendor/oscal tree.')
  }
  await mkdir(destinationRoot, { recursive: true })
  const staging = await mkdtemp(resolve(destinationRoot, '.sources-acquisition-'))
  try {
    const [published, tags] = await Promise.all([listReleases(), remoteTags()])
    const excluded = []
    const selected = []
    const seen = new Set()
    for (const release of published) {
      const tag = release.tag_name
      if (typeof tag !== 'string' || seen.has(tag)) {
        throw new Error('Invalid or duplicate published release tag.')
      }
      seen.add(tag)
      const reason = release.draft
        ? 'draft'
        : release.prerelease
          ? 'prerelease'
          : !STABLE_TAG.test(tag)
            ? 'tag-is-not-stable-semver'
            : null
      if (reason) excluded.push({ tag, reason })
      else selected.push(release)
    }
    if (!selected.length) throw new Error('No stable published OSCAL releases found.')
    selected.sort((left, right) => {
      const a = STABLE_TAG.exec(left.tag_name).slice(1).map(BigInt)
      const b = STABLE_TAG.exec(right.tag_name).slice(1).map(BigInt)
      for (let index = 0; index < 3; index += 1) {
        if (a[index] !== b[index]) return a[index] > b[index] ? -1 : 1
      }
      return 0
    })
    excluded.sort((left, right) => compareStrings(left.tag, right.tag))
    const releases = []
    for (const release of selected) {
      const locked = await acquireRelease(release, repository, tags, staging)
      releases.push(locked)
      console.log(`Acquired ${locked.tag}: ${locked.schemas.length} schemas.`)
    }
    const lock = {
      version: '1',
      selection: 'stable-published-releases',
      repository: REPOSITORY,
      excluded,
      releases
    }
    await mkdir(dirname(vendorPath), { recursive: true })
    await rename(resolve(staging, 'vendor/oscal'), vendorPath)
    await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`, {
      flag: 'wx'
    })
    return lock
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

/**
 * Parses the explicit source-clone argument without depending on the working directory.
 * @param {string[]} args Command-line arguments.
 * @returns {{upstreamRepository: string}} Validated acquisition options.
 */
function cliOptions(args) {
  const { values } = parseArgs({
    args,
    options: {
      'upstream-repository': { type: 'string' },
      output: { type: 'string' }
    }
  })
  if (!values['upstream-repository']) {
    throw new Error(
      'Usage: node scripts/acquire-sources.mjs --upstream-repository /path/to/public/OSCAL [--output /new/source-pack]'
    )
  }
  return {
    upstreamRepository: values['upstream-repository'],
    root: values.output ? resolve(values.output) : ROOT
  }
}

/** @section CLI entry point @description Runs acquisition only when this module is invoked directly. */
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const lock = await acquireSources(cliOptions(process.argv.slice(2)))
    const count = lock.releases.reduce((total, release) => total + release.schemas.length, 0)
    console.log(
      `Locked ${count} schemas across ${lock.releases.length} stable releases; excluded ${lock.excluded.length} releases.`
    )
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
