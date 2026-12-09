/** @file Verifies candidate asset selection, checksums and rejection of changed archive bytes. */
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { prepareRelease } from '../scripts/prepare-release.mjs'
import { canonicalJson, sha256 } from '../src/sources.mjs'

/** Maintained source identities are read without rewriting the source tree. */
const ROOT = fileURLToPath(new URL('../', import.meta.url))

/**
 * Creates controlled byte fixtures for each expected archive; no npm packing or network access occurs.
 * @param {import('node:test').TestContext} context Temporary filesystem owner.
 * @returns {Promise<object>} Complete evidence fixture and explicit new publication path.
 */
async function fixture(context) {
  const output = await mkdtemp(join(tmpdir(), 'oscal-typescript-release-'))
  context.after(
    /** @returns {Promise<void>} Removes only this test's owned temporary files. */
    () => rm(output, { recursive: true, force: true })
  )
  const lockBytes = await readFile(join(ROOT, 'sources.lock.json'))
  const lock = JSON.parse(lockBytes)
  const projectBytes = await readFile(join(ROOT, 'package.json'))
  const project = JSON.parse(projectBytes)
  const generationBytes = Buffer.from(
    canonicalJson({
      version: '1',
      kind: 'oscal-typescript-generation',
      sourceLockSha256: sha256(lockBytes),
      toolchain: {
        packageLockSha256: sha256(await readFile(join(ROOT, 'package-lock.json'))),
        generator: [{ path: 'package.json', sha256: sha256(projectBytes) }]
      }
    })
  )
  await writeFile(join(output, 'receipt.json'), generationBytes)
  await mkdir(join(output, 'archives'))
  const names = [
    'oscal-typescript',
    ...new Set(
      lock.releases.map(
        /** @param {object} release Locked upstream release. @returns {string} Major distribution name. */
        (release) => `oscal-typescript-v${release.tag.slice(1).split('.')[0]}`
      )
    ),
    ...lock.releases.map(
      /** @param {object} release Locked upstream release. @returns {string} Exact distribution name. */
      (release) => `oscal-typescript-${release.tag}`
    )
  ]
  const artifacts = []
  for (const name of names) {
    const bytes = Buffer.from(`Controlled archive byte fixture for ${name}.`)
    const path = `${name}-${project.version}.tgz`
    await writeFile(join(output, 'archives', path), bytes)
    artifacts.push({
      name,
      path,
      version: project.version,
      sha256: sha256(bytes),
      sizeBytes: bytes.length
    })
  }
  await writeFile(
    join(output, 'archives/archives.json'),
    canonicalJson({
      version: '1',
      generationReceiptSha256: sha256(generationBytes),
      toolchain: {
        packerSha256: sha256(await readFile(join(ROOT, 'scripts/pack.mjs')))
      },
      artifacts
    })
  )
  return { output, destination: join(output, 'publication'), lock, artifacts }
}

/** Each tag must receive only its own packages and checksums that can be verified from that download alone. */
test('prepares a dated rollup and every exact-release candidate with verifiable assets', async (context) => {
  const input = await fixture(context)
  const plan = await prepareRelease(input)
  assert.equal(plan.releases.length, input.lock.releases.length + 1)
  for (const release of plan.releases) {
    assert.equal(release.prerelease, true)
    const archives = release.assets.filter(
      /** @param {string} asset Publication-relative filename. @returns {boolean} Whether it is an archive. */
      (asset) => asset.endsWith('.tgz')
    )
    if (release.tag.startsWith('oscal/')) {
      const tag = release.tag.split('/')[1]
      assert.equal(archives.length, 1)
      assert.ok(archives[0].startsWith(`${tag}/oscal-typescript-${tag}-`))
    } else {
      assert.ok(release.tag.startsWith('rollup/'))
      assert.equal(
        archives.length,
        1 +
          new Set(
            input.lock.releases.map(
              /** @param {object} row Locked release. @returns {string} OSCAL major identity. */
              (row) => row.tag.split('.')[0]
            )
          ).size
      )
    }
    const sumsPath = release.assets.find(
      /** @param {string} asset Publication-relative asset. @returns {boolean} Whether it contains the checksums. */
      (asset) => asset.endsWith('/SHA256SUMS')
    )
    const directory = sumsPath.slice(0, -'SHA256SUMS'.length)
    const sums = (await readFile(join(input.destination, sumsPath), 'utf8')).trim().split('\n')
    assert.equal(sums.length, release.assets.length - 1)
    for (const line of sums) {
      const [digest, name] = line.split('  ')
      assert.ok(release.assets.includes(`${directory}${name}`))
      assert.equal(sha256(await readFile(join(input.destination, directory, name))), digest)
    }
    assert.match(
      await readFile(join(input.destination, release.notes), 'utf8'),
      /runtime validation/u
    )
  }
  await assert.rejects(prepareRelease(input), /already exists/u)
})

/** A changed archive must fail before any publication directory is created. */
test('refuses altered candidate archives before preparing publication files', async (context) => {
  const input = await fixture(context)
  await writeFile(join(input.output, 'archives', input.artifacts[0].path), 'Changed archive bytes')
  await assert.rejects(prepareRelease(input), /archive bytes differ/u)
  await assert.rejects(access(input.destination), /ENOENT/u)
})
