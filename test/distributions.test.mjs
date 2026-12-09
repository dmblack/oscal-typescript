/** @file Exercises exact-version distribution coverage, shared declaration identity, and release failures. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createDistributionFiles } from '../src/distributions.mjs'

/**
 * Creates deliberately colliding model-local helper names for distinct source model envelopes.
 * @param {string} tag Exact upstream release.
 * @param {string} model Original schema model segment.
 * @returns {{tag:string,model:string,declaration:string,sourceSha256:string}} Synthetic verified compiler output.
 */
function declaration(tag, model) {
  return {
    tag,
    model,
    sourceSha256: 'a'.repeat(64),
    declaration: `/** Shared helper name must remain local to this model. */\nexport interface Metadata { title: string }\n/** Exact ${tag} ${model} envelope. */\nexport interface Document { '${model}': { metadata: Metadata } }\n`
  }
}

/**
 * Supplies independent project and upstream notices for the synthetic release set.
 * @returns {{declarations:Array<object>,licenseText:string,notices:Array<{tag:string,text:string}>}} Complete fixture inputs.
 */
function fixture() {
  return {
    declarations: [
      declaration('v1.0.0', 'catalog'),
      declaration('v1.2.3', 'catalog'),
      declaration('v1.2.3', 'assessment-plan'),
      declaration('v2.0.0', 'catalog')
    ],
    licenseText: 'MIT project fixture notice\n',
    notices: [
      { tag: 'v1.0.0', text: 'Original first-release NIST notice\n' },
      { tag: 'v1.2.3', text: 'Original subsequent-release NIST notice\n' },
      { tag: 'v2.0.0', text: 'Original second-major NIST notice\n' }
    ]
  }
}

/**
 * Reads an emitted file from the virtual distribution without performing filesystem mutations.
 * @param {Array<{path:string,text:string}>} files Complete output inventory.
 * @param {string} filePath Relative requested file.
 * @returns {string} Required emitted text.
 */
function fileText(files, filePath) {
  for (const file of files) if (file.path === filePath) return file.text
  assert.fail(`Missing expected distribution file: ${filePath}`)
}

test(
  'major packages retain every selected exact version and reuse declaration bytes unchanged',
  /** @returns {void} Verifies historical coverage, major isolation, provenance, and unchanged compiler output. */
  () => {
    const input = fixture()
    const files = createDistributionFiles(input)
    const all = JSON.parse(fileText(files, 'all/manifest.json'))
    const firstMajor = JSON.parse(fileText(files, 'oscal-1/manifest.json'))
    const secondMajor = JSON.parse(fileText(files, 'oscal-2/manifest.json'))
    assert.deepEqual(all.releases, [
      { tag: 'v2.0.0', models: ['catalog'] },
      { tag: 'v1.2.3', models: ['assessment-plan', 'catalog'] },
      { tag: 'v1.0.0', models: ['catalog'] }
    ])
    assert.deepEqual(firstMajor.releases, all.releases.slice(1))
    assert.deepEqual(secondMajor.releases, all.releases.slice(0, 1))
    for (const row of input.declarations) {
      const major = row.tag.split('.')[0].slice(1)
      const declarationPath = `${row.tag}/${row.model}.d.ts`
      assert.equal(fileText(files, `all/${declarationPath}`), row.declaration)
      assert.equal(fileText(files, `oscal-${major}/${declarationPath}`), row.declaration)
    }
    for (const notice of input.notices)
      assert.equal(fileText(files, `all/notices/${notice.tag}.LICENSE.md`), notice.text)
    assert.equal(fileText(files, 'all/LICENSE'), input.licenseText)
    assert.deepEqual(
      createDistributionFiles({
        ...input,
        declarations: [...input.declarations].reverse(),
        notices: [...input.notices].reverse()
      }),
      files
    )
  }
)

test(
  'consumer exports identify exact source releases and keep colliding helpers in model namespaces',
  /** @returns {void} Checks the public interface without relying on generated filename conventions alone. */
  () => {
    const files = createDistributionFiles(fixture())
    const all = JSON.parse(fileText(files, 'all/package.json'))
    const major = JSON.parse(fileText(files, 'oscal-1/package.json'))
    assert.equal(all.name, 'oscal-typescript')
    assert.equal(major.name, 'oscal-typescript-v1')
    assert.equal(all.private, true)
    assert.equal(major.private, true)
    assert.equal(all.version, '0.1.0')
    assert.deepEqual(all.exports['./v1.0.0/catalog'], { types: './v1.0.0/catalog.d.ts' })
    assert.deepEqual(all.exports['./v1.2.3/assessment-plan'], {
      types: './v1.2.3/assessment-plan.d.ts'
    })
    assert.equal(major.exports['./v2.0.0/catalog'], undefined)
    assert.equal(all.exports['./latest'], undefined)
    assert.equal(all.exports['./catalog'], undefined)
    assert.equal(all.dependencies, undefined)
    assert.match(
      fileText(files, 'all/index.d.ts'),
      /export type \* as v1_0_0 from '\.\/v1\.0\.0\/index\.js'/u
    )
    assert.match(
      fileText(files, 'all/v1.2.3/index.d.ts'),
      /export type \* as AssessmentPlan from '\.\/assessment-plan\.js'/u
    )
    assert.match(
      fileText(files, 'all/v1.2.3/index.d.ts'),
      /export type \* as Catalog from '\.\/catalog\.js'/u
    )
    for (const [specifier, target] of Object.entries(all.exports)) {
      if (specifier !== './manifest.json') assert.deepEqual(Object.keys(target), ['types'])
    }
  }
)

test(
  'distribution assembly rejects duplicate source identities and missing original notices',
  /** @returns {void} Ensures ambiguous coverage and incomplete upstream licensing fail before publication. */
  () => {
    const duplicate = fixture()
    duplicate.declarations.push({ ...duplicate.declarations[0] })
    assert.throws(
      /** @returns {Array<{path:string,text:string}>} Attempts an ambiguous release/model distribution. */
      () => createDistributionFiles(duplicate),
      /Duplicate generated declaration/u
    )
    const missing = fixture()
    missing.notices.pop()
    assert.throws(
      /** @returns {Array<{path:string,text:string}>} Attempts a distribution without every upstream notice. */
      () => createDistributionFiles(missing),
      /Missing upstream license notice: v2\.0\.0/u
    )
    const duplicateNotice = fixture()
    duplicateNotice.notices.push({ ...duplicateNotice.notices[0] })
    assert.throws(
      /** @returns {Array<{path:string,text:string}>} Attempts an ambiguous upstream notice association. */
      () => createDistributionFiles(duplicateNotice),
      /Duplicate upstream notice/u
    )
  }
)
