/**
 * Tell a read from a write, per allowlisted program.
 *
 * The gate that keeps `secret_exec` out of a restricted session is the sandbox
 * mode: the tool requires `danger-full-access` because the program it runs could
 * do anything. That is true of `gh pr merge` and false of `gh pr view`, and a
 * session that is deliberately read-only should still be able to look at a
 * private repository.
 *
 * The rule here is positive recognition: a command is a read only when it
 * matches a shape known to change nothing. Anything else, including a flag in a
 * position this module cannot account for, is a write. Omitting a read is an
 * inconvenience; admitting a write would defeat the session mode it runs in.
 *
 * The three program grammars live under `src/classify/`; this module is the
 * facade that names the never-read programs and dispatches by program name.
 *
 * @module @kara/dsh-vault-secrets/classify
 */
import type { CommandVerdict } from './classify/shared.js';
export type { CommandVerdict } from './classify/shared.js';
/**
 * Programs with no read grammar at all.
 *
 * `python3` (and the `python` alias) runs arbitrary code with the secret in its
 * environment, exactly like `node`, so it is never a read in a restricted
 * session whatever its arguments. A program outside this table and outside the
 * three grammars below is a write too; the table only carries the reasons worth
 * spelling out.
 */
export declare const NEVER_A_READ: Readonly<Record<string, string>>;
/**
 * Decide whether one command line only reads.
 *
 * @param program - name from the allowlist entry
 * @param argv - arguments after the program name; a non-array counts as no arguments
 * @returns read/write verdict with its reason
 */
export declare function classifyCommand(program: unknown, argv: unknown): CommandVerdict;
