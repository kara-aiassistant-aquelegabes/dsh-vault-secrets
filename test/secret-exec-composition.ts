/**
 * Shared composition for the secret_exec integration tests: one real registry,
 * a fake vault plugin, the bundle mounted from `dist/index.js`, and helpers that
 * call a tool through the batch API and read its outcome.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { SystemPrompt, TOOL_ORDER_REST } from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { DEFAULT_ALLOWLIST } from '../dist/allowlist.js'
import MountedBundle from '../dist/index.js'
import type { SecretExecPayload } from '../src/types.ts'
import { SESSION_PROJECTIONS_STUB, createNativeRoot } from './harness.ts'

/** Fixed vault value the fake reveal returns unless a test overrides it. */
export const INTEGRATION_SECRET = 'tok_integration_9f8e7d6c5b4a3210'

/** The boot context type the composition hands back. */
export type BootContext = Awaited<ReturnType<typeof boot>>

/** The catalog's node entry; the tests fail clearly when it is missing. */
function catalogNode(): { readonly name: string; readonly path: string } {
  const entry = DEFAULT_ALLOWLIST.find((item) => item.name === 'node')
  if (entry === undefined) throw new Error('the catalog must define the node entry')
  return entry
}

const NODE = catalogNode()

class Prompt extends SystemPrompt {
  static override Config = SystemPrompt.Config.default({ toolOrder: [TOOL_ORDER_REST] })
}

class Registry extends ToolRuntime {}

/** One raw model call the test sends to the registry batch. */
interface CallBlock {
  readonly type: 'tool-call'
  readonly id: string
  readonly name: string
  readonly arguments: string
}

/** Batch input of one model call, with plain string call ids. */
interface BatchInput {
  readonly calls: readonly CallBlock[]
  readonly signal: AbortSignal
}

/** Execution outcome the tests read from the registry. */
export interface Outcome {
  readonly isError?: boolean
  readonly value?: unknown
  readonly error?: { readonly message?: string } | null
  readonly content?: readonly { readonly type?: string; readonly text?: string }[]
}

/** Narrow tools-service surface the test uses. */
export interface ToolsServiceLike {
  setRoot(root: unknown): unknown
  get(name: string): unknown
  execute(input: BatchInput): Promise<{ readonly results: readonly { readonly callId?: string; readonly result?: Outcome }[] }>
}

/** Narrow skills-service surface the test uses. */
export interface SkillsServiceLike {
  registerProvider?(create: () => unknown): unknown
  list?(): Promise<readonly unknown[]>
}

/** The vault stand-in's boot context: the one effect and registry slice it uses. */
interface FakeVaultContext {
  readonly tools: { register(tool: ToolDefinition): (() => void) | void }
  effect(callback: () => (() => void) | void): unknown
}

/** One reveal call recorded by the fake vault. */
export interface RevealedCall {
  readonly name?: string
  readonly field?: string
}

/** Options of the end-to-end composition. */
export interface CompositionOptions {
  readonly revealFails?: boolean
  readonly revealError?: string
  readonly secret?: string
  readonly config?: Readonly<Record<string, unknown>>
  /** Use the built-in catalog from `config.json`; defaults to closed mode. */
  readonly catalog?: boolean
  /** Plugin `allowlist` entries; defaults to the one hermetic node entry. */
  readonly allowlistEntries?: readonly Readonly<Record<string, unknown>>[]
  /** Overlay programs written to a JSON file in the composition root and passed as `allowlistFile`. */
  readonly overlayPrograms?: readonly Readonly<Record<string, unknown>>[]
}

/** What one composition exposes to the tests. */
export interface Composition {
  readonly ctx: BootContext
  readonly root: string
  readonly seen: { readonly reveals: RevealedCall[] }
  readonly settings: Readonly<Record<string, unknown>>
}

/** Read a property off an unknown value, or `undefined` when it is not an object. */
export function fieldOf(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' ? Reflect.get(value, key) : undefined
}

/** Read the narrow tools service off the boot context. */
export function registryOf(ctx: BootContext): ToolsServiceLike {
  const registry = ctx.get('tools') as unknown as ToolsServiceLike | undefined
  if (registry === undefined) throw new Error('secret-exec-test: the tools service did not mount')
  return registry
}

