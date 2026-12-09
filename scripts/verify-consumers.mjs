/**
 * @file Verifies packed, independently installed declaration packages with the TypeScript compiler.
 * The consumer is assembled only from local tarballs and is removed after verification.
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'
import { distributionIdentity } from '../src/distributions.mjs'

/** @section Host paths @description Locates the project independently of the caller's working directory. */
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NPM_BINARY = process.platform === 'win32' ? 'npm.cmd' : 'npm'

/**
 * Reads structured package metadata from an explicit filesystem path.
 * @param {string} filePath JSON file path.
 * @returns {Promise<object>} Parsed package or declaration manifest.
 */
async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'))
}

/**
 * Orders paths independently of host locale.
 * @param {string} left First path.
 * @param {string} right Second path.
 * @returns {number} Ascending code-unit comparison.
 */
function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Runs npm without lifecycle scripts or network acquisition.
 * @param {string[]} argumentsList Explicit npm arguments.
 * @param {string} cwd Working directory containing the intended package.
 * @returns {string} Captured standard output, with failures propagated to the caller.
 */
function npm(argumentsList, cwd) {
  return execFileSync(NPM_BINARY, argumentsList, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      npm_config_update_notifier: 'false'
    }
  })
}

/**
 * Validates that every public package export resolves to an actual packed file.
 * @param {object} packageJson Parsed package metadata.
 * @param {Set<string>} packedPaths Actual npm tarball file inventory.
 * @returns {void} Throws for invalid export targets or missing licensing files.
 */
function verifyExports(packageJson, packedPaths) {
  if (!packageJson.exports || typeof packageJson.exports !== 'object') {
    throw new Error(`Missing package exports: ${packageJson.name}.`)
  }
  for (const [specifier, entry] of Object.entries(packageJson.exports)) {
    const target = typeof entry === 'string' ? entry : entry?.types
    if (
      typeof target !== 'string' ||
      !target.startsWith('./') ||
      target.split('/').includes('..') ||
      !packedPaths.has(target.slice(2))
    ) {
      throw new Error(
        `Export ${packageJson.name}${specifier.slice(1)} does not name a shipped file.`
      )
    }
    if (
      specifier !== './manifest.json' &&
      (typeof entry !== 'object' ||
        Object.keys(entry).some(
          /** @param {string} key Export condition. @returns {boolean} Whether this condition could select runtime code. */
          (key) => key !== 'types'
        ) ||
        !target.endsWith('.d.ts'))
    ) {
      throw new Error(
        `Declaration export has a runtime entry: ${packageJson.name}${specifier.slice(1)}.`
      )
    }
  }
  for (const expected of ['LICENSE', 'NOTICE', 'manifest.json', 'index.d.ts']) {
    if (!packedPaths.has(expected))
      throw new Error(`Missing packed file ${expected}: ${packageJson.name}.`)
  }
}

/**
 * Resolves manifest-declared files only within their own package directory.
 * @param {string} directory Distribution package directory.
 * @param {string} relativePath Manifest-local file path.
 * @returns {string} Safe absolute path.
 */
function packageFile(directory, relativePath) {
  if (
    typeof relativePath !== 'string' ||
    path.posix.isAbsolute(relativePath) ||
    relativePath.includes('\\') ||
    relativePath.split('/').some(
      /** @param {string} part Relative path segment. @returns {boolean} Whether this segment is invalid. */
      (part) => !part || part === '.' || part === '..'
    )
  ) {
    throw new Error(`Invalid package-local declaration path: ${relativePath}.`)
  }
  return path.join(directory, relativePath)
}

/**
 * Confirms each declaration ships identically in the complete, matching major and exact-release packages.
 * @param {Array<{directory:string,packageJson:object,manifest:object}>} packages Discovered generated packages.
 * @returns {Promise<void>} Resolves after exact byte comparisons and coverage checks.
 */
