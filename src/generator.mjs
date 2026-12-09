/**
 * @fileoverview Pure, digest-verified OSCAL JSON Schema to TypeScript compilation.
 * The compiler input is cloned; authored source bytes and documentation remain authoritative.
 */
import { createHash } from 'node:crypto'
import { compile } from 'json-schema-to-typescript'

/** @section Dialect and traversal policy @description Limits interpretation to Draft 7 schema locations. */
const DIALECTS = new Set([
  'http://json-schema.org/draft-07/schema#',
  'https://json-schema.org/draft-07/schema#',
  'http://json-schema.org/draft-07/schema',
  'https://json-schema.org/draft-07/schema'
])
const MAP_KEYWORDS = new Set(['definitions', '$defs', 'properties', 'patternProperties'])
const SINGLE_KEYWORDS = new Set([
  'additionalItems',
  'additionalProperties',
  'contains',
  'propertyNames',
  'not',
  'if',
  'then',
  'else'
])
const ARRAY_KEYWORDS = new Set(['allOf', 'anyOf', 'oneOf'])
const JSON_TYPES = new Set(['null', 'boolean', 'object', 'array', 'number', 'integer', 'string'])
const RESERVED_NAMES = new Set([
  'any',
  'boolean',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'declare',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'infer',
  'instanceof',
  'interface',
  'keyof',
  'let',
  'module',
  'namespace',
  'never',
  'new',
  'null',
  'number',
  'object',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'string',
  'super',
  'switch',
  'symbol',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'unknown',
  'var',
  'void',
  'while',
  'with',
  'yield'
])

/**
 * Tests for a JSON object without treating arrays as schema objects.
 * @param {unknown} value - Candidate JSON value.
 * @returns {boolean} Whether the candidate is a non-null, non-array object.
 */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Encodes one property name as an RFC 6901 JSON Pointer segment.
 * @param {string} value - Exact property name.
 * @returns {string} Escaped pointer segment.
 */
