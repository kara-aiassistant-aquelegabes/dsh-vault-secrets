/**
 * The `outFile` target check and the write itself.
 *
 * The file receives the program's already-redacted stdout, never the vault
 * value. A target that cannot receive it safely is refused before the vault is
 * read, and the write opens with `O_NOFOLLOW` and `0o600` so a credential-holding
 * file is not readable by anyone else and never lands through a symlink.
 *
 * @module @kara/dsh-vault-secrets/files/write
 */
/** Outcome of checking an `outFile` target before the vault is read. */
export type OutFileTargetResult = {
    readonly ok: true;
    readonly path: string;
} | {
    readonly ok: false;
    readonly reason: string;
};
/** Outcome of writing the redacted output to its destination. */
export type OutFileWriteResult = {
    readonly ok: true;
    readonly bytes: number;
    readonly sha256: string;
} | {
    readonly ok: false;
    readonly reason: string;
};
/**
 * Refuse an `outFile` target that cannot receive the output safely.
 *
 * Checked before the vault is read, so a typo costs no reveal. The symlink rule
 * is here and in the open flags: a target that points elsewhere would write
 * outside what the caller named.
 *
 * @param value - raw `outFile` argument
 * @returns the trimmed target path, or why it was refused
 */
export declare function assertOutFileTarget(value: unknown): OutFileTargetResult;
/**
 * Write the redacted output to its destination.
 *
 * `O_NOFOLLOW` and `0o600` are the contract: a file created for a caller that
 * holds a credential is not readable by anyone else, and never lands through a
 * symlink. `fchmodSync` covers a file that already existed with a looser mode.
 *
 * @param path - absolute target path
 * @param text - already-redacted output
 * @returns the byte count and SHA-256 digest, or why the write failed
 */
export declare function writeOutFile(path: string, text: string): OutFileWriteResult;
