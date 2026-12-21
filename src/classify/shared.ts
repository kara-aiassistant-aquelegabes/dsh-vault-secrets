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
  readonly read: boolean
  readonly reason: string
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
export function isFlag(token: string, name: string): boolean {
  if (token === name) return true
  if (token.startsWith(`${name}=`)) return true
  // A single-dash flag may carry its value glued to it, and only then: `--jq`
  // must never answer to `-j`.
  if (name.length === 2 && name.charAt(0) === '-' && name.charAt(1) !== '-' && token.startsWith(name) && token.length > 2) {
    return true
  }
  return false
}

/**
 * The value of the first matching flag, whichever spelling it used.
 *
 * @param tokens - argv elements to scan
 * @param names - accepted flag spellings
 * @returns the flag value, or `undefined` when the flag is absent
 */
export function flagValue(tokens: readonly string[], names: readonly string[]): string | undefined {
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token === undefined) continue
    for (const name of names) {
      if (token === name) return tokens[index + 1]
      if (token.startsWith(`${name}=`)) return token.slice(name.length + 1)
      if (name.length === 2 && name.charAt(0) === '-' && name.charAt(1) !== '-' && token.startsWith(name) && token.length > 2) {
        return token.slice(name.length)
      }
    }
  }
  return undefined
}

/**
 * Whether any token carries one of the named flags.
 *
 * @param tokens - argv elements to scan
 * @param names - accepted flag spellings
 * @returns whether at least one flag appears
 */
export function hasFlag(tokens: readonly string[], names: readonly string[]): boolean {
  return tokens.some((token) => names.some((name) => isFlag(token, name)))
}
