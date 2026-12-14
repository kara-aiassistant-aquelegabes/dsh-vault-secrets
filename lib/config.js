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
  allowReads: z
    .boolean()
    .default(true)
    .description('In a session below sandboxMode, still run a command classified as a read: gh pr view, git log, psql -c "select ...". A write, and anything the classifier does not recognise, stays refused. Off requires sandboxMode for every call.'),
  maxOutputBytes: z.natural().default(524288).description('Cap on captured stdout and stderr, each, before truncation.'),
  maxFileBytes: z
    .natural()
    .default(4194304)
    .description('Cap on captured stdout when outFile is set: the file is not read back into the context, so it can be larger.'),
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
 * Every property reads through `Reflect.get`, so a value the loader hands over
 * as a guarded environment object answers like a plain one. A missing key
 * simply yields `undefined` and takes the default.
 *
 * @param {any} raw
 */
export function normalizeConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const read = (key) => Reflect.get(source, key)
  const listed = read('allowlist')
  const entries = Array.isArray(listed) ? listed : []
  return {
    accessMode: pick(read('accessMode'), CHOICES.accessMode, 'auto'),
    sandboxMode: pick(read('sandboxMode'), CHOICES.sandboxMode, 'danger-full-access'),
    allowReads: read('allowReads') !== false,
    maxOutputBytes: Number(read('maxOutputBytes')) > 0 ? Number(read('maxOutputBytes')) : 524288,
    maxFileBytes: Number(read('maxFileBytes')) > 0 ? Number(read('maxFileBytes')) : 4194304,
    allowlist: entries.map((entry) => ({
      ...entry,
      ...(entry !== null && typeof entry === 'object' && Reflect.get(entry, 'delivery') !== undefined
        ? { delivery: pick(Reflect.get(entry, 'delivery'), CHOICES.delivery, 'env') }
        : {}),
    })),
    revealGate: read('revealGate') !== false,
    revealAction: pick(read('revealAction'), CHOICES.revealAction, 'deny'),
    rotation: {
      enabled: read('rotation') !== false,
      defaultMaxAgeDays: Number.isFinite(Number(read('rotationMaxAgeDays'))) ? Number(read('rotationMaxAgeDays')) : 180,
      maxAgeField: String(read('rotationAgeField') ?? 'rotation_days'),
      dueField: String(read('rotationDueField') ?? 'rotation_due'),
    },
    skill: read('skill') !== false,
  }
}
