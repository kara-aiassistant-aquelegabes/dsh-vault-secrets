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
import { isMintedCallId } from '../lib/internal-calls.js'
import { revealOnce } from '../lib/vault-bridge.js'

const VALUE = 'tok_batch_9f8e7d6c5b4a3210'

/**
 * A registry that records the request and answers it.
 *
 * @param {(call: object) => object} answer
 * @returns {{ctx: object, calls: object[]}}
 */
function registry(answer) {
  const calls = []
  const ctx = {
    get(name) {
      if (name !== 'tools') return undefined
      return {
        get: () => ({}),
        execute: async (input) => {
          calls.push(input)
          const call = input.calls[0]
          return { results: [{ callId: call.id, result: answer(call) }] }
        },
      }
    },
  }
  return { ctx, calls }
}

/** @param {object} call */
function success(call) {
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
  assert.ok(Array.isArray(input.calls), 'the batch carries a calls array')
  assert.equal(input.calls.length, 1)
  const call = input.calls[0]
  assert.equal(call.type, 'tool-call')
  assert.equal(call.name, 'bitwarden_reveal')
  assert.equal(typeof call.arguments, 'string', 'arguments travel as JSON text')
  assert.deepEqual(JSON.parse(call.arguments), { name: 'github-pat-kara', field: 'password' })
})

test('the value comes from the settled result, not from the withheld content', async () => {
  const { ctx } = registry(success)
  const outcome = await revealOnce({ ctx, exec: {}, source: { name: 'github-pat-kara', field: 'password' } })
  assert.equal(outcome.ok, true)
  assert.equal(outcome.value, VALUE)
  assert.equal(outcome.field, 'password')
})

test('the minted id is released once the call settles', async () => {
  const { ctx, calls } = registry(success)
  await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  const callId = calls[0].calls[0].id
  assert.equal(isMintedCallId(callId), false, 'nothing stays in the pending set')
})

test('the minted id is released when the registry throws too', async () => {
  let seen
  const ctx = {
    get(name) {
      if (name !== 'tools') return undefined
      return {
        get: () => ({}),
        execute: async (input) => {
          seen = input.calls[0].id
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
  assert.equal(outcome.ok, false)
  assert.match(outcome.reason, /item not found/)
})

test('a batch that settles nothing readable is reported, not guessed', async () => {
  const ctx = {
    get(name) {
      if (name !== 'tools') return undefined
      return { get: () => ({}), execute: async () => ({ results: [] }) }
    },
  }
  const outcome = await revealOnce({ ctx, exec: {}, source: { name: 'x', field: 'password' } })
  assert.equal(outcome.ok, false)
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
  assert.equal(outcome.ok, false)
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
  assert.equal(outcome.ok, false)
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
  assert.equal(outcome.ok, false)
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
  assert.equal(outcome.ok, false)
  assert.match(outcome.reason, /^the vault could not resolve this read:/)
  assert.ok(outcome.reason.includes('名称没有精确命中唯一条目'), 'the vault detail is kept as evidence')
})
