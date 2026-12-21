/**
 * Internal contracts of the layered allowlist builder.
 *
 * The shared shapes live in `../types.ts`; this module adds the layer-specific
 * inputs the builder reads, the verdict types of path inspection and the
 * extended view `resolveProgram` consumes. Nothing here leaks a mutable draft.
 *
 * @module @kara/dsh-vault-secrets/programs/types
 */
import type { Allowlist, AllowlistLayer, AllowlistProblem, AllowlistReportEntry, NormalizedConfig, ProgramEntry } from '../types.js';
/** Settings fields the layered allowlist builder reads. */
export type AllowlistConfig = Pick<NormalizedConfig, 'allowlist' | 'catalog' | 'allowlistOverlay' | 'allowlistFile'>;
/** Injection points of `buildAllowlist`, mostly for hermetic tests. */
export interface BuildAllowlistOptions {
    /** Catalog entries to merge; defaults to `tunables.programs`. */
    readonly catalog?: readonly ProgramEntry[];
    /** Forbidden basenames to enforce; defaults to `tunables.forbiddenBasenames`. */
    readonly forbiddenBasenames?: readonly string[];
    /** Overlay size ceiling in bytes; defaults to `tunables.limits.overlayBytes`. */
    readonly overlayBytes?: number;
    /** Environment used to resolve `$DSH_HOME`; defaults to `process.env`. */
    readonly env?: Readonly<Record<string, string | undefined>>;
    /** Home directory used when `DSH_HOME` is unset; defaults to `os.homedir()`. */
    readonly homeDir?: string;
}
/** One entry the builder refused, keyed by every name that must stay refused. */
export interface InvalidEntry {
    readonly names: readonly string[];
    readonly problem: AllowlistProblem;
}
/** Built allowlist plus the layer state the refusal messages need. */
export interface BuiltAllowlist extends Allowlist {
    readonly overlayEnabled: boolean;
    readonly catalogEnabled: boolean;
    readonly invalidEntries: readonly InvalidEntry[];
    readonly disabledSources: ReadonlyMap<string, AllowlistLayer>;
}
/** Minimal allowlist view `resolveProgram` reads; a hand-built `{ entries }` works too. */
export interface AllowlistView {
    readonly entries: readonly ProgramEntry[];
    readonly report?: readonly AllowlistReportEntry[];
    readonly problems?: readonly AllowlistProblem[];
    readonly overlayPath?: string;
    readonly overlayEnabled?: boolean;
    readonly catalogEnabled?: boolean;
    readonly invalidEntries?: readonly InvalidEntry[];
    readonly disabledSources?: ReadonlyMap<string, AllowlistLayer>;
}
/** Verdict on one candidate path as it exists right now. */
export type BinaryVerdict = {
    readonly ok: true;
    readonly real: string;
} | {
    readonly ok: false;
    readonly reason: string;
    readonly forbidden?: boolean;
};
/** Verdict on the whole candidate list `[path, ...fallbacks]` of one entry. */
export type ResolvedBinary = {
    readonly ok: true;
    readonly real: string;
    readonly candidate: string;
} | {
    readonly ok: false;
    readonly reason: string;
};
/** Raw overlay read outcome: entries when the shape is sound, problems otherwise. */
export interface OverlayRead {
    readonly entries: readonly unknown[];
    readonly problems: readonly AllowlistProblem[];
}
