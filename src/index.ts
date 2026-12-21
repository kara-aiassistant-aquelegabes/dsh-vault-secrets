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
import { readService } from './host.js'
import type { PluginContext, SkillRegistryLike, ToolRegistryLike } from './host.js'
import { createSkillProvider } from './provider.js'
import { defineSecretExec } from './tools/secret-exec.js'
import type { Allowlist, NormalizedConfig } from './types.js'
import { installRevealWithholding } from './vault-bridge.js'

/** Absolute path to the bundled skill. */
const SKILL_FILE = new URL('../skill/SKILL.md', import.meta.url)

/** Run an install callback inside a cordis effect, or immediately on a bare context. */
function runEffect(ctx: PluginContext, install: () => (() => void) | void): void {
  if (typeof ctx.effect === 'function') {
    ctx.effect(install)
    return
  }
  install()
}

/** Read the new settings object out of a `settings/changed` event, when it is ours. */
function settingsValue(event: unknown): unknown {
  if (event === null || typeof event !== 'object') return undefined
  if (Reflect.get(event, 'namespace') !== 'vault-secrets') return undefined
  const settings = Reflect.get(event, 'settings')
  if (settings !== undefined && settings !== null) return settings
  const value = Reflect.get(event, 'value')
  return value === undefined || value === null ? undefined : value
}

export default class VaultSecrets {
  /** The registry is required; `skills` and `sandboxPolicy` are read through `get`. */
  static inject = ['tools']

  /** The settings form schema. */
  static Config = Config

  /** The latest settings object; a `settings/changed` event replaces it. */
  private current: { value: unknown }

  /**
   * Wire the reveal bridge, the gate, the tool and the skill.
   *
   * @param ctx - narrow plugin context handed over by cordis
   * @param config - settings the loader already resolved against `Config`
   */
  constructor(ctx: PluginContext, config: unknown = {}) {
    // A settings save replaces the values the tools and the gate read.
    this.current = { value: config }
    /** Read the current settings with every default and closed set applied. */
    const configOf = (): NormalizedConfig => normalizeConfig(this.current.value)
    // The overlay is read on every call, so this closure is the whole refresh.
    /** Rebuild the merged allowlist from the current settings and the overlay file. */
    const allowlistOf = (): Allowlist => buildAllowlist(configOf())

    runEffect(ctx, () => installRevealWithholding(ctx))
    // The gate sees the execution before any tool body runs, and the registry
    // has already stamped it with its correlation token there. So an internal
    // reveal is recognised by that token plus the bundle's call-id prefix, never
    // by a mutable marker a concurrent call could miss.
    runEffect(ctx, () =>
      installGate(ctx, {
        enabled: () => configOf().revealGate,
        actions: () => [configOf().revealAction],
        ...(ctx.logger === undefined ? {} : { logger: ctx.logger }),
      }),
    )

    this.register(ctx, configOf, allowlistOf)

    runEffect(ctx, () => {
      if (typeof ctx.on !== 'function') return
      return ctx.on('settings/changed', (event: unknown) => {
        const next = settingsValue(event)
        if (next !== undefined) this.current.value = next
      })
    })
  }

  /**
   * Register the tool, and the skill when the composition has a skill registry.
   *
   * Every context read happens here, inside an effect: cordis prepares the
   * plugin before applying its config, so a property read straight from the
   * constructor meets a proxy that guards undeclared names. By the time an
   * effect runs, `ctx.tools` is the registry and `ctx.get('skills')` answers.
   *
   * @param ctx - narrow plugin context
   * @param configOf - current normalized settings
   * @param allowlistOf - current merged allowlist
   */
  register(ctx: PluginContext, configOf: () => NormalizedConfig, allowlistOf: () => Allowlist): void {
    runEffect(ctx, () => {
      const tools = ctx.tools ?? readService<ToolRegistryLike>(ctx, 'tools')
      if (tools === undefined || typeof tools.register !== 'function') {
        ctx.logger?.warn?.('vault-secrets: the tool registry is not available; secret_exec was not registered')
        return
      }
      return tools.register(defineSecretExec({ ctx, configOf, allowlistOf, logger: ctx.logger }))
    })

    runEffect(ctx, () => {
      if (configOf().skill !== true) return
      const skills = readService<SkillRegistryLike>(ctx, 'skills')
      if (typeof skills?.registerProvider !== 'function') return
      return skills.registerProvider(() => createSkillProvider({ file: SKILL_FILE, logger: ctx.logger }))
    })
  }
}
