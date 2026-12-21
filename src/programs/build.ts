/**
 * Layer the allowlist: built-in catalog, agent overlay, plugin configuration.
 *
 * Merge is by entry name and by field. A later layer changes only the fields it
 * sets; a later layer that sets `path` clears inherited `fallbacks` unless it
 * also sets `fallbacks`. An invalid entry is reported with its layer and its
 * own problem and refuses its name instead of taking another program down with
 * it; a later valid layer that redefines the same name supersedes the invalid
 * value, while a broken overlay file only adds its problem.
 *
 * Entry parsing lives in `parse.ts`; this module folds the parsed layers,
 * validates the merged entries, resolves alias collisions and builds the report.
 *
 * @module @kara/dsh-vault-secrets/programs/build
 */

import { tunables } from '../config-loader.js'
import type {
  AllowlistLayer,
  AllowlistProblem,
  AllowlistReportEntry,
  Delivery,
  ProgramEntry,
} from '../types.js'
import { forbiddenSet, resolveBinary } from './inspect.js'
import { readOverlay, resolveOverlayPath } from './overlay.js'
import { DELIVERIES, SECRET_PLACEHOLDER, entryProblem, parseEntry } from './parse.js'
import type { Contribution } from './parse.js'
import type { AllowlistConfig, BuildAllowlistOptions, BuiltAllowlist, InvalidEntry } from './types.js'

/** Merged entry while layers are still being folded in. */
interface Draft {
  readonly name: string
  path?: string
  fallbacks: readonly string[]
  delivery?: Delivery
  envVar?: string
  args: readonly string[]
  docs: string
  enabled: boolean
  aliases: readonly string[]
  touchedLayer: AllowlistLayer
  touchedOrder: number
  enabledLayer?: AllowlistLayer
}

/** Entry problem before it is known whether a later valid layer supersedes it. */
interface PendingInvalid {
  readonly names: readonly string[]
  readonly order: number
  readonly problem: AllowlistProblem
}

/** A draft that passed validation and may still lose an alias collision. */
interface Candidate {
  readonly draft: Draft
  readonly entry: ProgramEntry
  readonly order: number
}

/** Count `{{secret}}` occurrences across an argv template. */
function countPlaceholders(args: readonly string[]): number {
  return args.reduce((total, item) => total + item.split(SECRET_PLACEHOLDER).length - 1, 0)
}

/** Fold one parsed contribution into the drafts, applying the field merge rules. */
function applyContribution(drafts: Map<string, Draft>, contribution: Contribution, order: number): void {
  const existing = drafts.get(contribution.name)
  if (existing === undefined) {
    drafts.set(contribution.name, {
      name: contribution.name,
      ...(contribution.path === undefined ? {} : { path: contribution.path }),
      fallbacks: contribution.fallbacks ?? [],
      ...(contribution.delivery === undefined ? {} : { delivery: contribution.delivery }),
      ...(contribution.envVar === undefined ? {} : { envVar: contribution.envVar }),
      args: contribution.args ?? [],
      docs: contribution.docs ?? '',
      enabled: contribution.enabled ?? true,
      aliases: contribution.aliases ?? [],
      touchedLayer: contribution.layer,
      touchedOrder: order,
      ...(contribution.enabled === undefined ? {} : { enabledLayer: contribution.layer }),
    })
    return
  }
  if (contribution.path !== undefined) {
    // A new path invalidates the old candidates: inherited fallbacks go away
    // unless this layer sets its own list.
    existing.path = contribution.path
    existing.fallbacks = contribution.fallbacks ?? []
  } else if (contribution.fallbacks !== undefined) {
    existing.fallbacks = contribution.fallbacks
  }
  if (contribution.delivery !== undefined) existing.delivery = contribution.delivery
  if (contribution.envVar !== undefined) existing.envVar = contribution.envVar
  if (contribution.args !== undefined) existing.args = contribution.args
  if (contribution.docs !== undefined) existing.docs = contribution.docs
  if (contribution.aliases !== undefined) existing.aliases = contribution.aliases
  if (contribution.enabled !== undefined) {
    existing.enabled = contribution.enabled
    existing.enabledLayer = contribution.layer
  }
  existing.touchedLayer = contribution.layer
  existing.touchedOrder = order
}

