#!/usr/bin/env node
/** @file Builds complete all-version and per-OSCAL-major packages from frozen NIST sources, failing before publication on any error. */
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { generateDeclaration } from '../src/generator.mjs'
import { createDistributionFiles } from '../src/distributions.mjs'
import { canonicalJson, compareStrings, loadSources, sha256 } from '../src/sources.mjs'

/** Maintained code and toolchain identities resolve against this project, independently of caller CWD. */
const ROOT = fileURLToPath(new URL('../', import.meta.url))

/**
 * Freeze maintained implementation identities before compilation and detect edits before promotion.
 * @returns {Promise<object>} Exact implementation, dependency-lock and runtime identities.
 */
async function captureToolchain() {
  const generator = []
  for (const path of [
    'src/generator.mjs',
    'src/sources.mjs',
    'src/distributions.mjs',
    'scripts/build.mjs',
    'package.json',
    '.node-version',
    'LICENSE'
  ])
    generator.push({ path, sha256: sha256(await readFile(join(ROOT, path))) })
  return {
    nodeVersion: process.version,
    packageLockSha256: sha256(await readFile(join(ROOT, 'package-lock.json'))),
    generator
  }
}

/**
 * Generate every selected declaration into an unused artifact directory with an exact deterministic receipt.
 * @param {{root?: string, output: string, lockPath?: string}} options - Explicit source checkout, new output and lock selection.
 * @returns {Promise<object>} Receipt binding every selected source, generator and packaged file.
 */
export async function buildDistributions({ root = ROOT, output, lockPath = 'sources.lock.json' }) {
  const destination = resolve(output)
  const existing = await lstat(destination).catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (existing) throw new Error(`Output already exists; choose a new directory: ${destination}`)
  const toolchain = await captureToolchain()
  const project = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  const licenseText = await readFile(join(ROOT, 'LICENSE'), 'utf8')
  const input = await loadSources({ root, lockPath })
  const declarations = []
  for (const source of input.schemas) {
    const generated = await generateDeclaration({
      schemaText: source.schemaText,
      expectedSha256: source.sha256,
      sourceUrl: source.url,
      name: 'Document'
    })
    declarations.push({
      tag: source.tag,
      model: source.model,
      declaration: generated.declaration,
      sourceSha256: source.sha256,
      sourceUrl: source.url,
      sourceCommit: source.sourceCommit,
      schemaId: source.schemaId,
      metaschema: source.metaschema,
      rootType: generated.rootType,
      declarationSha256: sha256(generated.declaration)
    })
    process.stderr.write(`Generated ${source.tag}/${source.model}\n`)
  }
  const files = createDistributionFiles({
    declarations,
    version: project.version,
    licenseText,
    notices: input.notices
  })
  files.sort((left, right) => compareStrings(left.path, right.path))
  const receipt = {
    version: '1',
    kind: 'oscal-typescript-generation',
    sourceLockSha256: input.lockSha256,
    selection: input.lock.releases.map((release) => ({
      tag: release.tag,
      sourceCommit: release.sourceCommit,
      metaschema: release.metaschema,
      models: release.schemas.map((schema) => schema.model)
    })),
    toolchain,
    artifacts: files.map((file) => ({
      path: file.path,
      sizeBytes: Buffer.byteLength(file.text),
      sha256: sha256(file.text)
    }))
  }
  await mkdir(dirname(destination), { recursive: true })
  const stage = await mkdtemp(join(dirname(destination), '.oscal-typescript-build-'))
  try {
    for (const file of [...files, { path: 'receipt.json', text: canonicalJson(receipt) }]) {
      await mkdir(dirname(join(stage, file.path)), { recursive: true })
      await writeFile(join(stage, file.path), file.text)
    }
    if (canonicalJson(toolchain) !== canonicalJson(await captureToolchain()))
      throw new Error(
        'Generator or dependency inputs changed during generation; no output was promoted.'
      )
    await rename(stage, destination)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
  return receipt
}

/** @returns {Promise<void>} Compile only explicitly locked sources and print one generation summary. */
async function main() {
  const { values } = parseArgs({
    options: {
      output: { type: 'string' },
      lock: { type: 'string' },
      'source-root': { type: 'string' }
    }
  })
  const receipt = await buildDistributions({
    root: values['source-root'] ? resolve(values['source-root']) : ROOT,
    output: values.output ? resolve(values.output) : join(ROOT, 'dist'),
    lockPath: values.lock ?? 'sources.lock.json'
  })
  process.stdout.write(
    canonicalJson({
      sourceLockSha256: receipt.sourceLockSha256,
      releases: receipt.selection.length,
      models: receipt.selection.reduce((sum, release) => sum + release.models.length, 0),
      artifacts: receipt.artifacts.length
    })
  )
}

/** Imports expose the build function without starting generation or writing artifacts. */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => {
    process.stderr.write(`${error.stack ?? error.message}\n`)
    process.exitCode = 1
  })
