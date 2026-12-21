/**
 * The bridge has to speak the registry's batch contract: a `calls` array whose
 * block carries the id, JSON arguments, and a per-call result.
 *
 * These tests pin the shape. The previous single-call shape failed inside the
 * registry with "Cannot read properties of undefined (reading 'map')", which the
 * tool could only report as an opaque batch error.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import type { PluginContext } from '../src/host.ts'
import type { RevealResult, ToolBatchInput, ToolBatchResult, ToolCallBlock, ToolExecutionResult } from '../src/types.ts'
import { CALL_PREFIX, consumeCallId, isMintedCallId, mintCallId } from '../dist/internal-calls.js'
import { revealOnce, installRevealWithholding, WITHHELD } from '../dist/vault-bridge.js'
import { createPluginContext } from './harness.ts'

const VALUE = 'tok_batch_9f8e7d6c5b4a3210'

/** One fake tools registry with its recorded batch dispatches. */
interface RegistryHarness {
  readonly ctx: PluginContext
  readonly calls: ToolBatchInput[]
}

/** Build a registry that records the request and answers it from `answer`. */
function registry(answer: (call: ToolCallBlock) => ToolExecutionResult): RegistryHarness {
  const calls: ToolBatchInput[] = []
  const ctx: PluginContext = {
    get(name: string): unknown {
      if (name !== 'tools') return undefined
      return {
        get: () => ({}),
        execute: async (input: ToolBatchInput): Promise<ToolBatchResult> => {
          calls.push(input)
          const call = input.calls[0]
          if (call === undefined) return { results: [] }
          return { results: [{ callId: call.id, result: answer(call) }] }
        },
      }
    },
  }
  return { ctx, calls }
}

/** A successful reveal outcome carrying the vault's JSON payload. */
function success(_call?: ToolCallBlock): ToolExecutionResult {
  return {
    isError: false,
    value: JSON.stringify({ ok: true, value: VALUE, field: 'password', entry: { name: 'github-pat-kara' } }),
    content: [{ type: 'text', text: '[REDACTED:SECRET]' }],
  }
}

test('the reveal is dispatched as a batch call', async () => {
  const { ctx, calls } = registry(success)
  const outcome = await revealOnce({ ctx, exec: { turn: 1, step: 2 }, source: { name: 'github-pat-kara', field: 'password' } })
  assert.equal(outcome.ok, true)
  assert.equal(calls.length, 1, 'one batch')
  const input = calls[0]
  assert.ok(input !== undefined)
  assert.ok(Array.isArray(input.calls), 'the batch carries a calls array')
  assert.equal(input.calls.length, 1)
  const call = input.calls[0]
  assert.ok(call !== undefined)
  assert.equal(call.type, 'tool-call')
  assert.equal(call.name, 'bitwarden_reveal')
  assert.equal(typeof call.arguments, 'string', 'arguments travel as JSON text')
  const parsed: unknown = JSON.parse(call.arguments)
  assert.deepEqual(parsed, { name: 'github-pat-kara', field: 'password' })
})

test('the value comes from the settled result, not from the withheld content', async () => {
  const { ctx } = registry(success)
  const outcome = await revealOnce({ ctx, exec: {}, source: { name: 'github-pat-kara', field: 'password' } })
  if (outcome.ok !== true) assert.fail(outcome.reason)
  assert.equal(outcome.value, VALUE)
  assert.equal(outcome.field, 'password')
})

test('the minted id is released once the call settles', async () => {
  const { ctx, calls } = registry(success)
  await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  const callId = calls[0]?.calls[0]?.id
  assert.ok(callId !== undefined)
  assert.equal(isMintedCallId(callId), false, 'nothing stays in the pending set')
})

test('the minted id is released when the registry throws too', async () => {
  let seen: unknown
  const ctx: PluginContext = {
    get(name: string): unknown {
      if (name !== 'tools') return undefined
      return {
        get: () => ({}),
        execute: async (input: ToolBatchInput): Promise<ToolBatchResult> => {
          seen = input.calls[0]?.id
          throw new Error('boom')
        },
      }
    },
  }
  const outcome = await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  assert.equal(outcome.ok, false)
  assert.equal(isMintedCallId(seen), false)
})

test('a failed reveal result is reported with the vault explanation', async () => {
  const { ctx } = registry(() => ({
    isError: true,
    error: { message: 'item not found' },
    content: [{ type: 'text', text: 'item not found' }],
  }))
  const outcome = await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  if (outcome.ok !== false) assert.fail('expected a refusal')
  assert.match(outcome.reason, /item not found/)
})

test('a batch that settles nothing readable is reported, not guessed', async () => {
  const ctx: PluginContext = {
    get(name: string): unknown {
      if (name !== 'tools') return undefined
      return { get: () => ({}), execute: async (): Promise<ToolBatchResult> => ({ results: [] }) }
    },
  }
  const outcome = await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  if (outcome.ok !== false) assert.fail('expected a refusal')
  assert.match(outcome.reason, /settled without/)
})

