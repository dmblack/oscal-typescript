/** @file Declares the pure source-to-TypeScript API independently of application, filesystem and publishing services. */

/** Exact upstream source and explicit expected identity for one independently reusable compilation. */
export interface GenerateDeclarationOptions {
  /** Original UTF-8 schema text; source bytes are never rewritten in place. */
  schemaText: string
  /** Expected lowercase SHA-256, optionally prefixed with sha256:. */
  expectedSha256: string
  /** Original HTTP(S) source URL retained in generated provenance comments. */
  sourceUrl: string
  /** Exported root identifier, defaulting to Document. */
  name?: string
}

/** Successful output identities; unsupported inputs and compiler errors reject instead of substituting an unknown root. */
export interface GeneratedDeclaration {
  /** Complete generated TypeScript declaration text with a terminating LF. */
  declaration: string
  /** SHA-256 of the declaration text. */
  sha256: string
  /** SHA-256 of the original source text. */
  sourceSha256: string
  /** Actual exported root identifier. */
  rootType: string
}

/** Compile verified Draft 7 JSON Schema to declarations; static shape does not replace runtime OSCAL validation. */
export function generateDeclaration(
  options: GenerateDeclarationOptions
): Promise<GeneratedDeclaration>

/** Clone and normalize supported local schema references, rejecting ambiguity and external scopes. */
export function normalizeSchemaForTypeGeneration(
  schema: Record<string, unknown>
): Record<string, unknown>

/** Derive a legacy filename-based label without selecting or changing an OSCAL version. */
export function schemaFileToTypeName(fileName: string): string
