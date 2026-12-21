/**
 * Files the caller hands to the program, and the file the program writes to.
 *
 * Two directions, one rule: a file crosses the boundary as data, never as a
 * command. An input file becomes either its absolute path (the program reads it
 * itself) or its content as one argv element (a program with no file flag), and
 * an output file receives the program's already-redacted stdout.
 *
 * The map is keyed by name and referenced from argv as `{{file:<name>}}`, which
 * keeps the position and the surrounding syntax in the caller's hands. The map
 * itself may live in a JSON file, so a long list of paths never has to be
 * pasted into an argument.
 *
 * This module is the facade; the implementation lives under `src/files/`:
 * `inspect.ts` for coercion and disk checks, `substitute.ts` for placeholder
 * validation and replacement, and `write.ts` for the `outFile` target.
 *
 * @module @kara/dsh-vault-secrets/files
 */

export {
  FILE_MODE,
  MAX_CONTENT_BYTES,
  MAX_MAP_BYTES,
  coerceFiles,
  inspectFiles,
} from './files/inspect.js'
export type {
  CoercedFile,
  CoerceFilesResult,
  InspectFilesResult,
} from './files/inspect.js'
export { substituteFiles, validateFileUsage } from './files/substitute.js'
export type { SubstituteFile, SubstituteFilesResult, ValidateFilesResult } from './files/substitute.js'
export { assertOutFileTarget, writeOutFile } from './files/write.js'
export type { OutFileTargetResult, OutFileWriteResult } from './files/write.js'
