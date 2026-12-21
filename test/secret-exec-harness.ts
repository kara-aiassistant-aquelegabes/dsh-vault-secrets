/**
 * Shared fixtures for the secret_exec tests: a hand-built allowlist entry, a
 * stub vault registry bound to a fixed sandbox mode, and helpers that narrow a
 * refusal or parse the tool's JSON answer.
 */

import { realpathSync } from 'node:fs'
import { defineSecretExec } from '../dist/tools/secret-exec.js'
import type {
  SecretExecArgs,
  SecretExecConfig,
  SecretExecTool,
} from '../src/tools/secret-exec.ts'
import type { Allowlist, ProgramEntry, RevealSource, SecretExecPayload } from '../src/types.ts'
import { revealFailure, revealSuccess } from './harness.ts'

/** Real executable used as a stand-in allowlisted binary: the running node. */
export const NODE_BINARY = realpathSync(process.execPath)

/** Fixed vault value every stub reveal returns. */
export const TEST_SECRET = 'tok_tool_files_9f8e7d6c5b4a3210'

/** Entry override accepted by {@link buildEntry}; missing fields take safe defaults. */
export type EntrySpec = Partial<ProgramEntry> & { readonly name: string; readonly path: string }

/** Options of the stub tool builder. */
export interface StubToolOptions {
  /** Session sandbox mode reported by the policy; defaults to danger-full-access. */
  readonly mode?: string
  /** Whether the policy grants the read-only exception; defaults to true. */
  readonly allowReads?: boolean
  /** Ceiling overrides merged over the stub defaults. */
  readonly config?: Partial<SecretExecConfig>
  /** Make the stub vault answer with a failed reveal. */
  readonly revealFails?: boolean
  /** Message the failed reveal carries. */
  readonly revealError?: string
  /** Single allowlist entry; ignored when `entries` is given. */
  readonly entry?: EntrySpec
  /** Allowlist entries when a test needs more than one program. */
  readonly entries?: readonly ProgramEntry[]
  /** Omit the tools service so the reveal bridge reports it unavailable. */
  readonly noVault?: boolean
}

/** A bound tool with the internal reveals it recorded and the fixtures it was built from. */
export interface StubTool {
  readonly tool: SecretExecTool
  readonly revealed: RevealSource[]
  readonly settings: SecretExecConfig
  readonly allowlist: Allowlist
}

/** Outcome of a call expected to fail: its code and readable message. */
export interface Refusal {
  readonly code: string
  readonly message: string
}

/** Fill the required ProgramEntry fields around one test entry override. */
export function buildEntry(spec: EntrySpec): ProgramEntry {
  const { envVar: explicitEnvVar, delivery: explicitDelivery, ...rest } = spec
  const delivery = explicitDelivery ?? 'env'
  const envVar = explicitEnvVar ?? (delivery === 'env' ? 'SECRET_VALUE' : undefined)
  return {
    fallbacks: [],
    args: [],
    docs: '',
    enabled: true,
    aliases: [],
    ...rest,
    delivery,
    ...(envVar === undefined ? {} : { envVar }),
  }
}

/** Read the short code a thrown refusal carries, or `'none'`. */
export function refusalCode(error: unknown): string {
  if (error !== null && typeof error === 'object') {
    const code = Reflect.get(error, 'code')
    if (typeof code === 'string') return code
  }
  return 'none'
}

/** Read the readable message of an unknown thrown value. */
export function refusalMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error !== null && typeof error === 'object') {
    const message = Reflect.get(error, 'message')
    if (typeof message === 'string') return message
  }
  return String(error)
}

/**
 * Build the tool bound to a stub sandbox policy and a stub vault registry.
 *
 * The defaults are a node program, a danger-full-access session and a vault
 * that reveals {@link TEST_SECRET}; every other test states only what it changes.
 *
 * @param options - policy, vault, config and allowlist overrides
 * @returns the tool, recorded reveals and the fixtures behind it
 */
export function buildTool(options: StubToolOptions = {}): StubTool {
  const revealed: RevealSource[] = []
  const entries = options.entries ?? [buildEntry(options.entry ?? { name: 'node', path: NODE_BINARY })]
  const allowlist: Allowlist = {
    entries,
    report: [],
    problems: [],
    overlayPath: '/tmp/vault-secrets-test-allowlist.json',
  }
  const settings: SecretExecConfig = {
    sandboxMode: 'danger-full-access',
    allowReads: options.allowReads !== false,
    maxOutputBytes: 1_000_000,
    maxFileBytes: 4_000_000,
    ...(options.config ?? {}),
  }
  const mode = options.mode ?? 'danger-full-access'
  const vault = {
    get: (tool: string): unknown => (tool === 'bitwarden_reveal' ? { name: 'bitwarden_reveal' } : undefined),
    execute: async (input: { readonly calls: readonly { readonly id: string; readonly arguments: string }[] }) => ({
      results: input.calls.map((call) => {
        const parsed: unknown = JSON.parse(call.arguments)
        const source: RevealSource = parsed !== null && typeof parsed === 'object' ? (parsed as RevealSource) : {}
        revealed.push(source)
        const result =
          options.revealFails === true
            ? revealFailure(options.revealError ?? 'vault locked')
            : revealSuccess(TEST_SECRET, { id: 'item-1', name: 'stub' })
        return { callId: call.id, result }
      }),
    }),
  }
  const ctx = {
    get: (name: string): unknown => {
      if (name === 'sandboxPolicy') return { resolve: () => ({ mode }) }
      if (name === 'tools' && options.noVault !== true) return vault
      return undefined
    },
  }
  const tool = defineSecretExec({ ctx, configOf: () => settings, allowlistOf: () => allowlist })
  return { tool, revealed, settings, allowlist }
}

/** Run a tool call and return its structured refusal instead of throwing. */
export async function refusal(tool: SecretExecTool, args: SecretExecArgs): Promise<Refusal> {
  try {
    const value = await tool.execute({ item: 'stub', program: 'node', ...args }, {})
    return { code: 'none', message: `the call was not refused: ${value.slice(0, 300)}` }
  } catch (error) {
    return { code: refusalCode(error), message: refusalMessage(error) }
  }
}

/**
 * Parse the tool's JSON answer into the payload contract.
 *
 * The tool builds this payload itself; the cast only restores the declared
 * shape after `JSON.parse` loses it.
 *
 * @param value - canonical string value the tool returned
 * @returns the parsed payload
 */
export function parsePayload(value: string): SecretExecPayload {
  return JSON.parse(value) as SecretExecPayload
}

/** Run the tool with the default item and program and return its parsed payload. */
export async function runTool(tool: SecretExecTool, args: SecretExecArgs): Promise<SecretExecPayload> {
  const value = await tool.execute({ item: 'stub', program: 'node', ...args }, {})
  return parsePayload(value)
}
