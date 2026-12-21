/**
 * Replace `{{file:<name>}}` placeholders in argv with paths or contents.
 *
 * argv and the map must agree before anything runs: a placeholder nobody
 * declares, and a declaration nothing uses, are both typos that would otherwise
 * run the command with the wrong argument. Validation happens here as a whole
 * pass before a single token is touched.
 *
 * @module @kara/dsh-vault-secrets/files/substitute
 */

import { tunables } from '../config-loader.js'
import type { FilesReportEntry } from '../types.js'
import { type CoercedFile, FILE_MODE } from './inspect.js'

/** Ceiling of one final argv element, from Linux `MAX_ARG_STRLEN`. */
const MAX_ARG_BYTES = tunables.limits.argvElementBytes

/** The one placeholder this module knows; a fresh pattern per scan keeps `lastIndex` local. */
const PLACEHOLDER = /\{\{file:([A-Za-z0-9._-]+)\}\}/g

/** Outcome of checking argv against the declared files map. */
export type ValidateFilesResult =
  | { readonly ok: true; readonly referenced: Set<string> }
  | { readonly ok: false; readonly reason: string }

/** Outcome of substituting every file placeholder in argv. */
export type SubstituteFilesResult =
  | { readonly ok: true; readonly argv: string[]; readonly report: FilesReportEntry[]; readonly inline: string }
  | { readonly ok: false; readonly reason: string }

/**
 * The view of a declared file substitution needs.
 *
 * A coerced entry is enough for the validation pass, while an inspected file
 * adds the loaded content and the byte count the report carries.
 */
export interface SubstituteFile extends CoercedFile {
  readonly bytes?: number
  readonly content?: string
}

/**
 * Every `{{file:<name>}}` an argv references.
 *
 * @param argv - argv elements to scan
 * @returns the set of referenced file names
 */
function placeholdersIn(argv: readonly string[]): Set<string> {
  const names = new Set<string>()
  for (const token of argv) {
    for (const match of token.matchAll(PLACEHOLDER)) {
      const name = match[1]
      if (name !== undefined) names.add(name)
    }
  }
  return names
}

/**
 * Check that argv and the map agree with each other, before anything runs.
 *
 * @param argv - caller argv elements that may carry placeholders
 * @param entries - normalized files from `coerceFiles`
 * @returns the referenced names, or why argv and the map disagree
 */
export function validateFileUsage(argv: readonly string[], entries: ReadonlyMap<string, CoercedFile>): ValidateFilesResult {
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
 * @param argv - caller argv elements
 * @param files - inspected files returned by `inspectFiles`
 * @returns substituted argv, the files report and any inlined content, or why it was refused
 */
export function substituteFiles(argv: readonly string[], files: ReadonlyMap<string, SubstituteFile>): SubstituteFilesResult {
  const usage = validateFileUsage(argv, files)
  if (usage.ok !== true) return usage
  const out: string[] = []
  let inline = ''
  for (const token of argv) {
    const replaced = token.replace(PLACEHOLDER, (_match: string, name: string) => {
      const file = files.get(name)
      // validateFileUsage already proved the declaration exists; throwing here
      // would only mean the caller skipped validation.
      if (file === undefined) throw new Error(`internal: validated file "${name}" is missing`)
      if (file.mode === FILE_MODE.content) {
        const content = file.content ?? ''
        inline += content
        return content
      }
      return file.path
    })
    const bytes = Buffer.byteLength(replaced, 'utf8')
    if (bytes > MAX_ARG_BYTES) {
      return { ok: false, reason: `one argv element grew to ${bytes} bytes, over the ${MAX_ARG_BYTES} byte ceiling of a single argument` }
    }
    out.push(replaced)
  }
  const report: FilesReportEntry[] = [...files.values()].map(({ name, mode, path, bytes }) => ({
    name,
    mode,
    path,
    bytes: bytes ?? 0,
  }))
  return { ok: true, argv: out, report, inline }
}