/** Build the frozen normalized entry of a validated draft. */
function freezeEntry(draft: Draft, path: string, delivery: Delivery, aliases: readonly string[]): ProgramEntry {
  return Object.freeze({
    name: draft.name,
    path,
    fallbacks: Object.freeze([...draft.fallbacks]),
    delivery,
    ...(draft.envVar === undefined ? {} : { envVar: draft.envVar }),
    args: Object.freeze([...draft.args]),
    docs: draft.docs,
    enabled: draft.enabled,
    aliases: Object.freeze([...aliases]),
  })
}

/** Validate a merged draft and return its normalized entry or its problem. */
function validateDraft(
  draft: Draft,
): { readonly ok: true; readonly entry: ProgramEntry } | { readonly ok: false; readonly detail: string } {
  if (draft.path === undefined || draft.path.length === 0) {
    return { ok: false, detail: 'path is required for a new entry (an absolute path)' }
  }
  if (draft.delivery === undefined) {
    return { ok: false, detail: `delivery is required for a new entry (one of ${DELIVERIES.join(', ')})` }
  }
  if (draft.delivery === 'env' && (draft.envVar === undefined || draft.envVar.length === 0)) {
    return { ok: false, detail: 'envVar is required for env delivery (for example GH_TOKEN)' }
  }
  const placeholders = countPlaceholders(draft.args)
  if (placeholders > 1) return { ok: false, detail: 'args may use {{secret}} at most once' }
  if (placeholders > 0 && draft.delivery !== 'file') {
    return {
      ok: false,
      detail: `args uses {{secret}}, which is only legal for file delivery (this entry uses ${draft.delivery})`,
    }
  }
  return { ok: true, entry: freezeEntry(draft, draft.path, draft.delivery, draft.aliases) }
}

/** Build a report row with the verdict on the entry's current binary candidates. */
function reportOf(entry: ProgramEntry, forbidden: readonly string[]): AllowlistReportEntry {
  const binary = resolveBinary(entry, forbidden)
  return Object.freeze({
    name: entry.name,
    path: binary.ok ? binary.candidate : entry.path,
    delivery: entry.delivery,
    ...(entry.envVar === undefined ? {} : { envVar: entry.envVar }),
    enabled: entry.enabled,
    installed: binary.ok,
    ...(binary.ok ? {} : { reason: binary.reason }),
  })
}

/** Fold the three layers into drafts, collecting problems in layer order. */
function collectLayers(
  config: AllowlistConfig,
  options: BuildAllowlistOptions,
  catalogEnabled: boolean,
  overlayEnabled: boolean,
  overlayPath: string,
  forbidden: ReadonlySet<string>,
  problems: AllowlistProblem[],
  pendingInvalid: PendingInvalid[],
): Map<string, Draft> {
  const drafts = new Map<string, Draft>()
  const layers: { readonly layer: AllowlistLayer; readonly items: readonly unknown[] }[] = []
  if (catalogEnabled) layers.push({ layer: 'catalog', items: options.catalog ?? tunables.programs })
  if (overlayEnabled) {
    const overlay = readOverlay(overlayPath, options.overlayBytes === undefined ? {} : { overlayBytes: options.overlayBytes })
    problems.push(...overlay.problems)
    layers.push({ layer: 'overlay', items: overlay.entries })
  }
  // A bare hand-built config may omit `allowlist`; treat that as an empty layer.
  layers.push({ layer: 'configuration', items: Array.isArray(config.allowlist) ? config.allowlist : [] })
  let order = 0
  for (const { layer, items } of layers) {
    for (let index = 0; index < items.length; index += 1, order += 1) {
      const parsed = parseEntry(items[index], layer, index, forbidden)
      if (!parsed.ok) {
        problems.push(parsed.problem)
        pendingInvalid.push({ names: parsed.names, order, problem: parsed.problem })
        continue
      }
      applyContribution(drafts, parsed.contribution, order)
    }
  }
  return drafts
}