/** The fake vault plugin: registers the stand-in `bitwarden_reveal` tool. */
function fakeVaultPlugin(
  options: CompositionOptions,
  seen: { readonly reveals: RevealedCall[] },
): { name: string; inject: string[]; apply(vault: unknown): void } {
  const reveal: ToolDefinition = {
    name: 'bitwarden_reveal',
    description: 'fake reveal',
    parameters: { name: { type: 'string' }, field: { type: 'string' } },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    async execute(args) {
      const name = fieldOf(args, 'name')
      const field = fieldOf(args, 'field')
      seen.reveals.push({
        ...(typeof name === 'string' ? { name } : {}),
        ...(typeof field === 'string' ? { field } : {}),
      })
      if (options.revealFails === true) {
        return JSON.stringify({ ok: false, error: options.revealError ?? 'vault locked' })
      }
      return JSON.stringify({
        ok: true,
        value: options.secret ?? INTEGRATION_SECRET,
        field: typeof field === 'string' ? field : 'password',
        entry: { id: 'item-1', name },
        masked: false,
      })
    },
  }
  return {
    name: 'fake-vault',
    inject: ['tools'],
    apply(vault: unknown) {
      // The Cordis context is narrowed to the two members this stand-in reads;
      // `host.plugin` has already provided `tools` before `apply` runs.
      const scope = vault as FakeVaultContext
      scope.effect(() => scope.tools.register(reveal))
    },
  }
}

/**
 * Boot: prompt, registry, the fake vault, then the bundle as it ships.
 *
 * `catalog: false` makes the composition hermetic: only the explicit node
 * allowlist entry applies, without reading the catalog or an agent overlay.
 *
 * @param options - reveal behavior and settings overrides
 * @returns the booted context and what the fake vault saw
 */
export async function composition(options: CompositionOptions = {}): Promise<Composition> {
  const root = mkdtempSync(join(tmpdir(), 'vault-secret-exec-'))
  const configPath = join(root, 'cordis.yml')
  writeFileSync(configPath, '[]\n')
  const seen = { reveals: [] as RevealedCall[] }
  const allowlist = options.allowlistEntries ?? [
    { name: NODE.name, path: NODE.path, delivery: 'env', envVar: 'SECRET_VALUE' },
  ]
  const overlayPath = join(root, 'allowlist.json')
  if (options.overlayPrograms !== undefined) {
    writeFileSync(overlayPath, JSON.stringify({ programs: options.overlayPrograms }))
  }
  // Plain values only: cordis wraps a plugin's config in a proxy that throws on
  // a property it did not declare, and an allowlist leaf would trip it.
  const settings: Record<string, unknown> = {
    accessMode: 'auto',
    catalog: options.catalog === true,
    allowlistOverlay: options.overlayPrograms !== undefined,
    ...(options.overlayPrograms === undefined ? {} : { allowlistFile: overlayPath }),
    allowlist,
    revealAction: 'deny',
    ...(options.config ?? {}),
  }

  const ctx = await boot('secret-exec-test', configPath, [], async (host) => {
    host.provide('sessionProjections', SESSION_PROJECTIONS_STUB)
    await host.plugin(Prompt)
    await host.plugin(Registry)
    const registry = host.get('tools') as unknown as ToolsServiceLike | undefined
    if (registry === undefined) throw new Error('secret-exec-test: the tools service did not mount')
    registry.setRoot(createNativeRoot())
    // The bundle mounts as the class it ships, in the same composition that
    // registers the gate and the withholding listener; cordis reads `inject`
    // and `Config` off the class, as the loader does at startup.
    await host.plugin(fakeVaultPlugin(options, seen))
    await host.plugin(MountedBundle, settings)
  })

  return { ctx, root, seen, settings }
}

/** Call a tool through the registry, as the model would. */
export async function call(ctx: BootContext, name: string, args: Record<string, unknown>): Promise<Outcome> {
  const batch = await registryOf(ctx).execute({
    calls: [
      {
        type: 'tool-call',
        id: `model_${Math.random().toString(36).slice(2)}`,
        name,
        arguments: JSON.stringify(args),
      },
    ],
    signal: new AbortController().signal,
  })
  const outcome = batch.results[0]?.result
  if (outcome === undefined) throw new Error('the batch settled without a result')
  return outcome
}

/** Parse the JSON payload a successful secret_exec outcome carries. */
export function payloadOf(outcome: Outcome): SecretExecPayload {
  if (typeof outcome.value !== 'string') throw new Error('secret_exec returned no string value')
  // The tool builds this payload itself; the cast restores the declared shape
  // after JSON.parse loses it.
  return JSON.parse(outcome.value) as SecretExecPayload
}

/** The model-facing text of one tool outcome. */
export function textOf(outcome: Outcome): string {
  return (outcome.content ?? []).map((block) => block.text ?? '').join('')
}

/** The error text of a failed tool outcome. */
export function failureText(outcome: Outcome): string {
  return String(outcome.error?.message ?? '')
}

/** Remove a composition's temporary config directory after a test. */
export function cleanup(compositionResult: Composition): void {
  rmSync(compositionResult.root, { recursive: true, force: true })
}
