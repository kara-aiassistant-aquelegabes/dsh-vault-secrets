/**
 * Input files a caller declares for one program run, and their inspection.
 *
 * A file crosses the boundary as data, never as a command. Every declared file
 * is checked on disk before the vault is read, and content-mode files are
 * loaded once so the substitution step can place their text as one argument.
 *
 * @module @kara/dsh-vault-secrets/files/inspect
 */
import type { FileMode, InspectedFile } from '../types.js';
/** How one file reaches the program. */
export declare const FILE_MODE: Readonly<{
    /** The program receives the absolute path and reads the file itself. */
    readonly path: "path";
    /** The program receives the file's content as one argument. */
    readonly content: "content";
}>;
/**
 * Ceiling for one content-mode file. A single argv element has to stay below
 * Linux `MAX_ARG_STRLEN` (131072 bytes), and the prefix a caller may glue to the
 * placeholder needs room too.
 */
export declare const MAX_CONTENT_BYTES: number;
/** Ceiling for the JSON file that may carry the map, which only holds paths and modes. */
export declare const MAX_MAP_BYTES: number;
/** One declared file after argument coercion, before it is inspected on disk. */
export interface CoercedFile {
    readonly name: string;
    readonly path: string;
    readonly mode: FileMode;
}
/** Outcome of normalizing the `files` argument. */
export type CoerceFilesResult = {
    readonly ok: true;
    readonly entries: Map<string, CoercedFile>;
    readonly source?: string;
} | {
    readonly ok: false;
    readonly reason: string;
};
/** Outcome of inspecting every declared file on disk. */
export type InspectFilesResult = {
    readonly ok: true;
    readonly files: Map<string, InspectedFile>;
} | {
    readonly ok: false;
    readonly reason: string;
};
/**
 * Read the machine error code of an unknown thrown value, when it carries one.
 *
 * @param error - thrown value
 * @returns the string code, for example `ENOENT`, or `undefined`
 */
export declare function errorCodeOf(error: unknown): string | undefined;
/**
 * One short reason from an error, keeping the system code the reader can act on.
 *
 * @param error - thrown value
 * @returns a short reason with the system code when one is present
 */
export declare function reasonOf(error: unknown): string;
/**
 * Normalize the `files` argument: a map, the same map serialized as JSON, or the
 * absolute path of a JSON file that holds it.
 *
 * The disambiguation is the leading brace: an absolute path never starts with
 * one, so a string that does is the map itself.
 *
 * @param raw - `files` argument as the tool received it
 * @returns normalized entries and an optional map source, or why it was refused
 */
export declare function coerceFiles(raw: unknown): CoerceFilesResult;
/**
 * Check every declared file before the vault is read, and load what content mode needs.
 *
 * @param entries - normalized files from {@link coerceFiles}
 * @returns inspected files in declaration order, or why one was refused
 */
export declare function inspectFiles(entries: ReadonlyMap<string, CoercedFile>): InspectFilesResult;
