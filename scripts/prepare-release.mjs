#!/usr/bin/env node
/** @file Prepares verified, dated GitHub candidate assets and a publication plan without contacting GitHub. */
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { canonicalJson, compareStrings, sha256 } from '../src/sources.mjs'

/** Maintained project inputs resolve independently of the caller's working directory. */
const ROOT = fileURLToPath(new URL('../', import.meta.url))

/**
 * Validates a calendar candidate identifier against its actual Gregorian date.
 * @param {string} version Explicit package snapshot version.
 * @returns {string} ISO date identifying the reviewed snapshot.
 */
function snapshotDate(version) {
  const match = /^(\d{4})\.(0|[1-9]\d*)\.(0|[1-9]\d*)-rc\.([1-9]\d*)$/u.exec(version)
  if (!match) throw new Error('Candidate version must be YYYY.M.D-rc.N.')
  const date = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`
  const parsed = new Date(`${date}T00:00:00Z`)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date)
    throw new Error('Candidate version must identify a valid calendar date.')
  return date
}

/**
 * Assembles complete and exact-release candidate assets from one verified archive receipt.
 * Published-release discovery and consumer/reproducibility verification remain explicit prior steps.
 * @param {{output:string,destination:string}} options Completed build and unused publication directory.
 * @returns {Promise<object>} Deterministic release plan with relative asset and notes paths.
 */
export async function prepareRelease({ output, destination }) {
  const build = resolve(output)
  const target = resolve(destination)
  const existing = await lstat(target).catch(
    /** @param {NodeJS.ErrnoException} error Filesystem lookup failure. @returns {null} Missing destination only. */
    (error) => {
      if (error.code !== 'ENOENT') throw error
      return null
    }
  )
  if (existing) throw new Error(`Publication output already exists: ${target}`)

  /** @section Evidence verification @description Rejects mismatched source, implementation and archive identities before preparing any assets. */
  const project = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  const date = snapshotDate(project.version)
  const generationBytes = await readFile(join(build, 'receipt.json'))
  const generation = JSON.parse(generationBytes)
  const archiveBytes = await readFile(join(build, 'archives/archives.json'))
  const archives = JSON.parse(archiveBytes)
  const lockBytes = await readFile(join(ROOT, 'sources.lock.json'))
  const lock = JSON.parse(lockBytes)
  if (
    generation.kind !== 'oscal-typescript-generation' ||
    generation.version !== '1' ||
    archives.version !== '1' ||
    !Array.isArray(archives.artifacts) ||
    generation.sourceLockSha256 !== sha256(lockBytes) ||
    archives.generationReceiptSha256 !== sha256(generationBytes) ||
    archives.toolchain?.packerSha256 !== sha256(await readFile(join(ROOT, 'scripts/pack.mjs'))) ||
    generation.toolchain?.packageLockSha256 !==
      sha256(await readFile(join(ROOT, 'package-lock.json')))
  )
    throw new Error('Release evidence does not match the maintained source and archive inputs.')
  if (!Array.isArray(generation.toolchain.generator) || !generation.toolchain.generator.length)
    throw new Error('Generation implementation identities are required.')
  for (const input of generation.toolchain.generator) {
    if (
      !/^(?:src\/[a-z-]+\.mjs|scripts\/build\.mjs|package\.json|\.node-version|LICENSE)$/u.test(
        input.path
      ) ||
      input.sha256 !== sha256(await readFile(join(ROOT, input.path)))
    )
      throw new Error(`Maintained generator differs from the candidate build: ${input.path}`)
  }
  const artifacts = new Map()
  for (const artifact of archives.artifacts) {
    if (
      typeof artifact.path !== 'string' ||
      basename(artifact.path) !== artifact.path ||
      !/^[A-Za-z0-9_.-]+\.tgz$/u.test(artifact.path) ||
      artifacts.has(artifact.name) ||
      artifact.version !== project.version
    )
      throw new Error('Invalid or duplicate release archive identity.')
    const bytes = await readFile(join(build, 'archives', artifact.path))
    if (sha256(bytes) !== artifact.sha256 || bytes.length !== artifact.sizeBytes)
      throw new Error(`Release archive bytes differ: ${artifact.path}`)
    artifacts.set(artifact.name, { path: artifact.path, bytes })
  }

  /** @section Publication layout @description Maps each candidate tag to its own selected tarballs and complete provenance evidence. */
  const majors = [
    ...new Set(
      lock.releases.map(
        /** @param {object} release Locked source release. @returns {string} Canonical OSCAL major. */
        (release) => release.tag.slice(1).split('.')[0]
      )
    )
  ].sort(compareStrings)
  const selections = [
    {
      directory: 'rollup',
      tag: `rollup/${project.version}`,
      title: `OSCAL TypeScript rollup ${project.version}`,
      packages: [
        'oscal-typescript',
        ...majors.map(
          /** @param {string} major OSCAL major. @returns {string} Matching package name. */
          (major) => `oscal-typescript-v${major}`
        )
      ],
      releases: lock.releases
    },
    ...lock.releases.map(
      /** @param {object} release Exact source release. @returns {object} Independently tagged candidate selection. */
      (release) => ({
        directory: release.tag,
        tag: `oscal/${release.tag}/${project.version}`,
        title: `OSCAL ${release.tag} TypeScript ${project.version}`,
        packages: [`oscal-typescript-${release.tag}`],
        releases: [release]
      })
    )
  ]
  const expectedNames = selections.flatMap(
    /** @param {object} selection Candidate package selection. @returns {string[]} Selected package names. */
    (selection) => selection.packages
  )
  if (
    artifacts.size !== expectedNames.length ||
    expectedNames.some(
      /** @param {string} name Required package. @returns {boolean} Whether its archive is absent. */
      (name) => !artifacts.has(name)
    )
  )
    throw new Error(
      'Candidate archives must cover every complete, major and exact-release package.'
    )
  await mkdir(dirname(target), { recursive: true })
  const staging = await mkdtemp(join(dirname(target), '.oscal-release-'))
  const releases = []
  try {
    for (const selection of selections) {
      const assets = new Map([
        ['generation.json', generationBytes],
        ['archives.json', archiveBytes],
        ['sources.lock.json', lockBytes]
      ])
      for (const name of selection.packages) {
        const artifact = artifacts.get(name)
        assets.set(artifact.path, artifact.bytes)
      }
      const sums =
        [...assets.keys()]
          .sort(compareStrings)
          .map(
            /** @param {string} name Release asset filename. @returns {string} Standard SHA-256 checksum row. */
            (name) => `${sha256(assets.get(name))}  ${name}`
          )
          .join('\n') + '\n'
      assets.set('SHA256SUMS', Buffer.from(sums))
      const notes =
        `# ${selection.title}\n\nCandidate snapshot: ${date}.\n\n` +
        `OSCAL coverage: ${selection.releases
          .map(
            /** @param {object} release Locked source release. @returns {string} Exact upstream release tag. */
            (release) => release.tag
          )
          .join(', ')}.\n\n` +
        'Generated directly from unchanged, pinned NIST schemas. Download the desired .tgz and install it with npm install ./<filename>.tgz.\n\n' +
        'The candidate label applies to the TypeScript distribution; the selected NIST releases are stable. Packages remain private with respect to npm registry publication. Calendar versions identify snapshots and do not encode API compatibility.\n\n' +
        'SHA256SUMS covers the attached tarballs and evidence. Run sha256sum -c SHA256SUMS in the download directory. generation.json and archives.json describe the entire build; only the tarballs selected for this release are attached. sources.lock.json records source digests, original URLs, compiler provenance and excluded prereleases.\n\n' +
        'TypeScript declarations describe data shapes and do not replace runtime validation against the selected NIST schemas.\n'
      await mkdir(join(staging, selection.directory))
      for (const [name, bytes] of assets)
        await writeFile(join(staging, selection.directory, name), bytes)
      const notesPath = `${selection.directory}/NOTES.md`
      await writeFile(join(staging, notesPath), notes)
      releases.push({
        tag: selection.tag,
        title: selection.title,
        prerelease: true,
        assets: [...assets.keys()].sort(compareStrings).map(
          /** @param {string} name Release asset. @returns {string} Publication-relative asset path. */
          (name) => `${selection.directory}/${name}`
        ),
        notes: notesPath
      })
    }
    const plan = {
      version: project.version,
      sourceLockSha256: sha256(lockBytes),
      releases
    }
    await writeFile(join(staging, 'plan.json'), canonicalJson(plan))
    await rename(staging, target)
    return plan
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

/** @returns {Promise<void>} Prepares candidate publication files at explicit or maintained output paths. */
async function main() {
  const { values } = parseArgs({
    options: { output: { type: 'string' }, destination: { type: 'string' } }
  })
  const output = values.output ? resolve(values.output) : join(ROOT, 'dist')
  const plan = await prepareRelease({
    output,
    destination: values.destination ? resolve(values.destination) : join(output, 'publication')
  })
  process.stdout.write(canonicalJson({ version: plan.version, releases: plan.releases.length }))
}

/** Imports expose preparation without writing files; CLI failures preserve their diagnostic and exit status. */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch(
    /** @param {Error} error Candidate preparation failure. @returns {void} Reports a failed command. */
    (error) => {
      process.stderr.write(`${error.stack ?? error.message}\n`)
      process.exitCode = 1
    }
  )
