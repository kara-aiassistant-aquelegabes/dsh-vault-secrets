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
import { readService } from './host.js'
import type { PluginContext, ToolRegistryLike } from './host.js'
import { CALL_PREFIX, consumeCallId, isMintedCallId, mintCallId } from './internal-calls.js'
import type {
  RevealEntry,
  RevealResult,
  RevealSource,
  ToolCallBlock,
  ToolBatchInput,
  ToolExecutionResult,
} from './types.js'

export { CALL_PREFIX }

/** The content shown in the log and to any other listener in place of a value. */
export const WITHHELD = '[REDACTED:SECRET:reveal ran inside secret_exec]'

/** Options of one internal reveal. */
export interface RevealOnceOptions {
  /** Narrow plugin context carrying the tools registry. */
  readonly ctx: PluginContext
  /** Caller execution, for its turn, step, signal and agent. */
  readonly exec?: unknown
  /** Item and field to read. */
  readonly source: RevealSource
}

/** Whether a value is a non-null, non-array object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Read one property of an execution object without trusting its shape. */
function execField(exec: unknown, key: string): unknown {
  if (exec === null || typeof exec !== 'object') return undefined
  return Reflect.get(exec, key)
}

/** Call the pipeline's `next` when it is callable. */
function callNext(next: unknown): unknown {
  if (typeof next !== 'function') return undefined
  return (next as () => unknown)()
}

/**
 * One English sentence for every refusal the vault sends back.
 *
 * The vault answers in its own language and in more than one shape: a failed
 * outcome carrying `error.message`, a value that does not parse as JSON at all,
 * and a JSON body with `ok: false`. Prefixing one shape and leaving the others
 * lets the next error bypass the translation, which is what happened to the
 * non-JSON shape in 0.2.2 (issue #11). The vault's own text is kept, quoted, as
 * evidence, because it says why the read failed.
 *
 * @param detail - the vault's own explanation, in any shape
 * @param fallback - what to say when there is no text to quote
 * @returns one sentence naming the next step
 */
function vaultRefusal(detail: unknown, fallback: string): string {
  const text = typeof detail === 'string' ? detail.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
  if (text.length === 0) return fallback
  return `the vault could not resolve this read: "${text}". Call bitwarden_find with a keyword, then pass the exact id as item.`
}

/** Read the signal of the caller execution, or a fresh un-aborted signal. */
function execSignal(exec: unknown): AbortSignal {
  const value = execField(exec, 'signal')
  return value instanceof AbortSignal ? value : new AbortController().signal
}

/** Keep the item identity fields the vault returned, dropping anything else. */
function toRevealEntry(value: unknown): RevealEntry {
  if (!isRecord(value)) return {}
  return {
    ...(typeof value.id === 'string' ? { id: value.id } : {}),
    ...(typeof value.name === 'string' ? { name: value.name } : {}),
  }
}

/**
 * Register the post-execute listener. It is scoped to reveals whose call id
 * the bundle minted, so a model-called reveal is untouched.
 *
 * @param ctx - narrow plugin context with `on`
 * @returns disposer; a no-op when the context has no event bus
 */
export function installRevealWithholding(ctx: PluginContext): () => void {
  if (typeof ctx.on !== 'function') return () => {}
  // post-execute listeners receive (exec, result, next), and a waterfall
  // listener's return value is the decision: `next` takes no argument. For a
  // reveal the bundle minted, returning the accept decision here replaces the
  // value with the placeholder before the pipeline materializes the event.
  const dispose = ctx.on('tools/post-execute', async (...args: unknown[]) => {
    const exec = args[0]
    const next = args[2]
    if (execField(exec, 'name') !== 'bitwarden_reveal') return callNext(next)
    if (!isMintedCallId(execField(exec, 'callId'))) return callNext(next)
    return { kind: 'accept', content: [{ type: 'text', text: WITHHELD }] }
  })
  return typeof dispose === 'function' ? dispose : () => {}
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
 * @param options - context, caller execution and reveal source
 * @returns the value in memory, or a readable refusal
 */
export async function revealOnce(options: RevealOnceOptions): Promise<RevealResult> {
  const { ctx, exec, source } = options
  const tools = readService<ToolRegistryLike>(ctx, 'tools') ?? ctx.tools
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
  // Keep the call on the service object: `execute` reads `this` (selectRoot),
  // so extracting the method would lose the receiver.
  const callId = mintCallId(execField(exec, 'turn'), execField(exec, 'step'))
  const args: Record<string, string> = {}
  if (source?.name !== undefined) args.name = source.name
  if (source?.id !== undefined) args.id = source.id
  const field = source?.field ?? 'password'
  args.field = field
  if (source?.fieldName !== undefined) args.fieldName = source.fieldName
  if (source?.subfield !== undefined) args.subfield = source.subfield

  // The registry dispatches a batch: the call, not the batch, carries the id,
  // and the arguments arrive as the JSON text the model would have sent.
  let outcome: ToolExecutionResult | undefined
  try {
    const call: ToolCallBlock = {
      type: 'tool-call',
      id: callId,
      name: 'bitwarden_reveal',
      arguments: JSON.stringify(args),
    }
    const agent = execField(exec, 'agent')
    const input: ToolBatchInput = {
      calls: [call],
      signal: execSignal(exec),
      ...(agent === undefined ? {} : { agent }),
    }
    const batch = await tools.execute(input)
    const results = Array.isArray(batch?.results) ? batch.results : []
    const settled = results.find((item) => item?.callId === callId) ?? results[0]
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
    return {
      ok: false,
      reason: vaultRefusal(
        outcome.error?.message,
        'bitwarden_reveal failed without a reason; call bitwarden_find with a keyword, then pass the exact id as item',
      ),
    }
  }
  let parsed: unknown
  try {
    parsed = typeof outcome.value === 'string' ? JSON.parse(outcome.value) : outcome.value
  } catch {
    return { ok: false, reason: vaultRefusal(outcome.value, 'bitwarden_reveal returned no readable value') }
  }
  if (!isRecord(parsed) || parsed.ok !== true) {
    // The vault plugin carries its own explanation (not found, trashed, locked,
    // ambiguous). Losing it leaves the model guessing about a credential, so it
    // is kept, quoted, as evidence.
    const detail = isRecord(parsed)
      ? typeof parsed.error === 'string'
        ? parsed.error
        : typeof parsed.hint === 'string'
          ? parsed.hint
          : ''
      : ''
    return {
      ok: false,
      reason: vaultRefusal(
        detail,
        'bitwarden_reveal did not return a value; check the item name and field, or call bitwarden_find first',
      ),
    }
  }
  if (typeof parsed.value !== 'string' || parsed.value.length === 0) {
    return { ok: false, reason: `the field "${field}" is empty in this item` }
  }
  return { ok: true, value: parsed.value, entry: toRevealEntry(parsed.entry), field }
}
