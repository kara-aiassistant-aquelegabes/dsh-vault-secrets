/**
 * Path inspection and candidate resolution for one allowlist entry.
 *
 * An entry resolves to the first candidate in `[path, ...fallbacks]` that
 * exists, is a regular executable and whose `realpath` equals the candidate
 * itself. A symlink always resolves elsewhere, so it is skipped and the next
 * candidate is tried; when nothing qualifies, every candidate and its reason
 * is reported so the reader can fix the path.
 *
 * @module @kara/dsh-vault-secrets/programs/inspect
 */
import type { ProgramEntry } from '../types.js';
import type { BinaryVerdict, ResolvedBinary } from './types.js';
/** What the forbidden list protects against, appended to every denial. */
export declare const FORBIDDEN_HINT = "shells, trampolines, network transfer tools and package managers are never allowed";
/** Build the forbidden basename set, defaulting to the immutable tunables. */
export declare function forbiddenSet(forbidden?: readonly string[]): ReadonlySet<string>;
/** One refusal sentence for a basename that stays forbidden whatever layer names it. */
export declare function forbiddenRefusal(name: string): string;
/** Whether a requested program name or path basename is on the forbidden list. */
export declare function isForbiddenName(name: string, forbidden: ReadonlySet<string>): boolean;
/**
 * Whether a configured path is a real, non-forbidden executable.
 *
 * @param path - candidate path to inspect
 * @param forbidden - forbidden basenames; defaults to `tunables.forbiddenBasenames`
 * @returns `{ ok: true, real }` for a usable candidate, or a refusal reason
 */
export declare function inspectBinary(path: unknown, forbidden?: readonly string[]): BinaryVerdict;
/**
 * Resolve an entry against its candidate list `[path, ...fallbacks]`.
 *
 * @param entry - normalized entry with its configured path and fallbacks
 * @param forbidden - forbidden basenames; defaults to `tunables.forbiddenBasenames`
 * @returns the first usable candidate, or a reason naming every candidate tried
 */
export declare function resolveBinary(entry: ProgramEntry, forbidden?: readonly string[]): ResolvedBinary;
