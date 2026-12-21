/**
 * Parse one raw allowlist entry from any layer into a validated partial
 * definition.
 *
 * Parsing checks field shapes that do not depend on earlier layers: plain
 * names, absolute paths, forbidden basenames, delivery modes, envVar shape,
 * string args, boolean or `"true"` / `"false"` enabled, and unique aliases.
 * Requirements that depend on the merged entry (a new entry needs `path` and
 * `delivery`, `env` needs `envVar`, `{{secret}}` belongs to `file` only) are
 * checked by the merge in `build.ts` once every layer has been folded in.
 *
 * @module @kara/dsh-vault-secrets/programs/parse
 */
import type { AllowlistLayer, AllowlistProblem, Delivery } from '../types.js';
/** Closed set of delivery modes. */
export declare const DELIVERIES: readonly string[];
/** Placeholder the `file` delivery replaces with the temp key path. */
export declare const SECRET_PLACEHOLDER = "{{secret}}";
/** One validated partial definition from one layer. */
export interface Contribution {
    readonly layer: AllowlistLayer;
    readonly name: string;
    readonly aliases?: readonly string[];
    readonly path?: string;
    readonly fallbacks?: readonly string[];
    readonly delivery?: Delivery;
    readonly envVar?: string;
    readonly args?: readonly string[];
    readonly docs?: string;
    readonly enabled?: boolean;
}
/** Outcome of a failed parse; the `false` branch of {@link ParsedEntry}. */
export interface FailedParse {
    readonly ok: false;
    readonly names: readonly string[];
    readonly problem: AllowlistProblem;
}
/** Outcome of one entry parse. */
export type ParsedEntry = {
    readonly ok: true;
    readonly contribution: Contribution;
} | FailedParse;
/** Build a problem tagged with its layer. */
export declare function problemOf(layer: AllowlistLayer, message: string): AllowlistProblem;
/** Entry-level problem sentence naming the layer and the entry. */
export declare function entryProblem(layer: AllowlistLayer, name: string, detail: string): AllowlistProblem;
/** Parse one raw entry of one layer into a partial definition. */
export declare function parseEntry(raw: unknown, layer: AllowlistLayer, index: number, forbidden: ReadonlySet<string>): ParsedEntry;
