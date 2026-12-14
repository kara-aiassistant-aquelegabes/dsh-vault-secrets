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
 * @module @kara/dsh-vault-secrets/files
 */

import { constants, accessSync, closeSync, fchmodSync, lstatSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, isAbsolute } from 'node:path'

/** How one file reaches the program. */
export const FILE_MODE = Object.freeze({
  /** The program receives the absolute path and reads the file itself. */
  path: 'path',
  /** The program receives the file's content as one argument. */
  content: 'content',
})

/**
 * Ceiling for one content-mode file. A single argv element has to stay below
 * Linux `MAX_ARG_STRLEN` (131072 bytes), and the prefix a caller may glue to the
 * placeholder needs room too.
 */
export const MAX_CONTENT_BYTES = 100_000

/** Ceiling for the JSON file that may carry the map, which only holds paths and modes. */
export const MAX_MAP_BYTES = 64 * 1024

/** Ceiling of one final argv element, from Linux `MAX_ARG_STRLEN`. */
const MAX_ARG_BYTES = 131_072

/** Names a placeholder may carry, and the shape of the map keys. */
const NAME = /^[A-Za-z0-9._-]+$/

/** The one placeholder this module knows. */
const PLACEHOLDER = /\{\{file:([A-Za-z0-9._-]+)\}\}/g

/**
 * One short reason from an error, keeping the system code the reader can act on.
 *
 * @param {unknown} error
 * @returns {string}
 */
function reasonOf(error) {
  const code = typeof error?.code === 'string' ? error.code : ''
  const message = typeof error?.message === 'string' ? error.message : String(error)
  return code.length > 0 ? `${code} (${message})` : message
}

/**
 * The shape of a value, for a refusal that says what arrived.
 *
 * @param {unknown} value
 * @returns {string}
 */
