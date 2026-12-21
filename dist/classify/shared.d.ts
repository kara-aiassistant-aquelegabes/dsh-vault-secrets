/**
 * Flag parsing shared by the program read grammars.
 *
 * Every grammar walks the same argv tokens and answers the same verdict shape,
 * so the three userland flag conventions live here once instead of being
 * reimplemented per program.
 *
 * @module @kara/dsh-vault-secrets/classify/shared
 */
/** Verdict on one command line: read or write, with the reason in words. */
export interface CommandVerdict {
    readonly read: boolean;
    readonly reason: string;
}
/**
 * Whether one token carries `name` as a flag.
 *
 * A userland flag parser accepts three spellings, and a classifier that knows
 * only the first two is a hole: `-X POST` and `--method=POST` are obvious, while
 * `-XPOST` puts the value in the same token. cobra, and getopt before it, accept
 * all three, so `gh api /user -XPOST` reached the POST handler while this module
 * called it a read.
 *
 * @param token - one argv element
 * @param name - flag spelling to look for, short or long
 * @returns whether the token carries the flag
 */
export declare function isFlag(token: string, name: string): boolean;
/**
 * The value of the first matching flag, whichever spelling it used.
 *
 * @param tokens - argv elements to scan
 * @param names - accepted flag spellings
 * @returns the flag value, or `undefined` when the flag is absent
 */
export declare function flagValue(tokens: readonly string[], names: readonly string[]): string | undefined;
/**
 * Whether any token carries one of the named flags.
 *
 * @param tokens - argv elements to scan
 * @param names - accepted flag spellings
 * @returns whether at least one flag appears
 */
export declare function hasFlag(tokens: readonly string[], names: readonly string[]): boolean;
