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

/** Provider name shown in logs and used to label the source. */
export const PROVIDER_NAME = 'vault-secrets'

/** A plugin-provided skill ranks below any project copy. */
const RANK = 50

/**
 * Parse the small frontmatter subset skill files use.
 *
 * @param {string} raw
 * @returns {{data: Record<string, string>, body: string}}
 */
export function parseFrontmatter(raw) {
  const text = String(raw ?? '')
  if (!text.startsWith('---')) return { data: {}, body: text.trim() }
  const end = text.indexOf('\n---', 3)
  if (end < 0) return { data: {}, body: text.trim() }
  const header = text.slice(3, end)
  const body = text.slice(end + 4).replace(/^\n+/, '')
  const data = {}
  for (const line of header.split('\n')) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim())
    if (match === null) continue
    data[match[1]] = match[2].replace(/^["']|["']$/g, '').trim()
  }
  return { data, body: body.trim() }
}

/**
 * Read and validate a skill file. A malformed file is skipped, not published
 * half-written.
 *
 * @param {string} file
 * @returns {{name: string, description: string, whenToUse?: string, content: string}|undefined}
 */
export function readSkillFile(file) {
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
  const { data, body } = parseFrontmatter(raw)
  const name = String(data.name ?? '').trim()
  const description = String(data.description ?? '').trim()
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || description.length === 0) return undefined
  return {
    name,
    description,
    ...(data.whenToUse !== undefined ? { whenToUse: data.whenToUse } : {}),
    content: body,
  }
}

/**
 * The `path` a skill entry carries, always a plain string.
 *
 * The module URL arrives as a `URL` object, and a `URL` is not a string: the
 * registry refuses the entry with `non-string path` and the whole turn fails.
 *
 * @param {string | URL} file
 * @returns {string}
 */
export function pathOf(file) {
  if (typeof file === 'string') return file
  if (file instanceof URL) return file.protocol === 'file:' ? fsFileURLToPath(file) : file.href
  return String(file)
}

/**
 * Convert a `file:` URL to a path without importing url again in every caller.
 *
 * @param {URL} file
 */
function fsFileURLToPath(file) {
  return fileURLToPath(file)
}

/**
 * Build the provider object `ctx.skills.registerProvider` expects.
 *
 * @param {{file: string | URL, logger?: any}} options
 */
export function createSkillProvider({ file, logger }) {
  const path = pathOf(file)
  let cached = { mtimeMs: -1, skill: undefined }
  function load() {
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
  return {
    name: PROVIDER_NAME,
    async list() {
      const skill = load()
      if (skill === undefined) return []
      return [
        {
          name: skill.name,
          description: skill.description,
          ...(skill.whenToUse !== undefined ? { whenToUse: skill.whenToUse } : {}),
          invocation: { modelInvocable: true, userInvocable: true },
          source: 'plugin',
          provider: PROVIDER_NAME,
          rank: RANK,
          path,
        },
      ]
    },
    async get() {
      const skill = load()
      if (skill === undefined) return undefined
      return {
        name: skill.name,
        description: skill.description,
        ...(skill.whenToUse !== undefined ? { whenToUse: skill.whenToUse } : {}),
        invocation: { modelInvocable: true, userInvocable: true },
        source: 'plugin',
        provider: PROVIDER_NAME,
        rank: RANK,
        path,
        content: skill.content,
      }
    },
  }
}