async function verifySharedDeclarations(packages) {
  const complete = packages.find(
    /** @param {object} entry Distribution metadata. @returns {boolean} Whether this is the complete package. */
    (entry) => path.basename(entry.directory) === 'all'
  )
  if (!complete || complete.packageJson.name !== 'oscal-typescript')
    throw new Error('The complete oscal-typescript distribution is required.')
  const allRows = new Map()
  for (const row of complete.manifest.declarations ?? []) {
    const key = `${row.tag}/${row.model}`
    if (allRows.has(key)) throw new Error(`Duplicate complete-package declaration: ${key}.`)
    allRows.set(key, row)
  }
  if (allRows.size === 0) throw new Error('The complete distribution contains no declarations.')
  const matched = { major: new Set(), release: new Set() }
  for (const selected of packages) {
    if (selected === complete) continue
    const identity = distributionIdentity(path.basename(selected.directory))
    if (
      !identity ||
      identity.kind === 'all' ||
      selected.packageJson.name !== identity.name ||
      selected.packageJson.version !== complete.packageJson.version
    )
      throw new Error('Distribution identity or snapshot version does not match its directory.')
    const expected = [...allRows.values()].filter(
      /** @param {object} row Complete-package declaration. @returns {boolean} Whether this narrower package must include it. */
      (row) =>
        identity.kind === 'major'
          ? row.tag.startsWith(`v${identity.major}.`)
          : row.tag === identity.tag
    )
    if (!expected.length || selected.manifest.declarations?.length !== expected.length)
      throw new Error(`Incomplete ${identity.kind} distribution: ${identity.name}.`)
    for (const row of selected.manifest.declarations ?? []) {
      const key = `${row.tag}/${row.model}`
      const fullRow = allRows.get(key)
      if (
        !fullRow ||
        !(identity.kind === 'major'
          ? row.tag.startsWith(`v${identity.major}.`)
          : row.tag === identity.tag) ||
        matched[identity.kind].has(key) ||
        fullRow.sourceSha256 !== row.sourceSha256
      ) {
        throw new Error(`${identity.kind} distribution contains an unmatched declaration: ${key}.`)
      }
      const fullBytes = await readFile(packageFile(complete.directory, fullRow.path))
      const majorBytes = await readFile(packageFile(selected.directory, row.path))
      if (!fullBytes.equals(majorBytes))
        throw new Error(`Declaration bytes differ between distributions: ${key}.`)
      matched[identity.kind].add(key)
    }
  }
  if (matched.major.size !== allRows.size || matched.release.size !== allRows.size)
    throw new Error(
      'Major and exact-release distributions must each cover the complete declaration set.'
    )
}

/**
 * Writes an npm lock containing only the exact verified local declaration tarballs.
 * @param {string} consumer Temporary standalone consumer directory.
 * @param {Array<{packageJson:object,tarball:string,integrity:string}>} packages Packed zero-dependency packages.
 * @returns {Promise<void>} Resolves after package.json and its complete lock are written.
 */
async function writeConsumerLock(consumer, packages) {
  const dependencies = {}
  const locked = {}
  for (const entry of packages) {
    const specifier = pathToFileURL(entry.tarball).href
    dependencies[entry.packageJson.name] = specifier
    locked[`node_modules/${entry.packageJson.name}`] = {
      version: entry.packageJson.version,
      resolved: specifier,
      integrity: entry.integrity,
      license: entry.packageJson.license
    }
  }
  const packageJson = {
    name: 'oscal-typescript-isolated-consumer',
    version: '0.0.0',
    private: true,
    type: 'module',
    dependencies
  }
  const lock = {
    name: packageJson.name,
    version: packageJson.version,
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': {
        name: packageJson.name,
        version: packageJson.version,
        dependencies
      },
      ...locked
    }
  }
  await writeFile(path.join(consumer, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`)
  await writeFile(path.join(consumer, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`)
}

/**
 * Compiles type-only consumer imports and rejects unknown, any, or permissive document roots.
 * Every exact release/model subpath is imported from every installed distribution.
 * @param {string} consumer Temporary directory containing installed tarballs.
 * @param {Array<{packageJson:object,manifest:object}>} packages Installed package identities and coverage.
 * @returns {Promise<number>} Number of verified exact-version model imports.
 */
