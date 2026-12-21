/**
 * Gate tests: the markers the registry actually sets decide, and nothing else;
 * the installed listener denies, lets internal calls through and logs a warning
 * when the configured action is not deny.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { GATE_DENIAL, installGate, isInternalReveal } from '../dist/gate.js'
import { consumeCallId, mintCallId } from '../dist/internal-calls.js'
import type { RevealAction } from '../src/types.ts'
import { createPluginContext } from './harness.ts'

/** Build an execution object shaped like the registry's pre-execute payload. */
function reveal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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

test('a non-object execution is never internal', () => {
  assert.equal(isInternalReveal(undefined), false)
  assert.equal(isInternalReveal('bitwarden_reveal'), false)
})

test('the denial tells the model what to do instead', () => {
  assert.match(GATE_DENIAL, /secret_exec/)
  assert.match(GATE_DENIAL, /gated/)
})

test('the installed gate denies a direct reveal when the action is deny', async () => {
  const harness = createPluginContext()
  const dispose = installGate(harness.ctx, { enabled: () => true, actions: () => ['deny'] })
  const listener = harness.listeners.find((entry) => entry.event === 'tools/pre-execute')?.listener
  assert.ok(listener !== undefined)
  let advanced = false
  /** Record whether the gate advanced to the next listener. */
  const next = async (): Promise<string> => {
    advanced = true
    return 'continued'
  }
  const outcome = await listener(reveal(), next)
  assert.equal(advanced, false)
  assert.deepEqual(outcome, { kind: 'deny', reason: GATE_DENIAL })
  dispose()
})

test('the installed gate lets a minted internal reveal and other tools through', async () => {
  const harness = createPluginContext()
  installGate(harness.ctx, { enabled: () => true, actions: () => ['deny'] })
  const listener = harness.listeners.find((entry) => entry.event === 'tools/pre-execute')?.listener
  assert.ok(listener !== undefined)
  /** Observe that the gate advanced past a non-denied execution. */
  const next = async (): Promise<string> => 'continued'
  const callId = mintCallId(1, 1)
  assert.equal(await listener(reveal({ callId }), next), 'continued')
  consumeCallId(callId)
  assert.equal(await listener({ name: 'secret_exec', callId: 'call_9' }, next), 'continued')
})

test('the installed gate is inert when disabled and warns when the action is not deny', async () => {
  const harness = createPluginContext()
  /** Observe that the gate advanced past a non-denied execution. */
  const next = async (): Promise<string> => 'continued'
  let enabled = false
  const actions: RevealAction[] = ['deny']
  installGate(harness.ctx, { enabled: () => enabled, actions: () => actions, logger: harness.ctx.logger })
  const listener = harness.listeners.find((entry) => entry.event === 'tools/pre-execute')?.listener
  assert.ok(listener !== undefined)
  assert.equal(await listener(reveal(), next), 'continued', 'disabled gate does not deny')

  enabled = true
  actions.splice(0, actions.length, 'warn')
  assert.equal(await listener(reveal(), next), 'continued')
  assert.equal(harness.warnings.length, 1)
  assert.match(harness.warnings[0] ?? '', /bitwarden_reveal called directly/)
  assert.match(harness.warnings[0] ?? '', /revealAction="warn"/)
})
