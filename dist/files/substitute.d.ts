/**
 * Replace `{{file:<name>}}` placeholders in argv with paths or contents.
 *
 * argv and the map must agree before anything runs: a placeholder nobody
 * declares, and a declaration nothing uses, are both typos that would otherwise
 * run the command with the wrong argument. Validation happens here as a whole
 * pass before a single token is touched.
 *
 * @module @kara/dsh-vault-secrets/files/substitute
 */
import type { FilesReportEntry } from '../types.js';
import { type CoercedFile } from './inspect.js';
/** Outcome of checking argv against the declared files map. */
export type ValidateFilesResult = {
    readonly ok: true;
    readonly referenced: Set<string>;
} | {
    readonly ok: false;
    readonly reason: string;
};
/** Outcome of substituting every file placeholder in argv. */
export type SubstituteFilesResult = {
    readonly ok: true;
    readonly argv: string[];
    readonly report: FilesReportEntry[];
    readonly inline: string;
} | {
    readonly ok: false;
    readonly reason: string;
};
/**
 * The view of a declared file substitution needs.
 *
 * A coerced entry is enough for the validation pass, while an inspected file
 * adds the loaded content and the byte count the report carries.
 */
export interface SubstituteFile extends CoercedFile {
    readonly bytes?: number;
    readonly content?: string;
}
/**
 * Check that argv and the map agree with each other, before anything runs.
 *
 * @param argv - caller argv elements that may carry placeholders
 * @param entries - normalized files from `coerceFiles`
 * @returns the referenced names, or why argv and the map disagree
 */
export declare function validateFileUsage(argv: readonly string[], entries: ReadonlyMap<string, CoercedFile>): ValidateFilesResult;
/**
 * Replace every `{{file:<name>}}` in argv.
 *
 * The pass is validated as a whole before it touches a token, through
 * {@link validateFileUsage}.
 *
 * @param argv - caller argv elements
 * @param files - inspected files returned by `inspectFiles`
 * @returns substituted argv, the files report and any inlined content, or why it was refused
 */
export declare function substituteFiles(argv: readonly string[], files: ReadonlyMap<string, SubstituteFile>): SubstituteFilesResult;
