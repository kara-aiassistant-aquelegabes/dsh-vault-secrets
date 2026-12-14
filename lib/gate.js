/**
 * The reveal gate: a model-called `bitwarden_reveal` is refused, and the only
 * reveal that runs is the one `secret_exec` dispatches internally.
 *
 * The marker is the call id. The bundle mints one, records it in the pending
 * set, and clears it when the call settles; the registry lets a nested dispatch
 * choose that id. A model-direct call gets the registry's own `call_<hash>` id,
 * which is not in the set, so guessing the prefix gets nowhere.
 *
 * Until the batch API landed, the gate also required the caller's `parent` token.
 * That token no longer reaches a nested call: the batch starts each execution
 * from its call block, which carries no parent. The pending set is the stronger
 * of the two conditions anyway, because it is written by this process only.
 *
 * @module @kara/dsh-vault-secrets/gate
 */

import { CALL_PREFIX, isMintedCallId } from './internal-calls.js'

export { CALL_PREFIX }

/** Told to the model in place of the value when it tries to reveal directly. */
export const GATE_DENIAL =
  'bitwarden_reveal is gated: the value would land in this conversation. Use secret_exec with item, field, program and argv; the vault-secrets skill has the recipes. Ask the user if the item or field is unclear.'

/**
 * Whether a reveal execution is one the bundle dispatched.
 *
 * @param {{parent?: unknown, callId?: string, name?: string}} exec
 * @returns {boolean}
 */
export function isInternalReveal(exec) {
  if (exec?.name !== 'bitwarden_reveal') return false
  const callId = String(exec?.callId ?? '')
  if (!callId.startsWith(CALL_PREFIX)) return false
  return isMintedCallId(callId)
}

/**
 * Register the gate on a context.
 *
 * @param {any} ctx the plugin context
 * @param {{enabled: () => boolean, actions: () => string[], logger?: any}} options
 * @returns {() => void} disposer
 */
export function installGate(ctx, options) {
  return ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec?.name !== 'bitwarden_reveal') return next()
    if (options.enabled() !== true) return next()
    if (isInternalReveal(exec)) return next()
    const actions = options.actions()
    if (actions.includes('deny')) {
      return { kind: 'deny', reason: GATE_DENIAL }
    }
    options.logger?.warn?.('vault-secrets gate: bitwarden_reveal called directly; revealAction="warn" let it run')
    return next()
  })
}
