/**
 * Settings schema and normalization.
 *
 * Cordis validates the plugin config against the `Config` schema and passes the
 * resolved value to the constructor, so the schema declares the settings and
 * their defaults. `normalizeConfig` is still the authority on the runtime
 * values: a missing key takes its default, every closed set is validated name
 * by name, and every property is read through `Reflect.get` so a value the
 * loader hands over as a guarded environment object answers like a plain one.
 *
 * The `allowlist` entries use a dictionary-union entry schema on purpose: a
 * `z.object` entry would make Schemastery fill absent array fields with `[]`,
 * and an overlay-only change such as `{ name: "ssh", enabled: false }` would
 * then erase the inherited `args` and `fallbacks` before the layer merge runs.
 * The entry rules (merge, new-entry requirements, placeholders) live in
 * `programs/build.ts`; this schema only keeps the entry shape as written.
 *
 * @module @kara/dsh-vault-secrets/config
 */

import z from '@deepseek-ai/schemastery'
import { tunables } from './config-loader.js'
import type {
  AccessMode,
  NormalizedConfig,
  RawAllowlistEntry,
  RevealAction,
  RotationConfig,
  SandboxMode,
} from './types.js'

/** Closed set of vault access modes. */
const ACCESS_MODES: readonly AccessMode[] = ['readonly', 'ask', 'auto']

/** Closed set of sandbox modes. */
const SANDBOX_MODES: readonly SandboxMode[] = ['read-only', 'workspace-write', 'danger-full-access']

/** Closed set of direct-reveal actions. */
const REVEAL_ACTIONS: readonly RevealAction[] = ['deny', 'ask', 'warn']

/** Value types one raw allowlist entry can hold. */
const ALLOWLIST_VALUE = z.union([z.string(), z.array(z.string()), z.boolean()])

/** User-managed plugin settings; every default is declared here. */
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
  maxOutputBytes: z
    .natural()
    .default(tunables.limits.maxOutputBytes)
    .description('Cap on captured stdout and stderr, each, before truncation. Default from config.json (limits.maxOutputBytes).'),
  maxFileBytes: z
    .natural()
    .default(tunables.limits.maxFileBytes)
    .description('Cap on captured stdout when outFile is set: the file is not read back into the context, so it can be larger. Default from config.json (limits.maxFileBytes).'),
  catalog: z
    .boolean()
    .default(true)
    .description('Use the built-in catalog from config.json and the agent overlay. Off is closed mode: only the allowlist entries in the profile patch apply.'),
  allowlistOverlay: z
    .boolean()
    .default(true)
    .description('Read the agent overlay $DSH_HOME/vault-secrets/allowlist.json on every call. Off ignores the overlay and keeps the built-in catalog.'),
  allowlistFile: z
    .string()
    .default('')
    .description('Overlay path. Empty means $DSH_HOME/vault-secrets/allowlist.json; a relative path is reported as an overlay problem.'),
  allowlist: z
    .array(z.dict(ALLOWLIST_VALUE))
    .default([])
    .description('Partial or full program entries merged by name and field over the catalog and the overlay. Fields: name, path, fallbacks, delivery, envVar, args, docs, enabled, aliases. A later layer that sets path clears inherited fallbacks unless it also sets fallbacks.'),
  revealGate: z.boolean().default(true).description('Refuse a bitwarden_reveal the model calls outside secret_exec'),
  revealAction: z.string().default('deny').description('What a direct reveal gets: one of deny, ask, warn'),
  rotation: z.boolean().default(true).description('Surface rotation signals from the vault. Never a provider API.'),
  rotationMaxAgeDays: z.natural().default(180).description('Default age after which an item asks for rotation'),
  rotationAgeField: z.string().default('rotation_days').description('Custom field that overrides the age for one item'),
  rotationDueField: z.string().default('rotation_due').description('Custom field, non-empty value means rotate now'),
  skill: z.boolean().default(true).description('Publish the vault-secrets skill from the bundle'),
})

/** The closest legal choice; an unknown value falls back instead of failing the plugin. */
function pick<T extends string>(value: unknown, legal: readonly T[], fallback: T): T {
  const text = typeof value === 'string' ? value.trim() : ''
  return (legal as readonly string[]).includes(text) ? (text as T) : fallback
}

/** Read one setting through `Reflect.get`, tolerating a guarded host proxy. */
function readField(source: Readonly<Record<string, unknown>>, key: string): unknown {
  try {
    return Reflect.get(source, key)
  } catch {
    return undefined
  }
}

/** A positive finite number, or the fallback when the value is absent or unusable. */
function positive(value: unknown, fallback: number): number {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : fallback
}

/** A string setting, keeping the fallback when the value is absent. */
function textSetting(value: unknown, fallback: string): string {
  if (typeof value === 'string') return value.trim()
  if (value === undefined || value === null) return fallback
  return String(value).trim()
}

/**
 * Read the settings with every default applied and every closed set enforced.
 *
 * @param raw - whatever the host handed over as plugin config, possibly partial
 * @returns normalized settings with the raw `allowlist` entries merged later
 */
export function normalizeConfig(raw: unknown): NormalizedConfig {
  const source: Readonly<Record<string, unknown>> =
    raw !== null && typeof raw === 'object' ? (raw as Readonly<Record<string, unknown>>) : {}
  const listed = readField(source, 'allowlist')
  const entries: RawAllowlistEntry[] = Array.isArray(listed)
    ? listed.map((item) => item as RawAllowlistEntry)
    : []
  const rotation: RotationConfig = Object.freeze({
    enabled: readField(source, 'rotation') !== false,
    defaultMaxAgeDays: Number.isFinite(Number(readField(source, 'rotationMaxAgeDays')))
      ? Number(readField(source, 'rotationMaxAgeDays'))
      : 180,
    maxAgeField: String(readField(source, 'rotationAgeField') ?? 'rotation_days'),
    dueField: String(readField(source, 'rotationDueField') ?? 'rotation_due'),
  })
  return Object.freeze({
    accessMode: pick(readField(source, 'accessMode'), ACCESS_MODES, 'auto'),
    sandboxMode: pick(readField(source, 'sandboxMode'), SANDBOX_MODES, 'danger-full-access'),
    allowReads: readField(source, 'allowReads') !== false,
    maxOutputBytes: positive(readField(source, 'maxOutputBytes'), tunables.limits.maxOutputBytes),
    maxFileBytes: positive(readField(source, 'maxFileBytes'), tunables.limits.maxFileBytes),
    allowlist: Object.freeze(entries),
    catalog: readField(source, 'catalog') !== false,
    allowlistOverlay: readField(source, 'allowlistOverlay') !== false,
    allowlistFile: textSetting(readField(source, 'allowlistFile'), ''),
    revealGate: readField(source, 'revealGate') !== false,
    revealAction: pick(readField(source, 'revealAction'), REVEAL_ACTIONS, 'deny'),
    rotation,
    skill: readField(source, 'skill') !== false,
  })
}