async function compileConsumer(consumer, packages) {
  const lines = ['/** Isolated compile-time coverage of every exact-version Document export. */']
  const complete = packages.find(
    /** @param {object} entry Installed package. @returns {boolean} Whether it contains every supported release. */
    (entry) => entry.packageJson.name === 'oscal-typescript'
  )
  let count = 0
  for (const entry of packages) {
    const packageIndex = count
    lines.push(`import type * as Package_${packageIndex} from '${entry.packageJson.name}';`)
    const covered = new Set(
      entry.manifest.declarations.map(
        /** @param {object} row Package-local declaration. @returns {string} Exact release/model identity. */
        (row) => `${row.tag}/${row.model}`
      )
    )
    const excluded = complete.manifest.declarations.find(
      /** @param {object} row Complete-package declaration. @returns {boolean} Whether this package must exclude it. */
      (row) => !covered.has(`${row.tag}/${row.model}`)
    )
    if (excluded) {
      lines.push('/** A release outside the selected package coverage must remain unavailable. */')
      lines.push(
        '// @ts-expect-error This exact OSCAL release is not included in the selected package.'
      )
      lines.push(
        `import type { Document as Excluded_${packageIndex} } from '${entry.packageJson.name}/${excluded.tag}/${excluded.model}';`
      )
    }
    for (const release of entry.manifest.releases ?? []) {
      lines.push(
        `import type * as Release_${packageIndex}_${release.tag.replaceAll('.', '_')} from '${entry.packageJson.name}/${release.tag}';`
      )
    }
    for (const row of entry.manifest.declarations ?? []) {
      const exportKey = `./${row.tag}/${row.model}`
      if (entry.packageJson.exports[exportKey]?.types !== `./${row.path}`)
        throw new Error(
          `Missing exact-version Document export: ${entry.packageJson.name}/${row.tag}/${row.model}.`
        )
      lines.push(
        `import type { Document as Document_${count} } from '${entry.packageJson.name}/${row.tag}/${row.model}';`
      )
      lines.push(`type Root_${count} = Document_${count};`)
      const namespace = row.model
        .split('-')
        .map(
          /** @param {string} part Model-name segment. @returns {string} Type namespace segment. */
          (part) => part[0].toUpperCase() + part.slice(1)
        )
        .join('')
      const releaseNamespace = row.tag.replaceAll('.', '_')
      lines.push(
        `type PackageIndex_${count} = Package_${packageIndex}.${releaseNamespace}.${namespace}.Document;`
      )
      lines.push(
        `type ReleaseIndex_${count} = Release_${packageIndex}_${releaseNamespace}.${namespace}.Document;`
      )
      lines.push('/** An unrelated JSON root must not satisfy an OSCAL Document. */')
      lines.push(
        '// @ts-expect-error Deliberately invalid root verifies the emitted Document remains constrained.'
      )
      lines.push(
        `const rejected_${count}: Root_${count} = { __oscal_typescript_invalid_root__: true };`
      )
      count += 1
    }
  }
  const inputPath = path.join(consumer, 'consumer.mts')
  await writeFile(inputPath, `${lines.join('\n')}\n`)
  const program = ts.createProgram([inputPath], {
    strict: true,
    noEmit: true,
    skipLibCheck: false,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    types: []
  })
  const diagnostics = ts.getPreEmitDiagnostics(program)
  if (diagnostics.length > 0) {
    throw new Error(
      ts.formatDiagnosticsWithColorAndContext(diagnostics, {
        /** @param {string} fileName Compiler source path. @returns {string} Unchanged diagnostic path. */
        getCanonicalFileName: (fileName) => fileName,
        /** @returns {string} Isolated consumer directory for diagnostics. */
        getCurrentDirectory: () => consumer,
        /** @returns {string} Stable diagnostic line ending. */
        getNewLine: () => '\n'
      })
    )
  }
  const checker = program.getTypeChecker()
  const source = program.getSourceFile(inputPath)
  let checked = 0
  for (const statement of source.statements) {
    if (!ts.isTypeAliasDeclaration(statement) || !/^Root_\d+$/u.test(statement.name.text)) continue
    const type = checker.getTypeAtLocation(statement)
    if ((type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) {
      throw new Error(`Unconstrained document export: ${statement.name.text}.`)
    }
    checked += 1
  }
  if (checked !== count)
    throw new Error('Not every Document export received a compiler type check.')
  return count
}

/**
 * Packs actual output, installs it with an offline lock, and verifies consumer-facing declarations.
 * @param {object} [options] Explicit distribution location.
 * @param {string} [options.output] Build output root, defaulting to the project's dist directory.
 * @returns {Promise<{packages:number,imports:number}>} Verified package and exact-version import counts.
 */
export async function verifyConsumers({ output = path.join(PROJECT_ROOT, 'dist') } = {}) {
  const outputRoot = await realpath(output)
  const entries = await readdir(outputRoot, { withFileTypes: true })
  const names = entries
    .filter(
      /** @param {import('node:fs').Dirent} entry Output directory entry. @returns {boolean} Whether this is a generated package. */
      (entry) => entry.isDirectory() && distributionIdentity(entry.name) !== null
    )
    .map(
      /** @param {import('node:fs').Dirent} entry Selected package directory. @returns {string} Package-local directory name. */
      (entry) => entry.name
    )
    .sort(compareText)
  const packages = []
  for (const name of names) {
    const directory = path.join(outputRoot, name)
    const packageJson = await readJson(path.join(directory, 'package.json'))
    const manifest = await readJson(path.join(directory, 'manifest.json'))
    if (
      Object.keys(packageJson.dependencies ?? {}).length > 0 ||
      Object.keys(packageJson.optionalDependencies ?? {}).length > 0
    ) {
      throw new Error(
        `Declaration distribution unexpectedly has runtime dependencies: ${packageJson.name}.`
      )
    }
    packages.push({ directory, packageJson, manifest })
  }
  await verifySharedDeclarations(packages)
  const temporary = await mkdtemp(path.join(tmpdir(), 'oscal-typescript-consumer-'))
  try {
    for (const entry of packages) {
      const result = JSON.parse(
        npm(
          ['pack', '--json', '--ignore-scripts', '--offline', '--pack-destination', temporary],
          entry.directory
        )
      )
      if (result.length !== 1)
        throw new Error(`Expected one packed tarball: ${entry.packageJson.name}.`)
      const packedPaths = new Set(
        result[0].files.map(
          /** @param {{path:string}} file npm-packed file inventory row. @returns {string} Included package-local path. */
          (file) => file.path
        )
      )
      verifyExports(entry.packageJson, packedPaths)
      for (const release of entry.manifest.releases ?? []) {
        if (!packedPaths.has(`notices/${release.tag}.LICENSE.md`))
          throw new Error(`Missing packed upstream notice: ${release.tag}.`)
      }
      entry.tarball = path.join(temporary, result[0].filename)
      entry.integrity = `sha512-${createHash('sha512')
        .update(await readFile(entry.tarball))
        .digest('base64')}`
      if (entry.integrity !== result[0].integrity)
        throw new Error(`Packed tarball integrity mismatch: ${entry.packageJson.name}.`)
    }
    await writeConsumerLock(temporary, packages)
    npm(['ci', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], temporary)
    const imports = await compileConsumer(temporary, packages)
    return { packages: packages.length, imports }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

/**
 * Parses the single supported CLI option without changing process-global directory state.
 * @param {string[]} argumentsList CLI arguments following the script name.
 * @returns {{output:string}} Resolved build output location.
 */
function parseArguments(argumentsList) {
  if (argumentsList.length === 0) return { output: path.join(PROJECT_ROOT, 'dist') }
  if (argumentsList.length !== 2 || argumentsList[0] !== '--output' || !argumentsList[1]) {
    throw new Error('Usage: node scripts/verify-consumers.mjs [--output DIRECTORY]')
  }
  return { output: path.resolve(argumentsList[1]) }
}

/** @section CLI execution @description Runs verification only when invoked as the entry-point script. */
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const result = await verifyConsumers(parseArguments(process.argv.slice(2)))
  process.stdout.write(
    `Verified ${result.imports} exact-version model imports from ${result.packages} independently packed and installed declaration packages.\n`
  )
}
