/**
 * `@kara/dsh-vault-secrets`: vault injection for the agent loop.
 *
 * Three pieces, one purpose, no secret in the conversation:
 *  - `secret_exec`, the only tool that reads a vault value, and it never
 *    returns one;
 *  - the `vault-secrets` skill, which teaches that contract;
 *  - the reveal gate, which refuses a model-called `bitwarden_reveal`.
 *
 * The shape is a class, not a function: cordis reads `inject` from the class,
 * and a service property accessed without declaring it is an error, not a
 * silent `undefined`. A function export with `inject` next to it never gets
 * `ctx.tools` at all.
 *
 * @module @kara/dsh-vault-secrets
 */

import { buildAllowlist } from './allowlist.js'
import { Config, normalizeConfig } from './config.js'
import { installGate } from './gate.js'
import { createSkillProvider } from './provider.js'
import { defineSecretExec } from './tools/secret-exec.js'
import { installRevealWithholding } from './vault-bridge.js'

/** Absolute path to the bundled skill. */
const SKILL_FILE = new URL('../skill/SKILL.md', import.meta.url)

export default class VaultSecrets {
  /** The registry is required; `skills` and `sandboxPolicy` are read through `get`. */
  static inject = ['tools']

  /** The settings form schema. */
  static Config = Config

  /**
   * @param {any} ctx the plugin context
   * @param {any} config values the loader already resolved
   */
  constructor(ctx, config = {}) {
    // A settings save on the Plugins page replaces the values the tools read.
    this.current = { value: config }
    const configOf = () => normalizeConfig(this.current.value)
    const allowlistOf = () => buildAllowlist(configOf().allowlist)

    ctx.effect(() => installRevealWithholding(ctx))
    // The gate sees the execution before any tool body runs, and the registry
    // has already stamped it with its correlation token there. So an internal
    // reveal is recognised by that token plus the bundle's call-id prefix, never
    // by a mutable marker a concurrent call could miss.
    ctx.effect(() =>
      installGate(ctx, {
        enabled: () => configOf().revealGate,
        actions: () => [configOf().revealAction],
        logger: ctx.logger,
      }),
    )

    this.register(ctx, configOf, allowlistOf)

    ctx.effect(() =>
      ctx.on('settings/changed', (event) => {
        if (event?.namespace !== 'vault-secrets') return
        this.current.value = event.settings ?? event.value ?? this.current.value
      }),
    )
  }

  /**
   * Register the tool, and the skill when the composition has a skill registry.
   *
   * Every context read happens here, inside an effect: cordis prepares the
   * plugin before applying its config, so a property read straight from the
   * constructor meets a proxy that guards undeclared names. By the time an
   * effect runs, `ctx.tools` is the registry and `ctx.get('skills')` answers.
   *
   * @param {any} ctx
   * @param {() => any} configOf
   * @param {() => {entries: object[]}} allowlistOf
   */
  register(ctx, configOf, allowlistOf) {
    ctx.effect(() => ctx.tools.register(defineSecretExec({ ctx, configOf, allowlistOf, logger: ctx.logger })))

    ctx.effect(() => {
      if (configOf().skill !== true) return
      const skills = typeof ctx.get === 'function' ? ctx.get('skills') : undefined
      if (skills === undefined || typeof skills.registerProvider !== 'function') return
      return skills.registerProvider(() => createSkillProvider({ file: SKILL_FILE, logger: ctx.logger }))
    })
  }
}
