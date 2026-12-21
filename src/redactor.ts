/**
 * Replace every representation of an injected value in captured output.
 *
 * The value itself is never printed, logged or persisted here: the caller keeps
 * it in memory for the length of one call and drops it. What this module adds is
 * breadth, because a program that echoes a secret rarely echoes it raw. Base64,
 * URL encoding, JSON escaping and the truncated/hex variants are the shapes a
 * child process actually produces.
 *
 * @module @kara/dsh-vault-secrets/redactor
 */

/** The token that stands in for a redacted value. */
export const REDACTION = '[REDACTED:SECRET]'

/**
 * Short values are only redacted as whole tokens: a two-character password
 * would otherwise redact every occurrence of those two characters in a normal
 * log line and destroy the output the caller asked for.
 */
const MIN_SUBSTRING_LENGTH = 3

/** Outcome of replacing every representation of a value in one text. */
export interface RedactionResult {
  readonly text: string
  readonly replacements: number
}

/**
 * A value encoded in one of the shapes a program produces from it.
 *
 * @param value - raw vault value
 * @returns every representation, from longest to shortest
 */
export function encodingsOf(value: string): string[] {
  const text = String(value ?? '')
  if (text.length === 0) return []
  const out = new Set<string>([text])
  /** Add one encoded candidate when it is long enough not to match ordinary text. */
  const add = (candidate: string): void => {
    if (candidate.length >= MIN_SUBSTRING_LENGTH) out.add(candidate)
  }
  const utf8 = Buffer.from(text, 'utf8')
  add(utf8.toString('base64'))
  add(utf8.toString('base64url'))
  add(utf8.toString('base64').replace(/=+$/, ''))
  add(utf8.toString('base64url').replace(/=+$/, ''))
  add(utf8.toString('hex'))
  add(utf8.toString('hex').toUpperCase())
  add(encodeURIComponent(text))
  add(new URLSearchParams({ v: text }).toString().slice(2))
  add(JSON.stringify(text).slice(1, -1))
  add(escapeUnicode(text))
  return [...out].sort((a, b) => b.length - a.length)
}

/**
 * A hex dump of an ASCII value: the bytes separated by spaces. Kept apart from
 * {@link encodingsOf} because the short-value token rule would misread it.
 *
 * @param value - raw vault value
 * @returns the spaced dump, or `undefined` when the value is not short ASCII
 */
export function hexDumpOf(value: string): string | undefined {
  const text = String(value ?? '')
  if (text.length < 6 || !/^[\x20-\x7e]+$/.test(text)) return undefined
  return text.split('').join(' ')
}

/**
 * Escape every non-ASCII character the way a JSON serializer with
 * `ensure_ascii` does, and every quote the way JSON does.
 *
 * @param text - text to escape
 * @returns the escaped text
 */
function escapeUnicode(text: string): string {
  return text.replace(/[^\x20-\x7e]/gu, (char: string) => {
    const code = char.codePointAt(0) ?? 0
    if (code <= 0xffff) return `\\u${code.toString(16).padStart(4, '0')}`
    const high = Math.floor((code - 0x10000) / 0x400) + 0xd800
    const low = ((code - 0x10000) % 0x400) + 0xdc00
    return `\\u${high.toString(16)}\\u${low.toString(16)}`
  })
}

/**
 * Replace every occurrence of every given secret with {@link REDACTION}.
 *
 * Longest representation first, so an encoded form that contains the raw value
 * is replaced once and the raw value does not leave a fragment behind.
 *
 * @param text - captured output
 * @param secrets - raw values, as read from the vault
 * @returns the scrubbed text and how many representations were replaced
 */
export function redact(text: string, secrets: readonly string[] | undefined): RedactionResult {
  let result = String(text ?? '')
  let replacements = 0
  const patterns: string[] = []
  for (const secret of secrets ?? []) {
    for (const encoded of encodingsOf(secret)) patterns.push(encoded)
    const dump = hexDumpOf(secret)
    if (dump !== undefined) patterns.push(dump)
  }
  const unique = [...new Set(patterns)].sort((a, b) => b.length - a.length)
  for (const pattern of unique) {
    if (pattern.length === 0) continue
    if (!result.includes(pattern)) continue
    // A short pattern must sit on a boundary, or it redacts ordinary prose.
    const matcher =
      pattern.length < MIN_SUBSTRING_LENGTH
        ? new RegExp(`(?<![\\w])${escapeRegExp(pattern)}(?![\\w])`, 'gu')
        : null
    const before = result
    result = matcher === null ? result.split(pattern).join(REDACTION) : result.replace(matcher, REDACTION)
    if (result !== before) replacements += 1
  }
  return { text: result, replacements }
}

/**
 * Count how many representations of a secret still appear in a text. Zero is
 * the only acceptable answer on a result the model is about to read.
 *
 * @param text - text to inspect
 * @param secrets - raw values, as read from the vault
 * @returns how many encoded representations are still present
 */
export function leaksIn(text: string, secrets: readonly string[] | undefined): number {
  const body = String(text ?? '')
  let leaks = 0
  for (const secret of secrets ?? []) {
    for (const encoded of encodingsOf(secret)) {
      if (encoded.length >= MIN_SUBSTRING_LENGTH && body.includes(encoded)) leaks += 1
    }
  }
  return leaks
}

/**
 * Escape a literal for use inside a regular expression.
 *
 * @param text - literal text
 * @returns the text with regular-expression metacharacters escaped
 */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
