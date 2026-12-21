/**
 * The bundled skill, exposed as a skill provider.
 *
 * The file is read on every catalog lookup, so editing `skill/SKILL.md` is the
 * new skill on the next turn: no reinstall, no restart. A project copy of the
 * same name still wins, because project entries outrank plugin entries.
 *
 * @module @kara/dsh-vault-secrets/provider
 */

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { LoggerLike, SkillEntryLike, SkillProviderLike } from './host.js'

/** Provider name shown in logs and used to label the source. */
export const PROVIDER_NAME = 'vault-secrets'

/** A plugin-provided skill ranks below any project copy. */
const RANK = 50

/** Parsed frontmatter fields and the trimmed body of a skill file. */
export interface Frontmatter {
  readonly data: Record<string, string>
  readonly body: string
}

/** One validated skill file. */
export interface SkillFile {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly content: string
}

/** Options of {@link createSkillProvider}. */
export interface CreateSkillProviderOptions {
  /** Skill file path or file URL. */
  readonly file: string | URL
  /** Host logger for a malformed skill file. */
  readonly logger?: LoggerLike
}

/**
 * Parse the small frontmatter subset skill files use.
 *
 * @param raw - file text, possibly empty or without frontmatter
 * @returns the parsed fields and the trimmed body
 */
export function parseFrontmatter(raw: unknown): Frontmatter {
  const text = String(raw ?? '')
  if (!text.startsWith('---')) return { data: {}, body: text.trim() }
  const end = text.indexOf('\n---', 3)
  if (end < 0) return { data: {}, body: text.trim() }
  const header = text.slice(3, end)
  const body = text.slice(end + 4).replace(/^\n+/, '')
  const data: Record<string, string> = {}
  for (const line of header.split('\n')) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim())
    if (match === null) continue
    const key = match[1]
    const value = match[2]
    if (key === undefined || value === undefined) continue
    data[key] = value.replace(/^["']|["']$/g, '').trim()
  }
  return { data, body: body.trim() }
}

/**
 * Read and validate a skill file. A malformed file is skipped, not published
 * half-written.
 *
 * @param file - absolute path of the skill file
 * @returns the validated skill, or `undefined` when the file is missing or invalid
 */
export function readSkillFile(file: string): SkillFile | undefined {
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
  const { data, body } = parseFrontmatter(raw)
  const name = (data.name ?? '').trim()
  const description = (data.description ?? '').trim()
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || description.length === 0) return undefined
  return {
    name,
    description,
    ...(data.whenToUse === undefined ? {} : { whenToUse: data.whenToUse }),
    content: body,
  }
}

/**
 * Convert a `file:` URL to a path without importing url again in every caller.
 *
 * @param file - URL to convert
 * @returns the absolute path of a `file:` URL
 */
function fsFileURLToPath(file: URL): string {
  return fileURLToPath(file)
}

/**
 * The `path` a skill entry carries, always a plain string.
 *
 * The module URL arrives as a `URL` object, and a `URL` is not a string: the
 * registry refuses the entry with `non-string path` and the whole turn fails.
 *
 * @param file - path string or URL of the skill file
 * @returns a plain path string
 */
export function pathOf(file: string | URL): string {
  if (typeof file === 'string') return file
  if (file instanceof URL) return file.protocol === 'file:' ? fsFileURLToPath(file) : file.href
  return String(file)
}

/** Build the catalog entry of one loaded skill, with or without its content. */
function skillEntry(skill: SkillFile, path: string, includeContent: boolean): SkillEntryLike {
  return {
    name: skill.name,
    description: skill.description,
    ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'plugin',
    provider: PROVIDER_NAME,
    rank: RANK,
    path,
    ...(includeContent ? { content: skill.content } : {}),
  }
}

/**
 * Build the provider object `ctx.skills.registerProvider` expects.
 *
 * @param options - skill file and optional logger
 * @returns provider whose `list` and `get` re-read the skill file when its mtime changed
 */
export function createSkillProvider(options: CreateSkillProviderOptions): SkillProviderLike {
  const { logger } = options
  const path = pathOf(options.file)
  let cached: { mtimeMs: number; skill: SkillFile | undefined } = { mtimeMs: -1, skill: undefined }

  /** Load the skill file when its mtime changed, caching the parsed result. */
  function load(): SkillFile | undefined {
    let mtimeMs = -1
    try {
      mtimeMs = fs.statSync(path).mtimeMs
    } catch {
      return undefined
    }
    if (cached.mtimeMs === mtimeMs) return cached.skill
    const skill = readSkillFile(path)
    if (skill === undefined) logger?.warn?.(`skill file ${path} is missing a valid name or description`)
    cached = { mtimeMs, skill }
    return skill
  }

  /** List the bundled skill without its body, or nothing when the file is invalid. */
  async function listSkills(): Promise<SkillEntryLike[]> {
    const skill = load()
    return skill === undefined ? [] : [skillEntry(skill, path, false)]
  }

  /** Return the bundled skill with its body for a direct skill read. */
  async function getSkill(): Promise<SkillEntryLike | undefined> {
    const skill = load()
    return skill === undefined ? undefined : skillEntry(skill, path, true)
  }

  return { name: PROVIDER_NAME, list: listSkills, get: getSkill }
}
