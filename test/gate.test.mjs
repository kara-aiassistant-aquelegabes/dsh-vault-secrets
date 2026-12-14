/**
 * Gate tests: the markers the registry actually sets decide, and nothing else.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { GATE_DENIAL, isInternalReveal } from '../lib/gate.js'
import { consumeCallId, mintCallId } from '../lib/internal-calls.js'

function reveal(overrides = {}) {
  return { name: 'bitwarden_reveal', callId: 'call_123', ...overrides }
}

test('a model-direct reveal is not internal', () => {
  assert.equal(isInternalReveal(reveal()), false)
})

test('a model-direct reveal that guessed the prefix is not internal', () => {
  assert.equal(isInternalReveal(reveal({ callId: 'secret_exec:1.1.1' })), false)
})

test('a parent token alone is not internal', () => {
  assert.equal(isInternalReveal(reveal({ callId: 'call_456', parent: Symbol('token') })), false)
})

test('an id the bundle minted is internal, with no parent token at all', () => {
  const callId = mintCallId(2, 3)
  assert.equal(isInternalReveal(reveal({ callId })), true)
  consumeCallId(callId)
})

test('a minted id stops being internal once the call settles', () => {
  const callId = mintCallId(2, 3)
  consumeCallId(callId)
  assert.equal(isInternalReveal(reveal({ callId })), false)
})

test('another tool name is never internal, whatever its id', () => {
  const callId = mintCallId(2, 3)
  assert.equal(isInternalReveal({ name: 'bitwarden_get', callId }), false)
  consumeCallId(callId)
})

test('the denial tells the model what to do instead', () => {
  assert.match(GATE_DENIAL, /secret_exec/)
  assert.match(GATE_DENIAL, /gated/)
})
