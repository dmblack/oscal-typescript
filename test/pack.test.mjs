/** @file Verifies changed or unrecorded package files cannot be packed as the output of a different generation. */
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { packDistributions } from '../scripts/pack.mjs'
import { canonicalJson, sha256 } from '../src/sources.mjs'

/**
 * Build a tiny completed generation fixture without invoking npm or reading a real source pack.
 * @param {import('node:test').TestContext} context - Cleanup owner.
 * @returns {Promise<{root: string, destination: string}>} Explicit generation and absent archive directory.
 */
async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'oscal-typescript-pack-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const text =
    '/** Original fixture declaration. */\nexport interface Document { catalog: object }\n'
  await mkdir(join(root, 'all'))
  await writeFile(join(root, 'all/index.d.ts'), text)
  await writeFile(
    join(root, 'receipt.json'),
    canonicalJson({
      version: '1',
      kind: 'oscal-typescript-generation',
      artifacts: [
        { path: 'all/index.d.ts', sizeBytes: Buffer.byteLength(text), sha256: sha256(text) }
      ]
    })
  )
  return { root, destination: join(root, 'archives') }
}

/** Replacing a generated declaration must fail before even creating an archive destination. */
test('refuses changed package bytes before invoking npm pack', async (context) => {
  const input = await fixture(context)
  await writeFile(join(input.root, 'all/index.d.ts'), 'export type Document = unknown\n')
  await assert.rejects(
    packDistributions({ output: input.root, destination: input.destination }),
    /Package bytes differ/u
  )
  await assert.rejects(access(input.destination), /ENOENT/u)
})

/** An unexpected package file cannot be silently included or ignored while claiming a complete verified inventory. */
test('refuses unrecorded package files before invoking npm pack', async (context) => {
  const input = await fixture(context)
  await writeFile(join(input.root, 'all/unrecorded.txt'), 'Unexpected content')
  await assert.rejects(
    packDistributions({ output: input.root, destination: input.destination }),
    /inventory differs/u
  )
  await assert.rejects(access(input.destination), /ENOENT/u)
})