function describeShape(value) {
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
 * @param {Buffer} buffer
 * @returns {{ok: true, text: string} | {ok: false, reason: string}}
 */
function decodeUtf8(buffer) {
  if (buffer.includes(0)) return { ok: false, reason: 'it contains a NUL byte' }
  const text = buffer.toString('utf8')
  if (Buffer.byteLength(text, 'utf8') !== buffer.length) return { ok: false, reason: 'it is not valid UTF-8' }
  return { ok: true, text }
}

/**
 * Normalize one entry of the map.
 *
 * @param {unknown} entry
 * @param {string} name
 * @param {string} what
 * @returns {{ok: true, entry: {name: string, path: string, mode: string}} | {ok: false, reason: string}}
 */
function coerceEntry(entry, name, what) {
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
  const unknown = Object.keys(entry).find((key) => key !== 'path' && key !== 'mode')
  if (unknown !== undefined) {
    return { ok: false, reason: `${what}: the file for "${name}" has an unknown field "${unknown}"; accepted fields are path and mode` }
  }
  if (typeof entry.path !== 'string' || entry.path.trim().length === 0) {
    return { ok: false, reason: `${what}: the file for "${name}" needs a path` }
  }
  const path = entry.path.trim()
  if (!isAbsolute(path)) {
    return { ok: false, reason: `${what}: the file for "${name}" is ${JSON.stringify(path)}, not an absolute path` }
  }
  if (path.includes('\0')) return { ok: false, reason: `${what}: the file for "${name}" contains a NUL byte` }
  const mode = entry.mode === undefined ? FILE_MODE.path : String(entry.mode).trim()
  if (!Object.values(FILE_MODE).includes(mode)) {
    return { ok: false, reason: `${what}: the mode for "${name}" is ${JSON.stringify(entry.mode)}, must be "path" or "content"` }
  }
  return { ok: true, entry: { name, path, mode } }
}

/**
 * Normalize a map of name to file.
 *
 * @param {unknown} value
 * @param {string} what
 * @returns {{ok: true, entries: Map<string, {name: string, path: string, mode: string}>} | {ok: false, reason: string}}
 */
function coerceMap(value, what) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: `${what} must be a map of name to file, received ${describeShape(value)}` }
  }
  const entries = new Map()
  for (const [name, entry] of Object.entries(value)) {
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
 * @param {string} path
 * @returns {{ok: true, entries: Map<string, object>, source: string} | {ok: false, reason: string}}
 */
function coerceMapFile(path) {
  if (!isAbsolute(path)) {
    return { ok: false, reason: `files points at ${JSON.stringify(path)}, which is not an absolute path; use the map itself or an absolute JSON path` }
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
  let buffer
  try {
    buffer = readFileSync(path)
  } catch (error) {
    return { ok: false, reason: `the files map could not be read: ${path}: ${reasonOf(error)}` }
  }
  const decoded = decodeUtf8(buffer)
  if (decoded.ok !== true) return { ok: false, reason: `the files map is not text this tool can parse: ${path}: ${decoded.reason}` }
  let parsed
  try {
    parsed = JSON.parse(decoded.text)
  } catch (error) {
    return { ok: false, reason: `the files map is not valid JSON: ${path}: ${reasonOf(error)}` }
  }
  const mapped = coerceMap(parsed, `the files map ${path}`)
  if (mapped.ok !== true) return mapped
  return { ...mapped, source: path }
}

/**
 * Normalize the `files` argument: a map, the same map serialized as JSON, or the
 * absolute path of a JSON file that holds it.
 *
 * The disambiguation is the leading brace: an absolute path never starts with
 * one, so a string that does is the map itself.
 *
 * @param {unknown} raw
 * @returns {{ok: true, entries: Map<string, {name: string, path: string, mode: string}>, source?: string} | {ok: false, reason: string}}
 */
export function coerceFiles(raw) {
  if (raw === undefined || raw === null) return { ok: true, entries: new Map() }
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (text.length === 0) return { ok: true, entries: new Map() }
    if (text.startsWith('{') || text.startsWith('[')) {
      let parsed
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
 * @param {Map<string, {name: string, path: string, mode: string}>} entries
 * @returns {{ok: true, files: Map<string, {name: string, path: string, mode: string, bytes: number, content?: string}>} | {ok: false, reason: string}}
 */
export function inspectFiles(entries) {
  const files = new Map()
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
    const file = { name: entry.name, path: entry.path, mode: entry.mode, bytes: stats.size }
    if (entry.mode === FILE_MODE.content) {
      if (stats.size > MAX_CONTENT_BYTES) {
        return {
          ok: false,
          reason: `the file "${entry.name}" is ${stats.size} bytes, over the ${MAX_CONTENT_BYTES} byte ceiling for content mode; use mode "path"`,
        }
      }
      let buffer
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

/**
 * Every `{{file:<name>}}` an argv references.
 *
 * @param {string[]} argv
 * @returns {Set<string>}
 */
function placeholdersIn(argv) {
  const names = new Set()
  for (const token of argv) {
    PLACEHOLDER.lastIndex = 0
    for (let match = PLACEHOLDER.exec(token); match !== null; match = PLACEHOLDER.exec(token)) names.add(match[1])
  }
  return names
}

/**
 * Check that argv and the map agree with each other, before anything runs.
 *
 * A placeholder with no declaration is a typo, and a declaration that nothing
 * uses is a typo too. Both would otherwise run a command with the wrong
 * argument silently, so both are refused here, before the vault is read.
 *
 * @param {string[]} argv
 * @param {Map<string, {name: string, path: string, mode: string}>} entries
 * @returns {{ok: true, referenced: Set<string>} | {ok: false, reason: string}}
 */
export function validateFileUsage(argv, entries) {
  const referenced = placeholdersIn(argv)
  for (const name of referenced) {
    if (!entries.has(name)) return { ok: false, reason: `argv uses {{file:${name}}} but files does not declare "${name}"` }
  }
  for (const name of entries.keys()) {
    if (!referenced.has(name)) return { ok: false, reason: `files declares "${name}" but no argv element uses {{file:${name}}}` }
  }
  return { ok: true, referenced }
}

/**
 * Replace every `{{file:<name>}}` in argv.
 *
 * The pass is validated as a whole before it touches a token, through
 * {@link validateFileUsage}.
 *
 * @param {string[]} argv
 * @param {Map<string, {name: string, path: string, mode: string, bytes: number, content?: string}>} files
 * @returns {{ok: true, argv: string[], report: {name: string, mode: string, path: string, bytes: number}[], inline: string} | {ok: false, reason: string}}
 */
export function substituteFiles(argv, files) {
  const usage = validateFileUsage(argv, files)
  if (usage.ok !== true) return usage
  const out = []
  let inline = ''
  for (const token of argv) {
    const replaced = token.replace(PLACEHOLDER, (_match, name) => {
      const file = files.get(name)
      if (file.mode === FILE_MODE.content) {
        inline += file.content
        return file.content
      }
      return file.path
    })
    const bytes = Buffer.byteLength(replaced, 'utf8')
    if (bytes > MAX_ARG_BYTES) {
      return { ok: false, reason: `one argv element grew to ${bytes} bytes, over the ${MAX_ARG_BYTES} byte ceiling of a single argument` }
    }
    out.push(replaced)
  }
  const report = [...files.values()].map(({ name, mode, path, bytes }) => ({ name, mode, path, bytes }))
  return { ok: true, argv: out, report, inline }
}

/**
 * Refuse an `outFile` target that cannot receive the output safely.
 *
 * Checked before the vault is read, so a typo costs no reveal. The symlink rule
 * is here and in the open flags: a target that points elsewhere would write
 * outside what the caller named.
 *
 * @param {unknown} value
 * @returns {{ok: true, path: string} | {ok: false, reason: string}}
 */
export function assertOutFileTarget(value) {
  const target = String(value ?? '').trim()
  if (target.length === 0) return { ok: false, reason: 'outFile is empty' }
  if (target.includes('\0')) return { ok: false, reason: 'outFile contains a NUL byte' }
  if (!isAbsolute(target)) return { ok: false, reason: `outFile must be an absolute path, received ${JSON.stringify(target)}` }
  let stats
  try {
    stats = lstatSync(target)
  } catch (error) {
    if (error?.code !== 'ENOENT') return { ok: false, reason: `outFile cannot be inspected: ${target}: ${reasonOf(error)}` }
    stats = undefined
  }
  if (stats !== undefined) {
    if (stats.isSymbolicLink()) return { ok: false, reason: `outFile may not be a symlink: ${target}` }
    if (stats.isDirectory()) return { ok: false, reason: `outFile is a directory: ${target}` }
    if (!stats.isFile()) return { ok: false, reason: `outFile is not a regular file: ${target}` }
  }
  const parent = dirname(target)
  let parentStats
  try {
    parentStats = statSync(parent)
  } catch {
    return { ok: false, reason: `the directory for outFile does not exist: ${parent}` }
  }
  if (!parentStats.isDirectory()) return { ok: false, reason: `the parent of outFile is not a directory: ${parent}` }
  return { ok: true, path: target }
}

/**
 * Write the redacted output to its destination.
 *
 * `O_NOFOLLOW` and `0o600` are the contract: a file created for a caller that
 * holds a credential is not readable by anyone else, and never lands through a
 * symlink. `fchmodSync` covers a file that already existed with a looser mode.
 *
 * @param {string} path
 * @param {string} text
 * @returns {{ok: true, bytes: number, sha256: string} | {ok: false, reason: string}}
 */
export function writeOutFile(path, text) {
  let fd
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600)
  } catch (error) {
    return { ok: false, reason: reasonOf(error) }
  }
  try {
    fchmodSync(fd, 0o600)
    writeFileSync(fd, text, 'utf8')
  } catch (error) {
    try {
      closeSync(fd)
    } catch {
      // The write failure is the reason worth reporting; a stale descriptor is not.
    }
    return { ok: false, reason: reasonOf(error) }
  }
  closeSync(fd)
  const buffer = Buffer.from(text, 'utf8')
  return { ok: true, bytes: buffer.length, sha256: createHash('sha256').update(buffer).digest('hex') }
}
