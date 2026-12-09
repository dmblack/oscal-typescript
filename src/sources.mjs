/** @file Loads unchanged, hash-verified NIST sources independently of OSCAL Ops and online release discovery. */
import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

/** Stable published OSCAL source tags use complete semantic versions without prerelease suffixes. */
const RELEASE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u
/** Immutable upstream and content identities must be complete lowercase hexadecimal digests. */
const COMMIT = /^[0-9a-f]{40}$/u
/** Generated file and source receipt identities use SHA-256. */
const DIGEST = /^[0-9a-f]{64}$/u

/** @param {string | Uint8Array} bytes - Exact source bytes. @returns {string} Lowercase SHA-256 identity. */
export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** @param {string} left - First exact string. @param {string} right - Second exact string. @returns {number} Locale-independent code-unit order. */
export function compareStrings(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Sort generated metadata object keys without changing meaningful array ordering.
 * @param {unknown} value - JSON-compatible metadata, not arbitrary authored OSCAL content.
 * @returns {unknown} Canonical metadata projection.
 */
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const result = Object.create(null)
    for (const key of Object.keys(value).sort(compareStrings))
      result[key] = canonicalize(value[key])
    return result
  }
  return value
}

/** @param {unknown} value - Generated metadata. @returns {string} Stable JSON with LF termination. */
export function canonicalJson(value) {
  return `${JSON.stringify(canonicalize(value), null, 2)}\n`
}

/**
 * Resolve explicitly locked source files within one checkout, including symlink containment checks.
 * @param {string} root - Source checkout.
 * @param {string} path - POSIX-relative locked source path.
 * @returns {Promise<string>} Canonical contained source filename.
 */
async function containedSource(root, path) {
  if (
    typeof path !== 'string' ||
    !path ||
    path.includes('\\') ||
    isAbsolute(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error(`Invalid source path: ${String(path)}`)
  const canonicalRoot = await realpath(root)
  const canonicalPath = await realpath(resolve(canonicalRoot, path))
  const child = relative(canonicalRoot, canonicalPath)
  if (!child || isAbsolute(child) || child === '..' || child.startsWith(`..${sep}`))
    throw new Error(`Source path escapes its checkout: ${path}`)
  return canonicalPath
}

/**
 * Read each locked source exactly once, verify its digest and retain all UTF-8 bytes as text.
 * @param {string} root - Source checkout.
 * @param {{path: string, sha256: string}} source - Locked source identity.
 * @param {Set<string>} seen - Canonical source inventory for duplicate detection.
 * @returns {Promise<string>} Original UTF-8 source text, including any BOM.
 */
async function readVerifiedSource(root, source, seen) {
  if (!source || !DIGEST.test(source.sha256)) throw new Error('Missing source SHA-256.')
  const path = await containedSource(root, source.path)
  if (seen.has(path)) throw new Error(`Duplicate canonical source path: ${source.path}`)
  seen.add(path)
  const bytes = await readFile(path)
  if (sha256(bytes) !== source.sha256) throw new Error(`Source digest mismatch: ${source.path}`)
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
}

/**
 * Freeze every selected release and schema from a reviewed upstream lock without network discovery.
 * @param {{root: string, lockPath?: string}} options - Source checkout and reviewed lock location.
 * @returns {Promise<{lock: object, lockSha256: string, schemas: object[], notices: object[]}>} Verified in-memory generation inputs.
 */
export async function loadSources({ root, lockPath = 'sources.lock.json' }) {
  const lockBytes = await readFile(await containedSource(root, lockPath))
  const lock = JSON.parse(lockBytes.toString('utf8'))
  if (
    lock.version !== '1' ||
    lock.selection !== 'stable-published-releases' ||
    lock.repository !== 'https://github.com/usnistgov/OSCAL' ||
    !Array.isArray(lock.releases) ||
    !lock.releases.length ||
    !Array.isArray(lock.excluded)
  )
    throw new Error('Unsupported or incomplete upstream source lock.')
  const tags = new Set()
  const paths = new Set()
  const schemas = []
  const notices = []
  for (const release of lock.releases) {
    if (
      !RELEASE.test(release.tag) ||
      tags.has(release.tag) ||
      !COMMIT.test(release.sourceCommit) ||
      !COMMIT.test(release.metaschema?.commit) ||
      ![
        'https://github.com/usnistgov/metaschema',
        'https://github.com/usnistgov/metaschema-xslt'
      ].includes(release.metaschema?.repository) ||
      !['build/metaschema', 'build/metaschema-xslt'].includes(release.metaschema?.path) ||
      !Array.isArray(release.schemas) ||
      !release.schemas.length
    )
      throw new Error('Invalid, duplicate or incomplete locked release.')
    tags.add(release.tag)
    const prefix = `vendor/oscal/${release.tag}/`
    if (
      release.notice?.path !== `${prefix}LICENSE.md` ||
      release.notice.url !==
        `https://raw.githubusercontent.com/usnistgov/OSCAL/${release.sourceCommit}/LICENSE.md`
    )
      throw new Error(`Missing original upstream notice: ${release.tag}`)
    notices.push({ tag: release.tag, text: await readVerifiedSource(root, release.notice, paths) })
    const models = new Set()
    for (const schema of release.schemas) {
      if (
        !schema ||
        !/^[a-z][a-z0-9-]*$/u.test(schema.model) ||
        models.has(schema.model) ||
        schema.assetName !== `oscal_${schema.model}_schema.json` ||
        schema.path !== `${prefix}${schema.assetName}` ||
        schema.url !==
          `https://github.com/usnistgov/OSCAL/releases/download/${release.tag}/${schema.assetName}` ||
        !['published-sha256', 'git-blob', 'https-acquisition'].includes(schema.verification) ||
        (schema.verification === 'published-sha256' && schema.publishedSha256 !== schema.sha256) ||
        (schema.verification === 'git-blob' && schema.gitSha256 !== schema.sha256) ||
        (schema.publishedSha256 != null && schema.publishedSha256 !== schema.sha256) ||
        (schema.gitSha256 != null && schema.gitSha256 !== schema.sha256)
      )
        throw new Error(`Invalid locked schema identity: ${release.tag}/${schema?.model}`)
      models.add(schema.model)
      const schemaText = await readVerifiedSource(root, schema, paths)
      const parsed = JSON.parse(schemaText.replace(/^\uFEFF/u, ''))
      /** NIST sometimes reuses a prior release's schema ID; the pinned release asset establishes selection identity. */
      const schemaId = parsed.$id ?? parsed.id
      if (
        parsed.type !== 'object' ||
        typeof schemaId !== 'string' ||
        !schemaId.startsWith('http://csrc.nist.gov/ns/oscal/')
      )
        throw new Error(`Unsupported upstream schema identity: ${release.tag}/${schema.model}`)
      schemas.push({
        ...schema,
        tag: release.tag,
        sourceCommit: release.sourceCommit,
        metaschema: release.metaschema,
        schemaId,
        schemaText
      })
    }
  }
  return { lock, lockSha256: sha256(lockBytes), schemas, notices }
}