/** Accept entries in layer order, dropping colliding aliases and deciding which invalid names refuse. */
function acceptCandidates(
  candidates: readonly Candidate[],
  pendingInvalid: readonly PendingInvalid[],
  problems: AllowlistProblem[],
  invalidEntries: InvalidEntry[],
  disabledSources: Map<string, AllowlistLayer>,
): readonly ProgramEntry[] {
  const allNames = new Set(candidates.map((candidate) => candidate.entry.name))
  const claimed = new Map<string, string>()
  const accepted: ProgramEntry[] = []
  const acceptedOrder = new Map<string, number>()
  for (const candidate of candidates) {
    const { draft, entry } = candidate
    const layer = draft.touchedLayer
    const nameOwner = claimed.get(entry.name)
    if (nameOwner !== undefined && nameOwner !== entry.name) {
      const problem = entryProblem(layer, entry.name, `the name "${entry.name}" is already used as an alias of "${nameOwner}"; the entry is refused`)
      problems.push(problem)
      // The earlier alias keeps the label, so nothing new is poisoned.
      invalidEntries.push({ names: Object.freeze([]), problem })
      continue
    }
    const keptAliases: string[] = []
    for (const alias of entry.aliases) {
      const owner = claimed.get(alias)
      if (owner !== undefined && owner !== entry.name) {
        problems.push(entryProblem(layer, entry.name, `alias "${alias}" is already used by "${owner}" and was ignored`))
        continue
      }
      if (allNames.has(alias) && alias !== entry.name) {
        problems.push(entryProblem(layer, entry.name, `alias "${alias}" is the name of another program and was ignored`))
        continue
      }
      keptAliases.push(alias)
    }
    const finalEntry =
      keptAliases.length === entry.aliases.length ? entry : freezeEntry(draft, entry.path, entry.delivery, keptAliases)
    accepted.push(finalEntry)
    acceptedOrder.set(finalEntry.name, candidate.order)
    claimed.set(finalEntry.name, finalEntry.name)
    for (const alias of finalEntry.aliases) claimed.set(alias, finalEntry.name)
    if (!finalEntry.enabled) disabledSources.set(finalEntry.name, draft.enabledLayer ?? 'catalog')
  }
  // An invalid entry refuses its name unless an accepted entry already owns that
  // label or a later valid layer redefined it.
  for (const pending of pendingInvalid) {
    const names: string[] = []
    for (const name of pending.names) {
      const acceptedAt = acceptedOrder.get(name)
      if (acceptedAt !== undefined) {
        if (pending.order > acceptedAt) names.push(name)
        continue
      }
      if (claimed.has(name)) continue
      names.push(name)
    }
    if (names.length > 0) invalidEntries.push({ names: Object.freeze(names), problem: pending.problem })
  }
  return accepted
}

/**
 * Read the three layers, merge them and resolve every entry against the host.
 *
 * @param config - allowlist-related settings of the normalized plugin config
 * @param options - catalog, forbidden list, overlay ceiling and environment overrides
 * @returns merged entries, report rows, problems and the layer state refusals need
 */
export function buildAllowlist(config: AllowlistConfig, options: BuildAllowlistOptions = {}): BuiltAllowlist {
  const catalogEnabled = config.catalog !== false
  const overlayEnabled = catalogEnabled && config.allowlistOverlay !== false
  const forbidden = forbiddenSet(options.forbiddenBasenames)
  const overlayPath = resolveOverlayPath(config.allowlistFile, options.env ?? process.env, options.homeDir)
  const problems: AllowlistProblem[] = []
  const pendingInvalid: PendingInvalid[] = []
  const drafts = collectLayers(config, options, catalogEnabled, overlayEnabled, overlayPath, forbidden, problems, pendingInvalid)
  const candidates: Candidate[] = []
  for (const draft of drafts.values()) {
    const validated = validateDraft(draft)
    if (!validated.ok) {
      const problem = entryProblem(draft.touchedLayer, draft.name, validated.detail)
      problems.push(problem)
      pendingInvalid.push({ names: [draft.name, ...draft.aliases], order: draft.touchedOrder, problem })
      continue
    }
    candidates.push({ draft, entry: validated.entry, order: draft.touchedOrder })
  }
  const invalidEntries: InvalidEntry[] = []
  const disabledSources = new Map<string, AllowlistLayer>()
  const accepted = acceptCandidates(candidates, pendingInvalid, problems, invalidEntries, disabledSources)
  const forbiddenList = [...forbidden]
  const report = accepted.map((entry) => reportOf(entry, forbiddenList))
  return Object.freeze({
    entries: Object.freeze(accepted),
    report: Object.freeze(report),
    problems: Object.freeze(problems),
    overlayPath,
    overlayEnabled,
    catalogEnabled,
    invalidEntries: Object.freeze(invalidEntries),
    disabledSources,
  })
}
