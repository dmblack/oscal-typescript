/** @file Checks independent upstream-source integrity and exact release/model selection before declaration generation. */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { canonicalJson, loadSources, sha256 } from '../src/sources.mjs'

/** Resolve the maintained upstream source pack independently of the test caller's directory. */
const ROOT = fileURLToPath(new URL('../', import.meta.url))

/**
 * Create small owned source/notice fixtures with a complete, explicit source lock.
 * @param {import('node:test').TestContext} context - Temporary directory cleanup owner.
 * @returns {Promise<{root: string, lock: object}>} Fixture source root and mutable metadata.
 */
async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'oscal-typescript-sources-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const tag = 'v1.0.0'
  const commit = 'a'.repeat(40)
  const schemaText = JSON.stringify({
    $schema: 'http://json-schema.org/draft-07/schema#',
    $id: 'http://csrc.nist.gov/ns/oscal/1.0.0/oscal-catalog-schema.json',
    type: 'object',
    properties: { catalog: { type: 'object' } }
  })
  const noticeText = 'Original upstream fixture notice.\n'
  const lock = {
    version: '1',
    selection: 'stable-published-releases',
    repository: 'https://github.com/usnistgov/OSCAL',
    excluded: [],
    releases: [
      {
        tag,
        sourceCommit: commit,
        metaschema: {
          repository: 'https://github.com/usnistgov/metaschema',
          commit: 'b'.repeat(40),
          path: 'build/metaschema'
        },
        notice: {
          path: `vendor/oscal/${tag}/LICENSE.md`,
          url: `https://raw.githubusercontent.com/usnistgov/OSCAL/${commit}/LICENSE.md`,
          sha256: sha256(noticeText)
        },
        schemas: [
          {
            model: 'catalog',
            assetName: 'oscal_catalog_schema.json',
            path: `vendor/oscal/${tag}/oscal_catalog_schema.json`,
            url: `https://github.com/usnistgov/OSCAL/releases/download/${tag}/oscal_catalog_schema.json`,
            sha256: sha256(schemaText),
            verification: 'https-acquisition',
            publishedSha256: null,
            gitSha256: null
          }
        ]
      }
    ]
  }
  for (const [path, text] of [
    [lock.releases[0].notice.path, noticeText],
    [lock.releases[0].schemas[0].path, schemaText]
  ]) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  await writeFile(join(root, 'sources.lock.json'), canonicalJson(lock))
  return { root, lock }
}

/** The selected source inventory has historical coverage and uses original upstream inputs rather than application-generated declarations. */
test('loads every locked stable release and its exact model availability directly from upstream files', async () => {
  const source = await loadSources({ root: ROOT })
  assert.ok(source.lock.releases.some((release) => release.tag === 'v1.0.0'))
  assert.ok(source.lock.releases.some((release) => release.tag === 'v1.2.3'))
  assert.equal(
    source.schemas.length,
    source.lock.releases.reduce((sum, release) => sum + release.schemas.length, 0)
  )
  assert.equal(source.notices.length, source.lock.releases.length)
  assert.equal(source.lockSha256, sha256(await readFile(join(ROOT, 'sources.lock.json'))))
  assert.ok(source.lock.excluded.some((release) => release.tag === 'v1.0.5'))
  assert.equal(
    source.lock.releases.some((release) => release.tag === 'v1.0.5'),
    false
  )
  assert.equal(
    source.schemas.some((schema) => schema.tag === 'v1.0.0' && schema.model === 'mapping'),
    false
  )
  assert.equal(
    source.schemas.some((schema) => schema.tag === 'v1.2.3' && schema.model === 'mapping'),
    true
  )
  for (const schema of source.schemas) assert.equal(sha256(schema.schemaText), schema.sha256)
  assert.equal(
    source.schemas.find((schema) => schema.tag === 'v1.2.0' && schema.model === 'component')
      .schemaId,
    'http://csrc.nist.gov/ns/oscal/1.1.3/oscal-component-definition-schema.json'
  )
  assert.equal(
    source.schemas.find((schema) => schema.tag === 'v1.0.1' && schema.model === 'catalog').schemaId,
    'http://csrc.nist.gov/ns/oscal/1.0.0/oscal-catalog-schema.json'
  )
})

/** Changed raw NIST bytes cannot silently acquire a new source identity during offline generation. */
test('rejects changed source bytes before compilation', async (context) => {
  const input = await fixture(context)
  await writeFile(join(input.root, input.lock.releases[0].schemas[0].path), '{}')
  await assert.rejects(loadSources({ root: input.root }), /digest mismatch/u)
})

/** Release/model duplication and false upstream verification claims are explicit lock errors. */
test('rejects duplicate releases, duplicate models and inconsistent upstream digest evidence', async (context) => {
  const duplicateRelease = await fixture(context)
  duplicateRelease.lock.releases.push(structuredClone(duplicateRelease.lock.releases[0]))
  await writeFile(
    join(duplicateRelease.root, 'sources.lock.json'),
    canonicalJson(duplicateRelease.lock)
  )
  await assert.rejects(
    loadSources({ root: duplicateRelease.root }),
    /duplicate or incomplete locked release/u
  )
  const duplicateModel = await fixture(context)
  duplicateModel.lock.releases[0].schemas.push({ ...duplicateModel.lock.releases[0].schemas[0] })
  await writeFile(
    join(duplicateModel.root, 'sources.lock.json'),
    canonicalJson(duplicateModel.lock)
  )
  await assert.rejects(loadSources({ root: duplicateModel.root }), /locked schema identity/u)
  const falseEvidence = await fixture(context)
  falseEvidence.lock.releases[0].schemas[0].verification = 'published-sha256'
  await writeFile(join(falseEvidence.root, 'sources.lock.json'), canonicalJson(falseEvidence.lock))
  await assert.rejects(loadSources({ root: falseEvidence.root }), /locked schema identity/u)
})

/** Provenance and valid UTF-8 are required inputs rather than best-effort annotations. */
test('rejects missing compiler provenance and malformed source encoding', async (context) => {
  const missing = await fixture(context)
  delete missing.lock.releases[0].metaschema
  await writeFile(join(missing.root, 'sources.lock.json'), canonicalJson(missing.lock))
  await assert.rejects(loadSources({ root: missing.root }), /incomplete locked release/u)
  const encoding = await fixture(context)
  const bytes = Buffer.from([0xc3, 0x28])
  encoding.lock.releases[0].schemas[0].sha256 = sha256(bytes)
  await writeFile(join(encoding.root, encoding.lock.releases[0].schemas[0].path), bytes)
  await writeFile(join(encoding.root, 'sources.lock.json'), canonicalJson(encoding.lock))
  await assert.rejects(loadSources({ root: encoding.root }), /encoded data/u)
})
