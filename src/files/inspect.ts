/**
 * Input files a caller declares for one program run, and their inspection.
 *
 * A file crosses the boundary as data, never as a command. Every declared file
 * is checked on disk before the vault is read, and content-mode files are
 * loaded once so the substitution step can place their text as one argument.
 *
 * @module @kara/dsh-vault-secrets/files/inspect
 */

import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { tunables } from '../config-loader.js'
import type { FileMode, InspectedFile } from '../types.js'

/** How one file reaches the program. */
export const FILE_MODE = Object.freeze({
  /** The program receives the absolute path and reads the file itself. */
  path: 'path',
  /** The program receives the file's content as one argument. */
  content: 'content',
} as const)

/**
 * Ceiling for one content-mode file. A single argv element has to stay below
 * Linux `MAX_ARG_STRLEN` (131072 bytes), and the prefix a caller may glue to the
 * placeholder needs room too.
 */
export const MAX_CONTENT_BYTES = tunables.limits.fileContentBytes

/** Ceiling for the JSON file that may carry the map, which only holds paths and modes. */
export const MAX_MAP_BYTES = tunables.limits.filesMapBytes

/** Names a placeholder may carry, and the shape of the map keys. */
const NAME = /^[A-Za-z0-9._-]+$/

/** One declared file after argument coercion, before it is inspected on disk. */
export interface CoercedFile {
  readonly name: string
  readonly path: string
  readonly mode: FileMode
}

/** Outcome of normalizing the `files` argument. */
export type CoerceFilesResult =
  | { readonly ok: true; readonly entries: Map<string, CoercedFile>; readonly source?: string }
  | { readonly ok: false; readonly reason: string }

/** Outcome of inspecting every declared file on disk. */
export type InspectFilesResult =
  | { readonly ok: true; readonly files: Map<string, InspectedFile> }
  | { readonly ok: false; readonly reason: string }

/**
 * Read the machine error code of an unknown thrown value, when it carries one.
 *
 * @param error - thrown value
 * @returns the string code, for example `ENOENT`, or `undefined`
 */
export function errorCodeOf(error: unknown): string | undefined {
  if (error === null || typeof error !== 'object') return undefined
  const code = Reflect.get(error, 'code')
  return typeof code === 'string' ? code : undefined
}

/**
 * One short reason from an error, keeping the system code the reader can act on.
 *
 * @param error - thrown value
 * @returns a short reason with the system code when one is present
 */
export function reasonOf(error: unknown): string {
  const code = errorCodeOf(error) ?? ''
  const message =
    error !== null && typeof error === 'object' && typeof Reflect.get(error, 'message') === 'string'
      ? String(Reflect.get(error, 'message'))
      : String(error)
  return code.length > 0 ? `${code} (${message})` : message
}

/**
 * The shape of a value, for a refusal that says what arrived.
 *
 * @param value - value whose shape is described
 * @returns `null`, `a list`, or the `typeof` name
 */
function describeShape(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'a list'
  return typeof value
}

/**
 * Decode a file as UTF-8 text, refusing what cannot be an argument.
 *
 * A NUL byte makes `spawn` throw, and an invalid sequence decodes to U+FFFD,
 * which silently changes the content. Both are refused instead of repaired.
 *
 * @param buffer - file content
 * @returns the decoded text, or why it cannot become one argument
 */
function decodeUtf8(buffer: Buffer): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: string } {
  if (buffer.includes(0)) return { ok: false, reason: 'it contains a NUL byte' }
  const text = buffer.toString('utf8')
  if (Buffer.byteLength(text, 'utf8') !== buffer.length) return { ok: false, reason: 'it is not valid UTF-8' }
  return { ok: true, text }
}

/**
 * Normalize one entry of the map.
 *
 * @param entry - raw entry value, a path or `{path, mode}`
 * @param name - map key the entry is declared under
 * @param what - prefix naming the argument in a refusal
 * @returns the normalized file entry, or why it was refused
 */
