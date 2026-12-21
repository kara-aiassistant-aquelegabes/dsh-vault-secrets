/**
 * Typed loader for config.json.
 *
 * config.json holds immutable constants users do not manage at runtime: limits,
 * timeout bounds, the inherited environment keys, the forbidden binary basenames
 * and the built-in program catalog. The file is read once, validated and frozen
 * so a bad edit fails at import time instead of surfacing halfway through a call.
 *
 * @module @kara/dsh-vault-secrets/config-loader
 */

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Delivery, ProgramEntry } from './types.js'

/** Limits of captured output, argument sizes and allowlist overlay size. */
export interface LimitTunables {
  readonly maxOutputBytes: number
  readonly maxFileBytes: number
  readonly headChars: number
  readonly fileContentBytes: number
  readonly filesMapBytes: number
  readonly argvElementChars: number
  readonly argvElementBytes: number
  readonly overlayBytes: number
}

/** Lower and upper bounds of a program timeout, plus the default. */
export interface TimeoutTunables {
  readonly defaultMs: number
  readonly minMs: number
  readonly maxMs: number
}

/** Immutable tunables loaded from config.json. */
export interface Tunables {
  readonly limits: LimitTunables
  readonly timeouts: TimeoutTunables
  readonly baseEnvKeys: readonly string[]
  readonly forbiddenBasenames: readonly string[]
  readonly programs: readonly ProgramEntry[]
}

/** A decoded JSON object under validation. */
type UnknownRecord = Record<string, unknown>

/** Closed set of delivery modes a catalog entry may name. */
const DELIVERIES: readonly Delivery[] = Object.freeze(['env', 'file', 'stdin'])

/** Top-level keys config.json may carry. */
const ROOT_KEYS = ['limits', 'timeouts', 'baseEnvKeys', 'forbiddenBasenames', 'programs'] as const

/** Keys of the limits section. */
const LIMIT_KEYS = [
  'maxOutputBytes',
  'maxFileBytes',
  'headChars',
  'fileContentBytes',
  'filesMapBytes',
  'argvElementChars',
  'argvElementBytes',
  'overlayBytes',
] as const

/** Keys of the timeouts section. */
const TIMEOUT_KEYS = ['defaultMs', 'minMs', 'maxMs'] as const

/** Keys one catalog program may carry. */
const PROGRAM_KEYS = ['name', 'path', 'fallbacks', 'delivery', 'envVar', 'args', 'docs', 'enabled', 'aliases'] as const

/** Environment variable name shape shared by env delivery and baseEnvKeys. */
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/

/** Plain program name shape shared by names and aliases. */
const PROGRAM_NAME = /^[A-Za-z0-9._-]+$/

/** Forbidden basename shape: one path segment with no separator. */
const BASENAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** Fail with the full config path so a bad edit names the offending key. */
function fail(path: string, expectation: string): never {
  throw new Error(`config.json: ${path} must be ${expectation}`)
}

/** Reject any key outside the accepted set so a typo cannot pass silently. */
function rejectUnknownKeys(record: UnknownRecord, path: string, allowed: readonly string[]): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      throw new Error(`config.json: ${path} has unknown key "${key}"; accepted keys are ${allowed.join(', ')}`)
    }
  }
}

/** Read one value that must be a plain object. */
function objectAt(value: unknown, path: string): UnknownRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(path, 'an object')
  return value as UnknownRecord
}

/** Read one value that must be a list. */
function arrayAt(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) fail(path, 'a list')
  return value
}

/** Read one value that must be a positive integer. */
function positiveInteger(record: UnknownRecord, path: string, key: string): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) fail(`${path}.${key}`, 'a positive integer')
  return value
}

/** Read one value that must be a string, defaulting when it is absent. */
function stringField(record: UnknownRecord, path: string, key: string, fallback: string): string {
  const value = record[key]
  if (value === undefined) return fallback
  if (typeof value !== 'string') fail(`${path}.${key}`, 'a string')
  return value
}

/** Read one value that must be a plain program name. */
function plainName(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'a plain program name')
  const name = value.trim()
  if (!PROGRAM_NAME.test(name)) fail(path, `a plain program name (got ${JSON.stringify(value)})`)
  return name
}

