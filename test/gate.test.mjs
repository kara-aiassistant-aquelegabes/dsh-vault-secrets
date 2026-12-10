/**
 * Gate tests: the markers the registry actually sets decide, and nothing else.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { GATE_DENIAL, isInternalReveal } from '../lib/gate.js'

function reveal(overrides = {}) {
  return { name: 'bitwarden_reveal', callId: 'call_123', ...overrides }
}

test('a model-direct reveal is not internal', () => {
  assert.equal(isInternalReveal(reveal()), false)
})

test('a model-direct reveal that guessed the prefix but has no parent is not internal', () => {
  assert.equal(isInternalReveal(reveal({ callId: 'secret_exec:1.1.1' })), false)
})

test('a parent token alone is not internal', () => {
  assert.equal(isInternalReveal(reveal({ callId: 'call_456', parent: Symbol('token') })), false)
})

test('the bundle prefix plus a parent token is internal', () => {
  assert.equal(isInternalReveal(reveal({ callId: 'secret_exec:1.1.1.reveal', parent: Symbol('token') })), true)
})

test('another tool name is never internal, whatever its id', () => {
  assert.equal(isInternalReveal({ name: 'bitwarden_get', callId: 'secret_exec:1', parent: Symbol('t') }), false)
})

test('the denial tells the model what to do instead', () => {
  assert.match(GATE_DENIAL, /secret_exec/)
  assert.match(GATE_DENIAL, /gated/)
})
