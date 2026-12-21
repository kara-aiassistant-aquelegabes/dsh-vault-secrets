/**
 * The `psql` read grammar.
 *
 * Only `--list` and a single `-c` statement that starts with a read keyword and
 * carries no write keyword are reads. `--file` runs a script this module cannot
 * read, and a session without `-c` can run anything.
 *
 * @module @kara/dsh-vault-secrets/classify/psql
 */
import { type CommandVerdict } from './shared.js';
/**
 * Classify a `psql` command line.
 *
 * @param tokens - arguments after the program name
 * @returns read/write verdict with its reason
 */
export declare function classifyPsql(tokens: readonly string[]): CommandVerdict;
