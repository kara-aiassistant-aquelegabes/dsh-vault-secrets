/**
 * The `outFile` target check and the write itself.
 *
 * The file receives the program's already-redacted stdout, never the vault
 * value. A target that cannot receive it safely is refused before the vault is
 * read, and the write opens with `O_NOFOLLOW` and `0o600` so a credential-holding
 * file is not readable by anyone else and never lands through a symlink.
 *
 * @module @kara/dsh-vault-secrets/files/write
 */

import { constants, closeSync, fchmodSync, lstatSync, openSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, isAbsolute } from 'node:path'
import { errorCodeOf, reasonOf } from './inspect.js'

/** Outcome of checking an `outFile` target before the vault is read. */
export type OutFileTargetResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: string }

/** Outcome of writing the redacted output to its destination. */
export type OutFileWriteResult =
  | { readonly ok: true; readonly bytes: number; readonly sha256: string }
  | { readonly ok: false; readonly reason: string }

/**
 * Refuse an `outFile` target that cannot receive the output safely.
 *
 * Checked before the vault is read, so a typo costs no reveal. The symlink rule
 * is here and in the open flags: a target that points elsewhere would write
 * outside what the caller named.
 *
 * @param value - raw `outFile` argument
 * @returns the trimmed target path, or why it was refused
 */
export function assertOutFileTarget(value: unknown): OutFileTargetResult {
  const target = String(value ?? '').trim()
  if (target.length === 0) return { ok: false, reason: 'outFile is empty' }
  if (target.includes('\0')) return { ok: false, reason: 'outFile contains a NUL byte' }
  if (!isAbsolute(target)) return { ok: false, reason: `outFile must be an absolute path, received ${JSON.stringify(target)}` }
  let stats
  try {
    stats = lstatSync(target)
  } catch (error) {
    if (errorCodeOf(error) !== 'ENOENT') return { ok: false, reason: `outFile cannot be inspected: ${target}: ${reasonOf(error)}` }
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
 * @param path - absolute target path
 * @param text - already-redacted output
 * @returns the byte count and SHA-256 digest, or why the write failed
 */
export function writeOutFile(path: string, text: string): OutFileWriteResult {
  let fd: number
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
