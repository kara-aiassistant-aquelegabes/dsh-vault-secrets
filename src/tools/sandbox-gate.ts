/**
 * The sandbox-mode gate for one secret_exec call.
 *
 * A session at the configured `sandboxMode` may run anything. A narrower one may
 * run a command the classifier positively recognises as a read, and nothing
 * else, so a session that is deliberately restricted can still look at a private
 * repository. A filesystem write is never a read, whatever the command does:
 * `outFile` and `createCwd` are refused before the classifier is asked, because
 * a read that writes a file would defeat the mode it runs in.
 *
 * @module @kara/dsh-vault-secrets/tools/sandbox-gate
 */

import { classifyCommand } from '../classify.js'
import { readService, type PluginContext, type SandboxPolicyLike } from '../host.js'
import type { SandboxMode } from '../types.js'

/** How to phrase a refusal when the session is narrower than `sandboxMode`. */
const MODE_HINT =
  'A command classified as a read runs in any session; switch to the configured sandboxMode to run anything else.'

/** Execution view the gate reads: the agent's session decides the mode. */
export interface SandboxGateExecution {
  readonly agent?: { readonly session?: unknown } | undefined
}

/** Settings subset the gate enforces. */
export interface SandboxGateConfig {
  readonly sandboxMode: SandboxMode
  readonly allowReads?: boolean | undefined
}

/** Inputs of one sandbox gate decision. */
export interface SandboxGateOptions {
  readonly ctx: PluginContext
  readonly exec?: SandboxGateExecution | undefined
  readonly config: SandboxGateConfig
  readonly programName: string
  readonly argv: readonly string[]
  readonly writes?: readonly string[]
}

/** Verdict of the sandbox gate: allowed, and whether it ran as a read-only exception. */
export type SandboxGateResult =
  | { readonly ok: true; readonly readOnly: boolean }
  | { readonly ok: false; readonly reason: string }

/**
 * Whether this session may run this command.
 *
 * @param options - context, execution, settings, resolved program name, classifier argv and writes
 * @returns allowed with its read-only flag, or the refusal naming the mode and reason
 */
export function sandboxGate({
  ctx,
  exec,
  config,
  programName,
  argv,
  writes = [],
}: SandboxGateOptions): SandboxGateResult {
  const policy = readService<SandboxPolicyLike>(ctx, 'sandboxPolicy')
  if (policy === undefined || typeof policy.resolve !== 'function') return { ok: true, readOnly: false }
  const wanted = config.sandboxMode
  const session = exec?.agent?.session
  const resolved = policy.resolve(session === undefined ? {} : { session })
  const mode = resolved?.mode
  if (mode === undefined || mode === wanted) return { ok: true, readOnly: false }
  if (writes.length > 0) {
    return {
      ok: false,
      reason: `secret_exec needs a ${wanted} session because this call writes to the filesystem (${writes.join(' and ')}), and this one is ${mode}. ${MODE_HINT}`,
    }
  }
  if (config.allowReads !== true) {
    return { ok: false, reason: `secret_exec needs a ${wanted} session and this one is ${mode}. ${MODE_HINT}` }
  }
  const verdict = classifyCommand(programName, argv)
  if (verdict.read !== true) {
    return {
      ok: false,
      reason: `secret_exec needs a ${wanted} session because this command is not a read, and this one is ${mode}: ${verdict.reason}. ${MODE_HINT}`,
    }
  }
  return { ok: true, readOnly: true }
}