test('a vault refusal is an English sentence that keeps the vault detail quoted', async () => {
  // The vault plugin answers in its own language. Returning that untouched left
  // the only refusal in this plugin that names no next step in a readable one.
  const { ctx } = registry(() => ({
    isError: false,
    value: JSON.stringify({ ok: false, error: '名称没有精确命中唯一条目', hint: '先用 bitwarden_find 取 id' }),
    content: [{ type: 'text', text: 'withheld' }],
  }))
  const outcome = await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  if (outcome.ok !== false) assert.fail('expected a refusal')
  assert.match(outcome.reason, /^the vault could not resolve this read:/)
  assert.match(outcome.reason, /bitwarden_find/)
  assert.ok(outcome.reason.includes('名称没有精确命中唯一条目'), 'the vault detail is kept as evidence')
})

test('a refusal with no detail still says what to do', async () => {
  const { ctx } = registry(() => ({
    isError: false,
    value: JSON.stringify({ ok: false }),
    content: [{ type: 'text', text: 'withheld' }],
  }))
  const outcome = await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  if (outcome.ok !== false) assert.fail('expected a refusal')
  assert.match(outcome.reason, /bitwarden_find/)
})

test('a refusal that arrives as plain text is translated too', async () => {
  // Reproduced live on 0.2.2 (issue #11): the result is not JSON, the parse
  // throws, and the pre-fix fallback printed the vault text unchanged.
  const { ctx } = registry(() => ({
    isError: false,
    value: '名称没有精确命中唯一条目\n提示：先用 bitwarden_find 取 id',
    content: [{ type: 'text', text: 'withheld' }],
  }))
  const outcome = await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  if (outcome.ok !== false) assert.fail('expected a refusal')
  assert.match(outcome.reason, /^the vault could not resolve this read:/)
  assert.match(outcome.reason, /bitwarden_find/)
  assert.ok(outcome.reason.includes('名称没有精确命中唯一条目'), 'the vault detail is kept as evidence')
})

test('a failed outcome in the vault language is translated as well', async () => {
  // Third shape: the outcome is marked as an error, so the value is never parsed.
  const { ctx } = registry(() => ({
    isError: true,
    error: { message: '名称没有精确命中唯一条目' },
    content: [{ type: 'text', text: 'withheld' }],
  }))
  const outcome = await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  if (outcome.ok !== false) assert.fail('expected a refusal')
  assert.match(outcome.reason, /^the vault could not resolve this read:/)
  assert.ok(outcome.reason.includes('名称没有精确命中唯一条目'), 'the vault detail is kept as evidence')
})

test('an empty field and a missing registry each get their own sentence', async () => {
  const { ctx } = registry(() => ({
    isError: false,
    value: JSON.stringify({ ok: true, value: '', field: 'password', entry: {} }),
    content: [],
  }))
  const empty = await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  if (empty.ok !== false) assert.fail('expected a refusal')
  assert.match(empty.reason, /field "password" is empty/)

  const missing = await revealOnce({ ctx: createPluginContext().ctx, exec: {}, source: { name: 'x', field: 'password' } })
  if (missing.ok !== false) assert.fail('expected a refusal')
  assert.match(missing.reason, /tool registry is not available/)
})

test('the post-execute listener withholds content only for minted reveals', async () => {
  const harness = createPluginContext()
  installRevealWithholding(harness.ctx)
  const listener = harness.listeners.find((entry) => entry.event === 'tools/post-execute')?.listener
  assert.ok(listener !== undefined)
  const seen: unknown[] = []
  /** Record the arguments a passed-through listener received. */
  const next = async (...args: unknown[]): Promise<string> => {
    seen.push(args)
    return 'ok'
  }
  const minted = await listener({ name: 'bitwarden_reveal', callId: 'call_123' }, {}, next)
  assert.equal(minted, 'ok')
  assert.deepEqual(seen[0], [], 'a model-called reveal passes through untouched')

  const guessed = await listener({ name: 'bitwarden_reveal', callId: `${CALL_PREFIX}1.1.1` }, {}, next)
  assert.equal(guessed, 'ok')
  assert.deepEqual(seen[1], [], 'a guessed prefix is not a minted id')

  const realId = mintCallId(1, 1)
  const withheld = await listener({ name: 'bitwarden_reveal', callId: realId }, {}, next)
  consumeCallId(realId)
  // A waterfall listener's return value is the decision; `next` takes no argument.
  assert.deepEqual(withheld, { kind: 'accept', content: [{ type: 'text', text: WITHHELD }] })
  assert.equal(seen.length, 2, 'the minted reveal does not fall through to the next listener')
})
