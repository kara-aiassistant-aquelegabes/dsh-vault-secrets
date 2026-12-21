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
import type { AllowlistConfig, BuildAllowlistOptions, BuiltAllowlist } from './types.js';
/**
 * Read the three layers, merge them and resolve every entry against the host.
 *
 * @param config - allowlist-related settings of the normalized plugin config
 * @param options - catalog, forbidden list, overlay ceiling and environment overrides
 * @returns merged entries, report rows, problems and the layer state refusals need
 */
export declare function buildAllowlist(config: AllowlistConfig, options?: BuildAllowlistOptions): BuiltAllowlist;
