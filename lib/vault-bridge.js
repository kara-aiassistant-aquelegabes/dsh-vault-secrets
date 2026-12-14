/**
 * The vault bridge: turn a vault reference into a plaintext value inside this
 * process, through the plugin's own `bitwarden_reveal`, and never return it.
 *
 * The hidden hazard this module exists for: the reveal is a real tool call, so
 * it goes through the normal pipeline and its result is a `tool/result` event.
 * The value would land in the session log in clear. So the reveal runs under a
 * `tools/post-execute` listener that swaps the logged content for a redacted
 * copy before the registry materializes it, while the caller still reads the
 * value from the in-memory `exec.value` this module captured.
 *
 * @module @kara/dsh-vault-secrets/vault-bridge
 */

import { describeError } from './errors.js'
import { CALL_PREFIX, consumeCallId, isMintedCallId, mintCallId } from './internal-calls.js'

export { CALL_PREFIX }

/** The content shown in the log and to any other listener in place of a value. */
export const WITHHELD = '[REDACTED:SECRET:reveal ran inside secret_exec]'

/**
 * Register the post-execute listener. It is scoped to reveals whose call id
 * the bundle minted, so a model-called reveal is untouched.
 *
 * @param {any} ctx
 * @returns {() => void} disposer
 */
export function installRevealWithholding(ctx) {
  return ctx.on('tools/post-execute', async (exec, result, next) => {
    if (exec?.name !== 'bitwarden_reveal') return next()
    if (!isMintedCallId(exec?.callId)) return next()
    return next({
      kind: 'accept',
      content: [{ type: 'text', text: WITHHELD }],
    })
  })
}

/**
 * Read one field through `bitwarden_reveal` and return the value to the
 * caller. The value never appears in the model-facing content, and this
 * function hands it back to the caller's memory only.
 *
 * What the durable result still holds is the runtime's execution-local `value`
 * next to the withheld content. No public tool API sets that field, so the
 * bundle relies on the vault plugin's log scrubber (its sweep) to erase it
 * from the session files, and the skill says so.
 *
 * @param {object} options
 * @param {any} options.ctx the plugin context (its `tools` registry)
 * @param {any} options.exec the caller's own execution, for identity and scope
 * @param {{name?: string, id?: string, field: string, fieldName?: string, subfield?: string}} options.source
 * @returns {Promise<{ok: true, value: string, entry: {id?: string, name?: string}, field: string} | {ok: false, reason: string}>}
 */
export async function revealOnce({ ctx, exec, source }) {
  const tools = ctx.get('tools')
  if (tools === undefined || typeof tools.execute !== 'function') {
    return { ok: false, reason: 'the tool registry is not available; bitwarden_reveal cannot be reached' }
  }
  if (tools.get?.('bitwarden_reveal') === undefined) {
    return {
      ok: false,
      reason:
        'bitwarden_reveal is not registered: install dsh-vaultwarden, or check that the reveal gate is not hiding it from the registry',
    }
  }
  const callId = mintCallId(exec?.turn, exec?.step)
  const args = {}
  if (source?.name !== undefined) args.name = source.name
  if (source?.id !== undefined) args.id = source.id
  args.field = source?.field ?? 'password'
  if (source?.fieldName !== undefined) args.fieldName = source.fieldName
  if (source?.subfield !== undefined) args.subfield = source.subfield

  // The registry dispatches a batch: the call, not the batch, carries the id,
  // and the arguments arrive as the JSON text the model would have sent.
  let outcome
  try {
    const batch = await tools.execute({
      calls: [{ type: 'tool-call', id: callId, name: 'bitwarden_reveal', arguments: JSON.stringify(args) }],
      signal: exec?.signal ?? new AbortController().signal,
      ...(exec?.agent === undefined ? {} : { agent: exec.agent }),
    })
    const settled = Array.isArray(batch?.results)
      ? (batch.results.find((item) => item?.callId === callId) ?? batch.results[0])
      : undefined
    outcome = settled?.result
    if (outcome === undefined) {
      return { ok: false, reason: 'the registry settled without a bitwarden_reveal result' }
    }
  } catch (error) {
    // The registry can throw instead of returning a failed outcome, and what it
    // throws for a batch keeps the real reason in `cause`. Without this the whole
    // call reads "Tool batch execution failed" and names nothing.
    return { ok: false, reason: `the tool registry threw while revealing: ${describeError(error)}` }
  } finally {
    consumeCallId(callId)
  }
  if (outcome.isError === true) {
    return { ok: false, reason: outcome.error?.message ?? 'bitwarden_reveal failed' }
  }
  let parsed
  try {
    parsed = typeof outcome.value === 'string' ? JSON.parse(outcome.value) : outcome.value
  } catch {
    const text = typeof outcome.value === 'string' ? outcome.value.trim().slice(0, 300) : ''
    return {
      ok: false,
      reason: text.length > 0 ? `the vault refused the read: ${text}` : 'bitwarden_reveal returned no readable value',
    }
  }
  if (parsed === null || typeof parsed !== 'object' || parsed.ok !== true) {
    // The vault plugin carries its own explanation (not found, trashed, locked,
    // ambiguous). Losing it leaves the model guessing about a credential, so it
    // is kept, quoted, as evidence.
    const raw = typeof parsed?.error === 'string' ? parsed.error : typeof parsed?.hint === 'string' ? parsed.hint : ''
    // The vault answers in its own language. Every other refusal here is an
    // English sentence that says what to do next, and a model reading a Chinese
    // sentence has to guess what this one wants from it.
    const detail = raw.replace(/\s+/g, ' ').trim().slice(0, 300)
    return {
      ok: false,
      reason:
        detail.length > 0
          ? `the vault could not resolve this read: "${detail}". Call bitwarden_find with a keyword, then pass the exact id as item.`
          : 'bitwarden_reveal did not return a value; check the item name and field, or call bitwarden_find first',
    }
  }
  if (typeof parsed.value !== 'string' || parsed.value.length === 0) {
    return { ok: false, reason: `the field "${args.field}" is empty in this item` }
  }
  return { ok: true, value: parsed.value, entry: parsed.entry ?? {}, field: args.field }
}
