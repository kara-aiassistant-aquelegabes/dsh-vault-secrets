/**
 * The `gh` read grammar.
 *
 * `gh api` is decided by its method and request body rather than by a
 * subcommand pair, and every flag it might carry is checked against the short
 * list known to leave the body empty. Everything else is a positive match on a
 * subcommand pair that only reads.
 *
 * @module @kara/dsh-vault-secrets/classify/gh
 */
import { type CommandVerdict } from './shared.js';
/**
 * Classify a `gh` command line.
 *
 * @param tokens - arguments after the program name
 * @returns read/write verdict with its reason
 */
export declare function classifyGh(tokens: readonly string[]): CommandVerdict;