function coerceEntry(
  entry: unknown,
  name: string,
  what: string,
): { readonly ok: true; readonly entry: CoercedFile } | { readonly ok: false; readonly reason: string } {
  if (typeof entry === 'string') {
    const path = entry.trim()
    if (path.length === 0) return { ok: false, reason: `${what}: the file for "${name}" is empty` }
    if (!isAbsolute(path)) {
      return { ok: false, reason: `${what}: the file for "${name}" is ${JSON.stringify(path)}, not an absolute path` }
    }
    if (path.includes('\0')) return { ok: false, reason: `${what}: the file for "${name}" contains a NUL byte` }
    return { ok: true, entry: { name, path, mode: FILE_MODE.path } }
  }
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    return { ok: false, reason: `${what}: the file for "${name}" must be a path or {path, mode}, received ${describeShape(entry)}` }
  }
  // The plain-object guard above makes the record view safe; every field is
  // still narrowed individually below.
  const record = entry as Record<string, unknown>
  const unknown = Object.keys(record).find((key) => key !== 'path' && key !== 'mode')
  if (unknown !== undefined) {
    return { ok: false, reason: `${what}: the file for "${name}" has an unknown field "${unknown}"; accepted fields are path and mode` }
  }
  if (typeof record.path !== 'string' || record.path.trim().length === 0) {
    return { ok: false, reason: `${what}: the file for "${name}" needs a path` }
  }
  const path = record.path.trim()
  if (!isAbsolute(path)) {
    return { ok: false, reason: `${what}: the file for "${name}" is ${JSON.stringify(path)}, not an absolute path` }
  }
  if (path.includes('\0')) return { ok: false, reason: `${what}: the file for "${name}" contains a NUL byte` }
  const mode = record.mode === undefined ? FILE_MODE.path : String(record.mode).trim()
  if (mode !== FILE_MODE.path && mode !== FILE_MODE.content) {
    return { ok: false, reason: `${what}: the mode for "${name}" is ${JSON.stringify(record.mode)}, must be "path" or "content"` }
  }
  return { ok: true, entry: { name, path, mode } }
}

/**
 * Normalize a map of name to file.
 *
 * @param value - raw map object
 * @param what - prefix naming the argument in a refusal
 * @returns the normalized entries, or why the map was refused
 */
function coerceMap(
  value: unknown,
  what: string,
): { readonly ok: true; readonly entries: Map<string, CoercedFile> } | { readonly ok: false; readonly reason: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: `${what} must be a map of name to file, received ${describeShape(value)}` }
  }
  // The plain-object guard above makes the record view safe.
  const record = value as Record<string, unknown>
  const entries = new Map<string, CoercedFile>()
  for (const [name, entry] of Object.entries(record)) {
    if (!NAME.test(name)) {
      return { ok: false, reason: `${what} has an invalid name ${JSON.stringify(name)}; names are letters, digits, dot, dash and underscore` }
    }
    const normalized = coerceEntry(entry, name, what)
    if (normalized.ok !== true) return normalized
    entries.set(name, normalized.entry)
  }
  return { ok: true, entries }
}

/**
 * Read the map from a JSON file. The file may only carry paths and modes.
 *
 * @param path - absolute path of the JSON map file
 * @returns the normalized entries and the source path, or why it was refused
 */