function pointerSegment(value) {
  return value.replace(/~/gu, '~0').replace(/\//gu, '~1')
}

/**
 * Builds the location of one child in a document-relative JSON Pointer.
 * @param {string} pointer - Parent pointer, beginning with '#'.
 * @param {string | number} key - Child member or array index.
 * @returns {string} Child pointer.
 */
function childPointer(pointer, key) {
  return `${pointer}/${pointerSegment(String(key))}`
}

/**
 * Visits only schema-valued Draft 7 keyword locations, never arbitrary annotation data.
 * `$defs` is accepted as a local definition container for NIST compatibility, without
 * asserting support for the 2019-09 or 2020-12 dialects.
 * @param {object | boolean} node - Schema at this position.
 * @param {string} pointer - Document-relative schema location.
 * @param {(node: object | boolean, pointer: string) => void} visit - Schema visitor.
 * @returns {void} Visits the complete supported schema graph in source order.
 */
function walkSchema(node, pointer, visit) {
  if (typeof node !== 'boolean' && !isObject(node)) {
    throw new TypeError(`Expected a schema object or boolean at ${pointer}`)
  }
  visit(node, pointer)
  if (typeof node === 'boolean') return

  for (const [keyword, value] of Object.entries(node)) {
    const keywordPointer = childPointer(pointer, keyword)
    if (MAP_KEYWORDS.has(keyword)) {
      if (!isObject(value)) throw new TypeError(`Expected a schema map at ${keywordPointer}`)
      for (const [key, child] of Object.entries(value)) {
        walkSchema(child, childPointer(keywordPointer, key), visit)
      }
    } else if (SINGLE_KEYWORDS.has(keyword)) {
      walkSchema(value, keywordPointer, visit)
    } else if (ARRAY_KEYWORDS.has(keyword) || (keyword === 'items' && Array.isArray(value))) {
      if (!Array.isArray(value)) throw new TypeError(`Expected a schema array at ${keywordPointer}`)
      for (let index = 0; index < value.length; index += 1) {
        walkSchema(value[index], childPointer(keywordPointer, index), visit)
      }
    } else if (keyword === 'items') {
      walkSchema(value, keywordPointer, visit)
    } else if (keyword === 'dependencies') {
      if (!isObject(value)) throw new TypeError(`Expected a dependency map at ${keywordPointer}`)
      for (const [key, child] of Object.entries(value)) {
        if (!Array.isArray(child)) walkSchema(child, childPointer(keywordPointer, key), visit)
      }
    }
  }
}

/**
 * Decodes a local URI fragment while rejecting malformed percent escapes.
 * @param {string} reference - Reference beginning with '#'.
 * @param {string} location - Source location for diagnostics.
 * @returns {string} Decoded fragment without '#'.
 */
function decodeFragment(reference, location) {
  try {
    return decodeURIComponent(reference.slice(1))
  } catch {
    throw new TypeError(`Malformed URI fragment at ${location}: ${reference}`)
  }
}

/**
 * Canonicalizes a decoded JSON Pointer fragment and validates its escaping.
 * @param {string} fragment - Empty root fragment or slash-prefixed pointer.
 * @param {string} location - Diagnostic source location.
 * @returns {string} Canonical document-relative JSON Pointer.
 */
function canonicalPointer(fragment, location) {
  if (fragment === '') return '#'
  const segments = fragment.slice(1).split('/')
  let result = '#'
  for (const segment of segments) {
    if (/~(?:[^01]|$)/u.test(segment)) {
      throw new TypeError(`Invalid JSON Pointer escape at ${location}`)
    }
    result = childPointer(result, segment.replace(/~1/gu, '/').replace(/~0/gu, '~'))
  }
  return result
}

/**
 * Registers one unambiguous fragment identifier or compatibility definition alias.
 * @param {Map<string, string>} anchors - Identifier-to-pointer index.
 * @param {string} identifier - Decoded local identifier.
 * @param {string} pointer - Target schema location.
 * @returns {void} Records the identifier or rejects conflicting declarations.
 */
function registerAnchor(anchors, identifier, pointer) {
  const previous = anchors.get(identifier)
  if (previous !== undefined && previous !== pointer) {
    throw new TypeError(`Ambiguous local identifier ${identifier}: ${previous} and ${pointer}`)
  }
  anchors.set(identifier, pointer)
}

/**
 * Prevents the reference parser from interpreting literal annotation and instance data as schemas.
 * The keyword grammar also works when a referenced schema appears at a different source path.
 * @param {string} pointer - Parser-supplied document-relative path.
 * @returns {boolean} Whether dereferencing must stop at this non-schema path.
 */
function excludeNonSchemaPath(pointer) {
  if (pointer === '#') return false
  const segments = pointer.slice(2).split('/')
  let state = 'schema'
  for (const segment of segments) {
    if (state === 'map' || state === 'array') {
      state = 'schema'
      continue
    }
    if (state === 'items') {
      state = 'schema'
      if (/^(?:0|[1-9][0-9]*)$/u.test(segment)) continue
    }
    if (MAP_KEYWORDS.has(segment) || segment === 'dependencies') state = 'map'
    else if (ARRAY_KEYWORDS.has(segment)) state = 'array'
    else if (segment === 'items') state = 'items'
    else if (!SINGLE_KEYWORDS.has(segment)) return true
  }
  return false
}

/**
 * Normalizes historical NIST local anchors into checked JSON Pointers on a cloned schema.
 * Only Draft 7 and local references are supported. Nested non-fragment resource identifiers,
 * unsupported dialects, ambiguous identifiers and unresolved references fail before compilation.
 * @param {object} schema - Parsed authoritative JSON Schema, left unchanged.
 * @returns {object} Independent compiler input with equivalent local reference targets.
 */
export function normalizeSchemaForTypeGeneration(schema) {
  if (!isObject(schema)) throw new TypeError('The root JSON Schema must be an object')
  if (!DIALECTS.has(schema.$schema)) {
    throw new TypeError(`Unsupported JSON Schema dialect: ${String(schema.$schema)}`)
  }
  const cloned = structuredClone(schema)
  const anchors = new Map()
  const schemaPointers = new Set()

  /**
   * Indexes supported schema positions and validates resource scope declarations.
   * @param {object | boolean} node - Current schema.
   * @param {string} pointer - Its document-relative location.
   * @returns {void} Populates immutable reference identities for the second pass.
   */
  function indexSchema(node, pointer) {
    schemaPointers.add(pointer)
    if (typeof node === 'boolean') return
    if ('type' in node) {
      const types = Array.isArray(node.type) ? node.type : [node.type]
      if (types.length === 0 || new Set(types).size !== types.length) {
        throw new TypeError(`Invalid JSON Schema type at ${pointer}`)
      }
      for (const type of types) {
        if (!JSON_TYPES.has(type))
          throw new TypeError(`Invalid JSON Schema type at ${pointer}: ${String(type)}`)
      }
    }
    if ('$schema' in node && !DIALECTS.has(node.$schema)) {
      throw new TypeError(`Unsupported nested JSON Schema dialect at ${pointer}`)
    }
    if ('$dynamicRef' in node || '$recursiveRef' in node) {
      throw new TypeError(`Unsupported reference keyword at ${pointer}`)
    }
    if (typeof node.id === 'string' && typeof node.$id === 'string' && node.id !== node.$id) {
      throw new TypeError(`Conflicting id and $id declarations at ${pointer}`)
    }
    for (const keyword of ['id', '$id']) {
      if (!(keyword in node)) continue
      const identifier = node[keyword]
      if (typeof identifier !== 'string' || identifier.length === 0) {
        throw new TypeError(`Invalid ${keyword} at ${pointer}`)
      }
      if (!identifier.startsWith('#')) {
        if (pointer !== '#')
          throw new TypeError(`Unsupported nested base scope at ${pointer}: ${identifier}`)
        continue
      }
      const fragment = decodeFragment(identifier, pointer)
      if (fragment.startsWith('/') || fragment === '') {
        if (canonicalPointer(fragment, pointer) !== pointer) {
          throw new TypeError(`Fragment identifier does not identify its own schema at ${pointer}`)
        }
      } else {
        registerAnchor(anchors, fragment, pointer)
      }
    }
    if ('$anchor' in node) {
      if (typeof node.$anchor !== 'string' || !/^[A-Za-z_][A-Za-z0-9._:-]*$/u.test(node.$anchor)) {
        throw new TypeError(`Invalid local $anchor at ${pointer}`)
      }
      registerAnchor(anchors, node.$anchor, pointer)
    }
    for (const keyword of ['definitions', '$defs']) {
      if (!isObject(node[keyword])) continue
      for (const key of Object.keys(node[keyword])) {
        registerAnchor(anchors, key, childPointer(childPointer(pointer, keyword), key))
      }
    }
  }

  /**
   * Resolves each formal schema reference against the complete local index.
   * @param {object | boolean} node - Current schema.
   * @param {string} pointer - Its document-relative location.
   * @returns {void} Rewrites only verified local schema references on the clone.
   */
  function rewriteSchemaReference(node, pointer) {
    if (typeof node === 'boolean' || !('$ref' in node)) return
    if (typeof node.$ref !== 'string' || !node.$ref.startsWith('#')) {
      throw new TypeError(
        `Only local schema references are supported at ${pointer}: ${String(node.$ref)}`
      )
    }
    const fragment = decodeFragment(node.$ref, pointer)
    const target =
      fragment === '' || fragment.startsWith('/')
        ? canonicalPointer(fragment, pointer)
        : anchors.get(fragment)
    if (target === undefined || !schemaPointers.has(target)) {
      throw new TypeError(`Unresolved local schema reference at ${pointer}: ${node.$ref}`)
    }
    node.$ref = target
  }

  walkSchema(cloned, '#', indexSchema)
  walkSchema(cloned, '#', rewriteSchemaReference)
  return cloned
}

/**
 * Derives the legacy filename-based declaration label without selecting a release or model.
 * @param {string} fileName - Original JSON Schema asset filename.
 * @returns {string} PascalCase legacy document label.
 */
export function schemaFileToTypeName(fileName) {
  if (typeof fileName !== 'string' || fileName.length === 0)
    throw new TypeError('A schema filename is required')
  const words = fileName
    .replace(/\.json$/u, '')
    .replace(/[^a-zA-Z0-9]+/gu, ' ')
    .trim()
    .split(/\s+/u)
  let result = ''
  for (const word of words) {
    if (word) result += word[0].toUpperCase() + word.slice(1)
  }
  return `${result}Document`
}

/**
 * Computes the SHA-256 identity of exact UTF-8 text without reading external resources.
 * @param {string} value - Exact text to hash.
 * @returns {string} Lowercase hexadecimal digest.
 */
function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

/**
 * Compiles a verified NIST schema into declarations with a stable exported root name.
 * This function performs no filesystem or network I/O. Declarations describe JSON shape;
 * assignability does not establish OSCAL schema or Metaschema validation.
 * @param {{schemaText: string, expectedSha256: string, sourceUrl: string, name?: string}} options - Exact source bytes as UTF-8 text, their trusted digest, provenance URL and desired root identifier.
 * @returns {Promise<{declaration: string, sha256: string, sourceSha256: string, rootType: string}>} Deterministic declarations and their source/output identities.
 */
export async function generateDeclaration({
  schemaText,
  expectedSha256,
  sourceUrl,
  name = 'Document'
}) {
  if (typeof schemaText !== 'string')
    throw new TypeError('schemaText must contain exact UTF-8 source text')
  const expected = typeof expectedSha256 === 'string' ? expectedSha256.replace(/^sha256:/u, '') : ''
  if (!/^[0-9a-f]{64}$/u.test(expected))
    throw new TypeError('expectedSha256 must be a lowercase SHA-256 digest')
  const sourceSha256 = sha256(schemaText)
  if (sourceSha256 !== expected)
    throw new Error(`Source SHA-256 mismatch: expected ${expected}, received ${sourceSha256}`)
  if (
    typeof sourceUrl !== 'string' ||
    !/^https?:\/\/[^\s]+$/u.test(sourceUrl) ||
    sourceUrl.includes('*/')
  ) {
    throw new TypeError('sourceUrl must be a safe, absolute HTTP(S) provenance URL')
  }
  if (
    typeof name !== 'string' ||
    !/^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(name) ||
    RESERVED_NAMES.has(name)
  ) {
    throw new TypeError('name must be a non-reserved TypeScript identifier')
  }
  const schema = normalizeSchemaForTypeGeneration(JSON.parse(schemaText.replace(/^\uFEFF/u, '')))
  const rootIdentity = schema.$id ?? schema.id ?? name

  /**
   * Overrides only the root schema name, retaining NIST names and documentation elsewhere.
   * @param {object} candidate - Compiler-linked schema node.
   * @returns {string | undefined} Requested root name when this is the root resource.
   */
  function rootName(candidate) {
    return candidate.$id === rootIdentity ? name : undefined
  }

  const compiled = await compile(schema, name, {
    cwd: '/',
    bannerComment: `/** Generated from ${sourceUrl} (sha256:${sourceSha256}). JSON shape declarations; runtime validation remains separate. */`,
    customName: rootName,
    unreachableDefinitions: true,
    $refOptions: {
      resolve: { file: false, http: false, external: false },
      parse: { json: false, yaml: false, text: false, binary: false },
      dereference: { excludedPathMatcher: excludeNonSchemaPath }
    },
    style: { singleQuote: true, endOfLine: 'lf' }
  })
  const declaration = `${compiled.trim()}\n`
  const escapedName = name.replace(/[$]/gu, '\\$&')
  if (
    !new RegExp(`^export (?:interface|type) ${escapedName}(?:[\\s=<{])`, 'mu').test(declaration)
  ) {
    throw new Error(`Compiler did not emit the requested exported root type ${name}`)
  }
  return {
    declaration,
    sha256: sha256(declaration),
    sourceSha256,
    rootType: name
  }
}