/** Read one value that must be an absolute path without NUL bytes. */
function absolutePath(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'an absolute path string')
  const candidate = value.trim()
  if (!candidate.startsWith('/') || candidate.includes('\0')) {
    fail(path, `an absolute path without NUL bytes (got ${JSON.stringify(value)})`)
  }
  return candidate
}

/** Read one environment variable name. */
function envName(value: unknown, path: string): string {
  if (typeof value !== 'string' || !ENV_NAME.test(value)) fail(path, 'an environment variable name like GH_TOKEN')
  return value
}

/** Read one optional list of strings. */
function stringList(value: unknown, path: string): readonly string[] {
  const list = arrayAt(value, path)
  return list.map((item, index) => {
    if (typeof item !== 'string') fail(`${path}[${index}]`, 'a string')
    return item
  })
}

/** Validate one catalog or fallback path and refuse a forbidden basename. */
function binaryPath(value: unknown, path: string, forbidden: ReadonlySet<string>): string {
  const candidate = absolutePath(value, path)
  const name = basename(candidate)
  if (forbidden.has(name)) fail(path, `a path whose basename "${name}" is forbidden`)
  return candidate
}

/** Validate the limits section and freeze every value. */
function parseLimits(value: unknown): LimitTunables {
  const record = objectAt(value, 'limits')
  rejectUnknownKeys(record, 'limits', LIMIT_KEYS)
  return Object.freeze({
    maxOutputBytes: positiveInteger(record, 'limits', 'maxOutputBytes'),
    maxFileBytes: positiveInteger(record, 'limits', 'maxFileBytes'),
    headChars: positiveInteger(record, 'limits', 'headChars'),
    fileContentBytes: positiveInteger(record, 'limits', 'fileContentBytes'),
    filesMapBytes: positiveInteger(record, 'limits', 'filesMapBytes'),
    argvElementChars: positiveInteger(record, 'limits', 'argvElementChars'),
    argvElementBytes: positiveInteger(record, 'limits', 'argvElementBytes'),
    overlayBytes: positiveInteger(record, 'limits', 'overlayBytes'),
  })
}

/** Validate the timeouts section, including the ordering of its bounds. */
function parseTimeouts(value: unknown): TimeoutTunables {
  const record = objectAt(value, 'timeouts')
  rejectUnknownKeys(record, 'timeouts', TIMEOUT_KEYS)
  const defaultMs = positiveInteger(record, 'timeouts', 'defaultMs')
  const minMs = positiveInteger(record, 'timeouts', 'minMs')
  const maxMs = positiveInteger(record, 'timeouts', 'maxMs')
  if (minMs > defaultMs || defaultMs > maxMs) {
    fail('timeouts', `ordered minMs <= defaultMs <= maxMs (got ${minMs}, ${defaultMs}, ${maxMs})`)
  }
  return Object.freeze({ defaultMs, minMs, maxMs })
}

/** Validate baseEnvKeys as a non-empty list of unique variable names. */
function parseBaseEnvKeys(value: unknown): readonly string[] {
  const list = arrayAt(value, 'baseEnvKeys')
  if (list.length === 0) fail('baseEnvKeys', 'a non-empty list')
  const keys = list.map((item, index) => envName(item, `baseEnvKeys[${index}]`))
  if (new Set(keys).size !== keys.length) fail('baseEnvKeys', 'a list without duplicates')
  return Object.freeze(keys)
}

/** Validate forbiddenBasenames as a non-empty list of unique plain basenames. */
function parseForbiddenBasenames(value: unknown): readonly string[] {
  const list = arrayAt(value, 'forbiddenBasenames')
  if (list.length === 0) fail('forbiddenBasenames', 'a non-empty list')
  const names = list.map((item, index) => {
    if (typeof item !== 'string' || !BASENAME.test(item)) {
      fail(`forbiddenBasenames[${index}]`, `one plain basename (got ${JSON.stringify(item)})`)
    }
    return item
  })
  if (new Set(names).size !== names.length) fail('forbiddenBasenames', 'a list without duplicates')
  return Object.freeze(names)
}

