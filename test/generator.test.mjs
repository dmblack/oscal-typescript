/** @fileoverview Exercises pure schema compilation, checked local references and public root naming. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import ts from 'typescript'
import {
  generateDeclaration,
  normalizeSchemaForTypeGeneration,
  schemaFileToTypeName
} from '../src/generator.mjs'

/** @section Test source policy @description All schemas are controlled in-memory Draft 7 fixtures. */
const DIALECT = 'http://json-schema.org/draft-07/schema#'

/**
 * Serializes one synthetic schema and binds its exact text to a provenance fixture.
 * @param {object} schema - Schema object to compile.
 * @param {object} [overrides] - Explicit generator option overrides.
 * @returns {object} Digest-bound generator arguments.
 */
function source(schema, overrides = {}) {
  const schemaText = `${JSON.stringify(schema, null, 2)}\n`
  return {
    schemaText,
    expectedSha256: createHash('sha256').update(schemaText).digest('hex'),
    sourceUrl: 'https://example.test/nist-fixture.json',
    ...overrides
  }
}

/**
 * Provides a source with the URL-derived name that previously overrode the public root label.
 * @returns {object} Synthetic schema with documentation and a required JSON member.
 */
function documentSchema() {
  return {
    $schema: DIALECT,
    $id: 'https://example.test/version/catalog-schema.json',
    description: 'Preserved upstream document description.',
    type: 'object',
    additionalProperties: false,
    required: ['catalog'],
    properties: {
      catalog: {
        type: 'object',
        additionalProperties: false,
        required: ['title'],
        properties: {
          title: {
            type: 'string',
            description: 'Preserved upstream title description.'
          }
        }
      }
    }
  }
}

/**
 * Parses generated declarations with the independent TypeScript compiler.
 * @param {string} declaration - Declaration source under examination.
 * @returns {void} Asserts valid declaration syntax.
 */
function assertTypeScriptSyntax(declaration) {
  const parsed = ts.createSourceFile('fixture.d.ts', declaration, ts.ScriptTarget.Latest, true)
  assert.deepEqual(parsed.parseDiagnostics, [])
}