function coerceMapFile(
  path: string,
): { readonly ok: true; readonly entries: Map<string, CoercedFile>; readonly source: string } | { readonly ok: false; readonly reason: string } {
  if (!isAbsolute(path)) {
    return {
      ok: false,
      reason: `files points at ${JSON.stringify(path)}, which is not an absolute path; use the map itself or an absolute JSON path`,
    }
  }
  let stats
  try {
    stats = statSync(path)
  } catch {
    return { ok: false, reason: `the files map does not exist: ${path}` }
  }
  if (!stats.isFile()) return { ok: false, reason: `the files map is not a regular file: ${path}` }
  if (stats.size > MAX_MAP_BYTES) {
    return { ok: false, reason: `the files map is ${stats.size} bytes, over the ${MAX_MAP_BYTES} byte ceiling: ${path}` }
  }
  let buffer: Buffer
  try {
    buffer = readFileSync(path)
  } catch (error) {
    return { ok: false, reason: `the files map could not be read: ${path}: ${reasonOf(error)}` }
  }
  const decoded = decodeUtf8(buffer)
  if (decoded.ok !== true) return { ok: false, reason: `the files map is not text this tool can parse: ${path}: ${decoded.reason}` }
  let parsed: unknown
  try {
    parsed = JSON.parse(decoded.text)
  } catch (error) {
    return { ok: false, reason: `the files map is not valid JSON: ${path}: ${reasonOf(error)}` }
  }
  const mapped = coerceMap(parsed, `the files map ${path}`)
  if (mapped.ok !== true) return mapped
  return { ok: true, entries: mapped.entries, source: path }
}

/**
 * Normalize the `files` argument: a map, the same map serialized as JSON, or the
 * absolute path of a JSON file that holds it.
 *
 * The disambiguation is the leading brace: an absolute path never starts with
 * one, so a string that does is the map itself.
 *
 * @param raw - `files` argument as the tool received it
 * @returns normalized entries and an optional map source, or why it was refused
 */
export function coerceFiles(raw: unknown): CoerceFilesResult {
  if (raw === undefined || raw === null) return { ok: true, entries: new Map() }
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (text.length === 0) return { ok: true, entries: new Map() }
    if (text.startsWith('{') || text.startsWith('[')) {
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        return {
          ok: false,
          reason: 'files arrived as text that is not valid JSON; send a map like {"body":"/abs/body.md"}, or the absolute path of a JSON file that holds one',
        }
      }
      return coerceMap(parsed, 'files')
    }
    return coerceMapFile(text)
  }
  return coerceMap(raw, 'files')
}

/**
 * Check every declared file before the vault is read, and load what content mode needs.
 *
 * @param entries - normalized files from {@link coerceFiles}
 * @returns inspected files in declaration order, or why one was refused
 */
export function inspectFiles(entries: ReadonlyMap<string, CoercedFile>): InspectFilesResult {
  const files = new Map<string, InspectedFile>()
  for (const entry of entries.values()) {
    let stats
    try {
      stats = statSync(entry.path)
    } catch {
      return { ok: false, reason: `the file "${entry.name}" does not exist: ${entry.path}` }
    }
    if (!stats.isFile()) return { ok: false, reason: `the file "${entry.name}" is not a regular file: ${entry.path}` }
    try {
      accessSync(entry.path, constants.R_OK)
    } catch {
      return { ok: false, reason: `the file "${entry.name}" is not readable: ${entry.path}` }
    }
    const file: { name: string; path: string; mode: FileMode; bytes: number; content?: string } = {
      name: entry.name,
      path: entry.path,
      mode: entry.mode,
      bytes: stats.size,
    }
    if (entry.mode === FILE_MODE.content) {
      if (stats.size > MAX_CONTENT_BYTES) {
        return {
          ok: false,
          reason: `the file "${entry.name}" is ${stats.size} bytes, over the ${MAX_CONTENT_BYTES} byte ceiling for content mode; use mode "path"`,
        }
      }
      let buffer: Buffer
      try {
        buffer = readFileSync(entry.path)
      } catch (error) {
        return { ok: false, reason: `the file "${entry.name}" could not be read: ${entry.path}: ${reasonOf(error)}` }
      }
      const decoded = decodeUtf8(buffer)
      if (decoded.ok !== true) {
        return { ok: false, reason: `the file "${entry.name}" cannot become one argument: ${decoded.reason}: ${entry.path}` }
      }
      file.content = decoded.text
      file.bytes = buffer.length
    }
    files.set(entry.name, file)
  }
  return { ok: true, files }
}
