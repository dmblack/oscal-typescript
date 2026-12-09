#!/usr/bin/env node
/** @file Packs complete, major and exact-release distributions with a receipt binding tarballs to their generation. */
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { canonicalJson, compareStrings, sha256 } from '../src/sources.mjs'
import { distributionIdentity } from '../src/distributions.mjs'

/** Maintained output location resolves independently of the caller directory. */
const ROOT = fileURLToPath(new URL('../', import.meta.url))

/**
 * Inventory actual package files, rejecting symlinks or other unrecorded filesystem objects.
 * @param {string} root - Completed generation directory.
 * @param {string} prefix - Package-relative directory to inspect.
 * @returns {Promise<string[]>} Complete relative regular-file inventory.
 */
async function inventory(root, prefix) {
  const files = []
  for (const entry of await readdir(join(root, prefix), {
    withFileTypes: true
  })) {
    const path = `${prefix}/${entry.name}`
    if (entry.isDirectory()) files.push(...(await inventory(root, path)))
    else if (entry.isFile()) files.push(path)
    else throw new Error(`Unexpected package filesystem entry: ${path}`)
  }
  return files.sort(compareStrings)
}

/**
 * Verify the exact package inventory and every recorded byte before invoking npm pack.
 * @param {string} root - Completed generation directory.
 * @param {object} receipt - Parsed generation receipt.
 * @param {string[]} packages - Selected generated package directories.
 * @returns {Promise<void>} Reject stale, changed or extra package content before creating archives.
 */
async function verifyGeneration(root, receipt, packages) {
  if (
    receipt.version !== '1' ||
    receipt.kind !== 'oscal-typescript-generation' ||
    !Array.isArray(receipt.artifacts) ||
    !receipt.artifacts.length
  )
    throw new Error('Unsupported or incomplete generation receipt.')
  const expected = new Map()
  for (const artifact of receipt.artifacts) {
    if (
      typeof artifact.path !== 'string' ||
      artifact.path.includes('\\') ||
      !packages.includes(artifact.path.split('/')[0]) ||
      artifact.path.split('/').some((part) => !part || part === '.' || part === '..') ||
      expected.has(artifact.path) ||
      !/^[0-9a-f]{64}$/u.test(artifact.sha256) ||
      !Number.isSafeInteger(artifact.sizeBytes) ||
      artifact.sizeBytes < 0
    )
      throw new Error('Invalid generation artifact inventory.')
    expected.set(artifact.path, artifact)
  }
  const actual = []
  for (const name of packages) actual.push(...(await inventory(root, name)))
  if (
    canonicalJson(actual.sort(compareStrings)) !==
    canonicalJson([...expected.keys()].sort(compareStrings))
  )
    throw new Error('Package file inventory differs from its generation receipt.')
  for (const [path, artifact] of expected) {
    const bytes = await readFile(join(root, path))
    if (bytes.length !== artifact.sizeBytes || sha256(bytes) !== artifact.sha256)
      throw new Error(`Package bytes differ from generation receipt: ${path}`)
  }
}

/**
 * Pack zero-dependency declaration packages without scripts, registry access or replacement of existing archives.
 * @param {{output: string, destination: string}} options - Completed generation and unused archive directory.
 * @returns {Promise<object>} Receipt binding tarball bytes and the npm implementation used to pack them.
 */
export async function packDistributions({ output, destination }) {
  const generation = resolve(output)
  const archives = resolve(destination)
  const generationReceipt = await readFile(join(generation, 'receipt.json'))
  const packerSha256 = sha256(await readFile(fileURLToPath(import.meta.url)))
  const entries = (await readdir(generation, { withFileTypes: true }))
    .filter(
      /** @param {import('node:fs').Dirent} entry Build output entry. @returns {boolean} Whether this is a supported package directory. */
      (entry) => entry.isDirectory() && distributionIdentity(entry.name) !== null
    )
    .map((entry) => entry.name)
    .sort(compareStrings)
  if (!entries.includes('all')) throw new Error('A complete all-version distribution is required.')
  await verifyGeneration(generation, JSON.parse(generationReceipt), entries)
  await mkdir(archives)
  const npmBinary = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const npmVersion = execFileSync(npmBinary, ['--version'], {
    encoding: 'utf8'
  }).trim()
  const artifacts = []
  for (const entry of entries) {
    const results = JSON.parse(
      execFileSync(
        npmBinary,
        ['pack', '--json', '--ignore-scripts', '--offline', '--pack-destination', archives],
        {
          cwd: join(generation, entry),
          encoding: 'utf8',
          maxBuffer: 4 * 1024 * 1024,
          env: { ...process.env, npm_config_update_notifier: 'false' }
        }
      )
    )
    if (results.length !== 1 || !/^[A-Za-z0-9_.-]+\.tgz$/u.test(results[0].filename))
      throw new Error(`Unexpected npm pack result for ${entry}.`)
    const artifact = results[0]
    const bytes = await readFile(join(archives, artifact.filename))
    artifacts.push({
      path: artifact.filename,
      name: artifact.name,
      version: artifact.version,
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
      integrity: artifact.integrity
    })
  }
  const receipt = {
    version: '1',
    generationReceiptSha256: sha256(generationReceipt),
    toolchain: { nodeVersion: process.version, npmVersion, packerSha256 },
    artifacts
  }
  if (packerSha256 !== sha256(await readFile(fileURLToPath(import.meta.url))))
    throw new Error('Packer changed during archive generation.')
  await writeFile(join(archives, 'archives.json'), canonicalJson(receipt), {
    flag: 'wx'
  })
  return receipt
}

/** @returns {Promise<void>} Write reviewable tarballs next to their full generation evidence. */
async function main() {
  const { values } = parseArgs({
    options: { output: { type: 'string' }, destination: { type: 'string' } }
  })
  const output = values.output ? resolve(values.output) : join(ROOT, 'dist')
  const receipt = await packDistributions({
    output,
    destination: values.destination ? resolve(values.destination) : join(output, 'archives')
  })
  process.stdout.write(canonicalJson(receipt))
}

/** Library imports expose packing without starting child processes or writing artifacts. */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => {
    process.stderr.write(`${error.stack ?? error.message}\n`)
    process.exitCode = 1
  })
