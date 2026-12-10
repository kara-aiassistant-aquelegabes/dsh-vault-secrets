/**
 * Settings schema and normalization.
 *
 * The resolver this loader uses for function-style plugins reads absent
 * defaults as `{}`, so the schema below is a declaration for the settings form,
 * and {@link normalizeConfig} is the authority on the runtime values. Every
 * closed set is validated there, name by name, including the ones the schema
 * cannot express.
 *
 * @module @kara/dsh-vault-secrets/config
 */

import z from '@deepseek-ai/schemastery'

/** None of these fields is volatile: an array default under a volatile field resolves to an empty object. */
export const Config = z.object({
  accessMode: z.string().default('auto').description('Vault write access: one of readonly, ask, auto. Injection reads work in all three.'),
  sandboxMode: z
    .string()
    .default('danger-full-access')
    .description('Sandbox mode a session must be in: one of read-only, workspace-write, danger-full-access.'),
  maxOutputBytes: z.natural().default(524288).description('Cap on captured stdout and stderr, each, before truncation.'),
  allowlist: z
    .array(
      z.object({
        name: z.string().description('Program name the model writes: gh, git, ssh, psql'),
        path: z.string().description('Absolute path the binary must resolve to, symlinks included'),
        delivery: z.string().default('env').description('How the secret reaches the program: one of env, file, stdin'),
        envVar: z.string().description('Variable name for env delivery, for example GH_TOKEN'),
        args: z.array(z.string()).description('argv template prepended to every call. {{secret}} is the temp file path.'),
        docs: z.string().description('One line the skill quotes: how this program reads the secret'),
        enabled: z.boolean().default(true).description('Off keeps the entry visible and refuses the program'),
      }),
    )
    .default([])
    .description('The closed list secret_exec may run. Empty means the built-in list: gh, git, ssh, psql, node.'),
  revealGate: z.boolean().default(true).description('Refuse a bitwarden_reveal the model calls outside secret_exec'),
  revealAction: z.string().default('deny').description('What a direct reveal gets: one of deny, ask, warn'),
  rotation: z.boolean().default(true).description('Surface rotation signals from the vault. Never a provider API.'),
  rotationMaxAgeDays: z.natural().default(180).description('Default age after which an item asks for rotation'),
  rotationAgeField: z.string().default('rotation_days').description('Custom field that overrides the age for one item'),
  rotationDueField: z.string().default('rotation_due').description('Custom field, non-empty value means rotate now'),
  skill: z.boolean().default(true).description('Publish the vault-secrets skill from the bundle'),
})

/** The closed sets, checked on every read. */
const CHOICES = Object.freeze({
  accessMode: Object.freeze(['readonly', 'ask', 'auto']),
  sandboxMode: Object.freeze(['read-only', 'workspace-write', 'danger-full-access']),
  delivery: Object.freeze(['env', 'file', 'stdin']),
  revealAction: Object.freeze(['deny', 'ask', 'warn']),
})

/**
 * The closest legal choice. An unknown value falls back instead of failing the
 * whole plugin: a typo in one field must not leave the agent without a gate.
 *
 * @param {unknown} value
 * @param {readonly string[]} legal
 * @param {string} fallback
 */
function pick(value, legal, fallback) {
  const text = String(value ?? '').trim()
  return legal.includes(text) ? text : fallback
}

/**
 * Read the settings with every default applied and every closed set enforced.
 *
 * @param {any} raw
 */
export function normalizeConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const entries = Array.isArray(source.allowlist) ? source.allowlist : []
  return {
    accessMode: pick(source.accessMode, CHOICES.accessMode, 'auto'),
    sandboxMode: pick(source.sandboxMode, CHOICES.sandboxMode, 'danger-full-access'),
    maxOutputBytes: Number(source.maxOutputBytes) > 0 ? Number(source.maxOutputBytes) : 524288,
    allowlist: entries.map((entry) => ({
      ...entry,
      ...(entry !== null && typeof entry === 'object' && entry.delivery !== undefined
        ? { delivery: pick(entry.delivery, CHOICES.delivery, 'env') }
        : {}),
    })),
    revealGate: source.revealGate !== false,
    revealAction: pick(source.revealAction, CHOICES.revealAction, 'deny'),
    rotation: {
      enabled: source.rotation !== false,
      defaultMaxAgeDays: Number.isFinite(Number(source.rotationMaxAgeDays)) ? Number(source.rotationMaxAgeDays) : 180,
      maxAgeField: String(source.rotationAgeField ?? 'rotation_days'),
      dueField: String(source.rotationDueField ?? 'rotation_due'),
    },
    skill: source.skill !== false,
  }
}