/** Validate one program entry and normalize its defaults. */
function parseProgram(value: unknown, index: number, forbidden: ReadonlySet<string>): ProgramEntry {
  const path = `programs[${index}]`
  const record = objectAt(value, path)
  rejectUnknownKeys(record, path, PROGRAM_KEYS)
  const name = plainName(record.name, `${path}.name`)
  if (forbidden.has(name)) fail(`${path}.name`, `a name outside forbiddenBasenames (got "${name}")`)
  const programPath = binaryPath(record.path, `${path}.path`, forbidden)
  const fallbacksRaw = record.fallbacks === undefined ? [] : arrayAt(record.fallbacks, `${path}.fallbacks`)
  const fallbacks = fallbacksRaw.map((item, fallbackIndex) =>
    binaryPath(item, `${path}.fallbacks[${fallbackIndex}]`, forbidden),
  )
  const deliveryRaw = record.delivery === undefined ? 'env' : record.delivery
  if (typeof deliveryRaw !== 'string' || !DELIVERIES.includes(deliveryRaw as Delivery)) {
    fail(`${path}.delivery`, `one of ${DELIVERIES.join(', ')}`)
  }
  const delivery = deliveryRaw as Delivery
  let envVar: string | undefined
  if (record.envVar !== undefined) envVar = envName(record.envVar, `${path}.envVar`)
  if (delivery === 'env' && envVar === undefined) {
    fail(`${path}.envVar`, 'present for env delivery (for example GH_TOKEN)')
  }
  const args = record.args === undefined ? [] : stringList(record.args, `${path}.args`)
  const placeholders = args.reduce((total, item) => total + item.split('{{secret}}').length - 1, 0)
  if (placeholders > 1) fail(`${path}.args`, 'a list using {{secret}} at most once')
  if (placeholders === 1 && delivery !== 'file') fail(`${path}.args`, 'a list without {{secret}} unless delivery is file')
  const docs = stringField(record, path, 'docs', '')
  const enabled = record.enabled === undefined ? true : record.enabled
  if (typeof enabled !== 'boolean') fail(`${path}.enabled`, 'a boolean')
  const aliasesRaw = record.aliases === undefined ? [] : arrayAt(record.aliases, `${path}.aliases`)
  const aliases = aliasesRaw.map((item, aliasIndex) => {
    const alias = plainName(item, `${path}.aliases[${aliasIndex}]`)
    if (forbidden.has(alias)) fail(`${path}.aliases[${aliasIndex}]`, `an alias outside forbiddenBasenames (got "${alias}")`)
    return alias
  })
  return Object.freeze({
    name,
    path: programPath,
    fallbacks: Object.freeze(fallbacks),
    delivery,
    ...(envVar === undefined ? {} : { envVar }),
    args: Object.freeze(args),
    docs,
    enabled,
    aliases: Object.freeze(aliases),
  })
}

/** Validate the built-in catalog and refuse ambiguous names or aliases. */
function parsePrograms(value: unknown, forbidden: readonly string[]): readonly ProgramEntry[] {
  const list = arrayAt(value, 'programs')
  const forbiddenSet = new Set(forbidden)
  const owners = new Map<string, number>()
  const programs = list.map((item, index) => {
    const program = parseProgram(item, index, forbiddenSet)
    for (const label of [program.name, ...program.aliases]) {
      const owner = owners.get(label)
      if (owner !== undefined) {
        fail(`programs[${index}]`, `a unique name or alias; "${label}" is already used by programs[${owner}]`)
      }
      owners.set(label, index)
    }
    return program
  })
  return Object.freeze(programs)
}

/** Validate a decoded config.json value and return the typed, frozen tunables. */
export function parseTunables(raw: unknown): Tunables {
  const root = objectAt(raw, 'root')
  rejectUnknownKeys(root, 'root', ROOT_KEYS)
  const limits = parseLimits(root.limits)
  const timeouts = parseTimeouts(root.timeouts)
  const baseEnvKeys = parseBaseEnvKeys(root.baseEnvKeys)
  const forbiddenBasenames = parseForbiddenBasenames(root.forbiddenBasenames)
  const programs = parsePrograms(root.programs, forbiddenBasenames)
  return Object.freeze({ limits, timeouts, baseEnvKeys, forbiddenBasenames, programs })
}

/** Read and validate config.json once at import time. */
function loadTunables(): Tunables {
  const text = readFileSync(new URL('../config.json', import.meta.url), 'utf8')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`config.json: not valid JSON: ${detail}`)
  }
  return parseTunables(parsed)
}

/** Validated immutable tunables shared by every host module. */
export const tunables: Tunables = loadTunables()
