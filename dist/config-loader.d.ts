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
import type { ProgramEntry } from './types.js';
/** Limits of captured output, argument sizes and allowlist overlay size. */
export interface LimitTunables {
    readonly maxOutputBytes: number;
    readonly maxFileBytes: number;
    readonly headChars: number;
    readonly fileContentBytes: number;
    readonly filesMapBytes: number;
    readonly argvElementChars: number;
    readonly argvElementBytes: number;
    readonly overlayBytes: number;
}
/** Lower and upper bounds of a program timeout, plus the default. */
export interface TimeoutTunables {
    readonly defaultMs: number;
    readonly minMs: number;
    readonly maxMs: number;
}
/** Immutable tunables loaded from config.json. */
export interface Tunables {
    readonly limits: LimitTunables;
    readonly timeouts: TimeoutTunables;
    readonly baseEnvKeys: readonly string[];
    readonly forbiddenBasenames: readonly string[];
    readonly programs: readonly ProgramEntry[];
}
/** Validate a decoded config.json value and return the typed, frozen tunables. */
export declare function parseTunables(raw: unknown): Tunables;
/** Validated immutable tunables shared by every host module. */
export declare const tunables: Tunables;