/** @section Compilation contract @description Public names, source provenance and documentation survive compilation. */
test('emits a stable root type with NIST-style IDs, source docs and repeatable bytes', async () => {
  const fixture = source(documentSchema())
  const first = await generateDeclaration(fixture)
  const second = await generateDeclaration(fixture)
  assert.deepEqual(first, second)
  assert.equal(first.rootType, 'Document')
  assert.match(first.declaration, /^export interface Document \{/mu)
  assert.match(first.declaration, /Preserved upstream document description\./u)
  assert.match(first.declaration, /Preserved upstream title description\./u)
  assert.match(first.declaration, /catalog:/u)
  assert.equal(first.sourceSha256, fixture.expectedSha256)
  assert.equal(first.sha256, createHash('sha256').update(first.declaration).digest('hex'))
  assertTypeScriptSyntax(first.declaration)
})

/** A UTF-8 BOM is retained in source identity and ignored only by JSON parsing, without rewriting original bytes. */
test('compiles BOM-prefixed JSON while retaining its exact original digest', async () => {
  const fixture = source(documentSchema())
  fixture.schemaText = `\uFEFF${fixture.schemaText}`
  fixture.expectedSha256 = createHash('sha256').update(fixture.schemaText).digest('hex')
  const result = await generateDeclaration(fixture)
  assert.equal(result.sourceSha256, fixture.expectedSha256)
  assert.match(result.declaration, /^export interface Document \{/mu)
})

/** @description Verifies explicit and implicit root identities. @returns {Promise<void>} Resolves after both naming cases compile. */
test('supports an explicit root label even when an upstream title supplies a competing name', async () => {
  const schema = {
    ...documentSchema(),
    title: 'Unrelated upstream root title'
  }
  const result = await generateDeclaration(source(schema, { name: 'CatalogDocument' }))
  assert.equal(result.rootType, 'CatalogDocument')
  assert.match(result.declaration, /^export interface CatalogDocument \{/mu)
  assertTypeScriptSyntax(result.declaration)
  const withoutId = documentSchema()
  delete withoutId.$id
  assert.match(
    (await generateDeclaration(source(withoutId))).declaration,
    /^export interface Document \{/mu
  )
})

/** @description Verifies source trust and compiler failures remain errors. @returns {Promise<void>} Resolves after every rejection is observed. */
test('rejects source drift and invalid API inputs rather than publishing an unknown fallback', async () => {
  await assert.rejects(
    generateDeclaration(source(documentSchema(), { expectedSha256: '0'.repeat(64) })),
    /SHA-256 mismatch/u
  )
  await assert.rejects(
    generateDeclaration(source(documentSchema(), { expectedSha256: 'invalid' })),
    /expectedSha256/u
  )
  await assert.rejects(
    generateDeclaration(
      source(documentSchema(), {
        sourceUrl: 'https://example.test/ */ injected'
      })
    ),
    /sourceUrl/u
  )
  await assert.rejects(
    generateDeclaration(source(documentSchema(), { name: 'interface' })),
    /TypeScript identifier/u
  )
  await assert.rejects(
    generateDeclaration(source(documentSchema(), { name: 'broken-name' })),
    /TypeScript identifier/u
  )
  await assert.rejects(
    generateDeclaration(source({ $schema: DIALECT, type: 'not-a-json-type' })),
    /Invalid JSON Schema type/u
  )
  await assert.rejects(
    generateDeclaration(source({ $schema: DIALECT, type: 'array', minItems: 2, maxItems: 1 }))
  )
})

/** @section Local reference contract @description Normalization changes only cloned formal schema locations. */
test('normalizes historical anchors and definition aliases without mutating source or annotation values', () => {
  const schema = {
    $schema: DIALECT,
    type: 'object',
    properties: {
      first: { $ref: '#old-field' },
      second: { $ref: '#Alias' },
      third: { $ref: '#new-anchor' }
    },
    definitions: {
      Original: { $id: '#old-field', type: 'string' },
      Alias: { type: 'boolean' },
      Other: { $anchor: 'new-anchor', type: 'number' }
    },
    examples: [
      {
        $id: 'file:///annotation.json',
        $ref: 'https://example.test/example',
        definitions: { Alias: { type: 'string' } }
      }
    ],
    default: { $ref: 'https://example.test/default' },
    enum: [{ $ref: 'file:///enum.json' }],
    const: { $ref: 'file:///const.json' }
  }
  const snapshot = structuredClone(schema)
  const normalized = normalizeSchemaForTypeGeneration(schema)
  assert.deepEqual(schema, snapshot)
  assert.notEqual(normalized, schema)
  assert.equal(normalized.properties.first.$ref, '#/definitions/Original')
  assert.equal(normalized.properties.second.$ref, '#/definitions/Alias')
  assert.equal(normalized.properties.third.$ref, '#/definitions/Other')
  assert.deepEqual(normalized.examples, schema.examples)
  assert.deepEqual(normalized.default, schema.default)
  assert.deepEqual(normalized.enum, schema.enum)
  assert.deepEqual(normalized.const, schema.const)
})

/** @description Verifies recursive references in the historical NIST identifier dialect. @returns {Promise<void>} Resolves after declaration syntax verification. */
test('compiles legacy NIST fragment IDs into usable recursive declarations', async () => {
  const schema = {
    $schema: DIALECT,
    $id: 'https://example.test/legacy-schema.json',
    type: 'object',
    properties: { root: { $ref: '#assembly_node' } },
    definitions: {
      Node: {
        $id: '#assembly_node',
        type: 'object',
        properties: { child: { $ref: '#assembly_node' } }
      }
    }
  }
  const result = await generateDeclaration(source(schema))
  assert.match(result.declaration, /^export interface Document \{/mu)
  assertTypeScriptSyntax(result.declaration)
})

/** @description Distinguishes instance data from schema reference syntax. @returns {Promise<void>} Resolves after literal and schema references are independently checked. */
test('keeps literal $ref members inside enum values while resolving actual schema references', async () => {
  const result = await generateDeclaration(
    source({
      $schema: DIALECT,
      type: 'object',
      properties: {
        literal: { enum: [{ $ref: '#/definitions/Target' }] },
        reference: { $ref: '#Target' }
      },
      definitions: { Target: { type: 'string' } },
      examples: [{ $ref: '#missing-annotation-reference' }]
    })
  )
  assert.match(result.declaration, /\$ref: '#\/definitions\/Target'/u)
  assert.match(result.declaration, /reference\?: Target/u)
  assertTypeScriptSyntax(result.declaration)
})

/** @description Rejects ambiguous and invalid local schema references. @returns {void} Returns after each malformed reference is rejected. */
test('rejects duplicate anchors, duplicate aliases and dangling references explicitly', () => {
  assert.throws(
    () =>
      normalizeSchemaForTypeGeneration({
        $schema: DIALECT,
        definitions: {
          One: { $id: '#duplicate', type: 'string' },
          Two: { $anchor: 'duplicate', type: 'number' }
        }
      }),
    /Ambiguous local identifier/u
  )
  assert.throws(
    () =>
      normalizeSchemaForTypeGeneration({
        $schema: DIALECT,
        definitions: { One: { type: 'string' } },
        $defs: { One: { type: 'number' } }
      }),
    /Ambiguous local identifier/u
  )
  for (const reference of [
    '#missing',
    '#/definitions/Missing',
    '#/examples/0',
    '#/definitions/A~2B',
    '#%invalid'
  ]) {
    assert.throws(
      () =>
        normalizeSchemaForTypeGeneration({
          $schema: DIALECT,
          $ref: reference,
          examples: [{}]
        }),
      /Unresolved|Invalid|Malformed/u
    )
  }
})

/** @description Checks the deliberate single-document, Draft 7 support boundary. @returns {Promise<void>} Resolves after unsupported scopes and references fail. */
test('rejects nonlocal references, nested base scopes and unsupported schema dialects', async () => {
  for (const reference of [
    'https://example.test/schema.json',
    'file:///tmp/schema.json',
    '../schema.json',
    'schema.json#Thing'
  ]) {
    await assert.rejects(
      generateDeclaration(source({ $schema: DIALECT, $ref: reference })),
      /Only local/u
    )
  }
  assert.throws(
    () =>
      normalizeSchemaForTypeGeneration({
        $schema: DIALECT,
        definitions: { Child: { $id: 'other-resource.json', type: 'string' } }
      }),
    /Unsupported nested base scope/u
  )
  assert.throws(
    () =>
      normalizeSchemaForTypeGeneration({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object'
      }),
    /Unsupported JSON Schema dialect/u
  )
  assert.throws(
    () =>
      normalizeSchemaForTypeGeneration({
        $schema: DIALECT,
        $dynamicRef: '#Thing'
      }),
    /Unsupported reference keyword/u
  )
})

/** @description Verifies JSON Pointer encoding and legacy filename naming. @returns {void} Returns after normalized references and utility output match expectations. */
test('handles escaped pointer segments, percent-encoded fragments, boolean schemas and legacy names', () => {
  const normalized = normalizeSchemaForTypeGeneration({
    $schema: DIALECT,
    type: 'object',
    properties: {
      first: { $ref: '#/definitions/A~1B~0C' },
      second: { $ref: '#%2Fdefinitions%2FAllowed' }
    },
    definitions: { 'A/B~C': { type: 'string' }, Allowed: true }
  })
  assert.equal(normalized.properties.first.$ref, '#/definitions/A~1B~0C')
  assert.equal(normalized.properties.second.$ref, '#/definitions/Allowed')
  assert.equal(
    schemaFileToTypeName('oscal_assessment-plan_schema.json'),
    'OscalAssessmentPlanSchemaDocument'
  )
})
