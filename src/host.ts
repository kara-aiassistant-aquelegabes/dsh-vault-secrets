/**
 * Minimal Cordis context and host-service protocols.
 *
 * The plugin models only the fields the entry reads instead of importing the
 * full Cordis `Context`. `readService` is the single boundary where an
 * `unknown` lookup becomes a structural service interface, and every service
 * interface keeps its methods optional so a partial host or a test double takes
 * the same fallback path as an absent service.
 *
 * @module @kara/dsh-vault-secrets/host
 */

import type { ToolBatchInput, ToolBatchResult } from './types.js'

/** Severity methods the plugin calls on the host logger; all optional for doubles. */
export interface LoggerLike {
  warn?(message: string): void
  debug?(message: string): void
  info?(message: string): void
  error?(message: string): void
}

/** Tool registry surface the plugin registers tools on and dispatches reveals through. */
export interface ToolRegistryLike {
  register?(tool: unknown): (() => void) | void
  get?(name: string, scope?: unknown): unknown
  execute?(input: ToolBatchInput): Promise<ToolBatchResult>
}

/** One catalog entry a bundled skill provider returns. */
export interface SkillEntryLike {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly invocation: { readonly modelInvocable: boolean; readonly userInvocable: boolean }
  readonly source: string
  readonly provider: string
  readonly rank: number
  readonly path?: string
  readonly content?: string
  readonly locator?: unknown
}

/** Skill provider surface the plugin registers with the skills service. */
export interface SkillProviderLike {
  readonly name: string
  list(): Promise<readonly SkillEntryLike[]>
  get(): Promise<SkillEntryLike | undefined>
}

/** Skills service surface the plugin reads through `ctx.get('skills')`. */
export interface SkillRegistryLike {
  registerProvider?(create: () => SkillProviderLike): (() => void) | void
  list?(): Promise<readonly unknown[]>
}

/** Resolved sandbox policy view; only the mode decides the gate. */
export interface ResolvedSandboxPolicyLike {
  readonly mode?: string
}

/** Request the sandbox policy answers; an agentless call omits the session. */
export interface SandboxPolicyRequestLike {
  readonly session?: unknown
  readonly mode?: string
}

/** Sandbox policy service surface the plugin reads through `ctx.get('sandboxPolicy')`. */
export interface SandboxPolicyLike {
  resolve?(request?: SandboxPolicyRequestLike): ResolvedSandboxPolicyLike | null | undefined
}

/** Narrow Cordis surface of `apply(ctx, rawConfig)`. */
export interface PluginContext {
  get?(name: string): unknown
  on?(event: string, listener: (...args: unknown[]) => unknown): (() => void) | void
  effect?(callback: () => (() => void) | void, label?: string): unknown
  logger?: LoggerLike
  readonly tools?: ToolRegistryLike
}

/**
 * Read one optional host service from the narrow plugin context.
 *
 * This is the one boundary where an `unknown` lookup becomes a structural
 * service type; call sites still guard the method they call.
 *
 * @param ctx - narrow plugin context passed to `apply`
 * @param name - context service key, for example `tools` or `sandboxPolicy`
 * @returns the service, or `undefined` when it is not mounted
 */
export function readService<T>(ctx: PluginContext, name: string): T | undefined {
  if (typeof ctx.get !== 'function') return undefined
  const value = ctx.get(name)
  return value === null || value === undefined ? undefined : (value as T)
}
