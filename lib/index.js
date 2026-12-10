/**
 * `@kara/dsh-vault-secrets`: vault injection for the agent loop.
 *
 * Three pieces, one purpose, no secret in the conversation:
 *  - `secret_exec`, the only tool that reads a vault value, and it never
 *    returns one;
 *  - the `vault-secrets` skill, which teaches that contract;
 *  - the reveal gate, which refuses a model-called `bitwarden_reveal`.
 *
 * @module @kara/dsh-vault-secrets
 */

import { buildAllowlist } from './allowlist.js'
import { Config, normalizeConfig } from './config.js'
import { installGate } from './gate.js'
import { createSkillProvider } from './provider.js'
import { defineSecretExec } from './tools/secret-exec.js'
import { installRevealWithholding } from './vault-bridge.js'

export const name = 'vault-secrets'
export const inject = ['tools']
export { Config }

/** Absolute path to the bundled skill. */
const SKILL_FILE = new URL('../skill/SKILL.md', import.meta.url)

/**
 * Mount the bundle.
 *
 * @param {any} ctx
 * @param {any} rawConfig
 */
export function apply(ctx, rawConfig = {}) {
  // The loader may hand a frozen config; the tools read through this reference
  // so a settings change reaches them without a reload.
  const currentRef = { value: rawConfig }
  const configOf = () => normalizeConfig(currentRef.value)
  const allowlistOf = () => buildAllowlist(configOf().allowlist)

  ctx.effect(() => installRevealWithholding(ctx))
  // The gate sees the execution before any tool body runs, and `tools/execute`
  // has already stamped it with its correlation token there. So an internal
  // reveal is recognized by that token plus the bundle's call-id prefix, never
  // by a mutable marker a concurrent call could miss.
  ctx.effect(() =>
    installGate(ctx, {
      enabled: () => configOf().revealGate,
      actions: () => [configOf().revealAction],
      logger: ctx.logger,
    }),
  )

  ctx.effect(() => ctx.tools.register(defineSecretExec({ ctx, configOf, allowlistOf, logger: ctx.logger })))

  const skills = typeof ctx.get === 'function' ? ctx.get('skills') : undefined
  if (configOf().skill && skills !== undefined && typeof skills.registerProvider === 'function') {
    ctx.effect(() => skills.registerProvider(() => createSkillProvider({ file: SKILL_FILE, logger: ctx.logger })))
  }

  // A settings save on the Plugins page replaces the values the tools read.
  ctx.effect(() =>
    ctx.on?.('settings/changed', (event) => {
      if (event?.namespace !== name) return
      currentRef.value = event.settings ?? event.value ?? currentRef.value
    }),
  )
}

export default apply

