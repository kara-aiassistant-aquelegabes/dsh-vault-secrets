/**
 * A failure inside the registry has to arrive as a sentence, not as the batch
 * layer's own wording. These tests pin the two places that used to swallow it.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { describeError } from '../dist/errors.js'
import { revealOnce } from '../dist/vault-bridge.js'
import type { PluginContext } from '../src/host.ts'
import { createPluginContext } from './harness.ts'

/** A context whose reveal throws, the way the registry fails a nested batch. */
function ctxThatThrows(thrown: unknown): PluginContext {
  return createPluginContext({
    services: {
      tools: {
        get: () => ({}),
        execute: async () => {
          throw thrown
        },
      },
    },
  }).ctx
}

test('the cause chain is flattened into one sentence', () => {
  const inner = new Error('the reveal gate denied the call')
  const outer = new Error('Tool batch execution failed', { cause: inner })
  assert.equal(describeError(outer), 'Tool batch execution failed: the reveal gate denied the call')
})

test('a repeated cause is printed once', () => {
  const inner = new Error('same')
  const outer = new Error('same', { cause: inner })
  assert.equal(describeError(outer), 'same')
})

test('an error with nothing readable still says something', () => {
  assert.equal(describeError({}), 'unknown error')
  assert.equal(describeError(null), 'unknown error')
  assert.equal(describeError(undefined), 'unknown error')
})

test('a cause cycle stops instead of looping', () => {
  const a = new Error('a')
  const b = new Error('b', { cause: a })
  a.cause = b
  const text = describeError(a)
  assert.ok(text.startsWith('a: b'), text)
  assert.ok(text.length < 200, 'the walk is bounded')
})

test('a throwing registry becomes a refusal that names the cause', async () => {
  const thrown = new Error('Tool batch execution failed', { cause: new Error('bitwarden_reveal is gated') })
  const outcome = await revealOnce({
    ctx: ctxThatThrows(thrown),
    exec: {},
    source: { name: 'github-pat-kara', field: 'password' },
  })
  assert.equal(outcome.ok, false)
  if (outcome.ok) assert.fail('the reveal must be refused')
  assert.match(outcome.reason, /the tool registry threw while revealing/)
  assert.match(outcome.reason, /bitwarden_reveal is gated/)
})

test('a thrown value with no message is still reported', async () => {
  const outcome = await revealOnce({
    ctx: ctxThatThrows({}),
    exec: {},
    source: { name: 'any', field: 'password' },
  })
  assert.equal(outcome.ok, false)
  if (outcome.ok) assert.fail('the reveal must be refused')
  assert.match(outcome.reason, /unknown error/)
})
