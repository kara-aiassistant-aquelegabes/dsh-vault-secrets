/**
 * The `git` read grammar.
 *
 * Global options are consumed first, then the subcommand; a read that can
 * redirect its own output to a file (`--output`) counts as a write, because the
 * child does not run under the DSH sandbox. `branch`, `tag`, `remote` and
 * `config` are reads only in their listing or `--get` form.
 *
 * @module @kara/dsh-vault-secrets/classify/git
 */
import type { CommandVerdict } from './shared.js';
/**
 * Classify a `git` command line.
 *
 * @param tokens - arguments after the program name
 * @returns read/write verdict with its reason
 */
export declare function classifyGit(tokens: readonly string[]): CommandVerdict;
