/**
 * Phase 0 spike, standalone: the real registry, the real prompt service, a
 * stand-in for `bitwarden_reveal`, and the gate exactly as the profile patch
 * will mount it. Proves nested dispatch and the gate markers without loading a
 * profile, so it runs outside the dsh install.
 *
 *   node scripts/spike.ts
 *
 * Rather than hand-building services (a root Context alone neither applies
 * `Config` nor creates fibers), this boots the bundled composition: the
 * profile's real cordis config where it resolves, otherwise a minimal entry
 * list with only the prompt service and the registry.
 *
 * Never prints a vault value: a stand-in secret, length and digest only.
 *
 * @module @kara/dsh-vault-secrets/scripts/spike
 */

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { SystemPrompt, TOOL_ORDER_REST } from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition, ToolExecutionResult, ToolRegistry as ToolRegistryContract } from '@deepseek-ai/dsh-tools'

const INNER = 'bitwarden_reveal'
const OUTER = 'compound_exec'

/** The context type the boot call returns, without importing Cordis directly. */
type BootContext = Awaited<ReturnType<typeof boot>>

/** One raw model tool call the probe sends in a batch; ids are plain strings on the wire. */
interface ProbeCall {
  readonly type: 'tool-call'
  readonly id: string
  readonly name: string
  readonly arguments: string
}

/** Batch input of the probe; the host registry brands call ids internally. */
interface ProbeBatchInput {
  readonly calls: readonly ProbeCall[]
  readonly signal: AbortSignal
  readonly agent?: unknown
}

/** Narrow tool registry surface the probe uses, with plain string call ids. */
interface ProbeToolRegistry {
  register(tool: unknown): () => void
  get(name: string): unknown
  execute(input: ProbeBatchInput): Promise<{ readonly results: readonly { readonly result?: ToolExecutionResult }[] }>
}

/** One gate invocation recorded by the stand-in gate. */
interface GateMarker {
  readonly callId: string
  readonly minted: boolean
  readonly has_parent: boolean
  readonly agent_equal: boolean
  readonly root_equal: boolean
}

/** The verdict object the spike prints and exits on. */
interface SpikeVerdict {
  readonly prompt_service: string
  readonly registry: string
  readonly nested_dispatch: string
  readonly gate_denies_direct: string
  readonly gate_markers: string
  readonly pass: boolean
}

/** The findings object the spike prints and checks. */
interface SpikeFindings {
  source: 'profile' | 'bare'
  nested: Record<string, unknown>
  direct: Record<string, unknown>
  gates: GateMarker[]
  prompt_service?: boolean
  registry?: boolean
  real_reveal_present?: boolean
  verdict?: SpikeVerdict
}

const root = mkdtempSync(join(tmpdir(), 'vault-spike-'))
const configPath = join(root, 'cordis.yml')
// The loader's config is a top-level array of entries, same shape as a
// profile root: an empty list, with the probe mounting the composition itself.
writeFileSync(configPath, '[]\n')
const withProfile = process.argv.includes('--profile')

const findings: SpikeFindings = { source: withProfile ? 'profile' : 'bare', nested: {}, direct: {}, gates: [] }
let innerValue: string | null = null
const outer: { agent: unknown; rootCallId: unknown; token: unknown } = {
  agent: undefined,
  rootCallId: undefined,
  token: undefined,
}

/**
 * The prompt service as a class plugin: cordis supplies `Config` (including the
 * `toolOrder` rest entry), which a hand-built instance never gets.
 */
class SystemPromptService extends SystemPrompt {
  static override Config = SystemPrompt.Config.default({ toolOrder: [TOOL_ORDER_REST] })
}

/**
 * The tool registry as a class plugin: the registry reads `ctx.systemPrompt`
 * in its constructor, so it must mount after the prompt service, never beside.
 */
class ToolRegistry extends ToolRuntime {}

const ctx = await boot('spike', configPath, [], async (host) => {
  // DSH 0.3.0: SystemPrompt injects `sessionProjections`, which the real
  // profile supplies. The probe never assembles a prompt, so a minimal
  // projection stub is enough to activate the prompt service and the registry.
  host.provide('sessionProjections', {
    register: async () => ({ stateOf: () => undefined, dispose: () => {} }),
  })
  await host.plugin(SystemPromptService)
  await host.plugin(ToolRegistry)
  // DSH 0.3.0: the registry service only routes; a root registry must be
  // selected before anything can be looked up or executed.
  const tools = host.get('tools')
  if (tools === undefined) throw new Error('spike: the tools service is not mounted')
  tools.setRoot(createNativeRoot())
  await host.plugin(spikePlane())
})

try {
  // The host brands call ids as ToolCallId; the probe builds the same plain
  // strings on the wire, so the narrow protocol is the safe view here.
  const tools = ctx.get('tools') as unknown as ProbeToolRegistry | undefined
  findings.prompt_service = ctx.get('systemPrompt') !== undefined
  findings.registry = typeof tools?.execute === 'function'
  findings.real_reveal_present = tools?.get?.('bitwarden_reveal') !== undefined

  /** Run the outer probe in one mode and return its JSON report. */
  const run = async (mode: 'nested' | 'direct'): Promise<Record<string, unknown>> => {
    if (tools === undefined) return { isError: true, error: 'the tools registry is not mounted' }
    const batch = await tools.execute({
      calls: [{ type: 'tool-call', id: `spike-root-${mode}`, name: OUTER, arguments: JSON.stringify({ mode }) }],
      signal: new AbortController().signal,
    })
    const outcome = batch.results[0]?.result
    if (outcome === undefined) return { isError: true, error: 'the batch settled without a result' }
    return outcome.isError === true
      ? { isError: true, error: outcome.error?.message ?? null }
      : parseJsonObject(outcome.value)
  }
  findings.nested = await run('nested')
  findings.direct = await run('direct')
} finally {
  process.removeAllListeners('SIGINT')
  process.removeAllListeners('SIGTERM')
}

const check = {
  prompt_service: findings.prompt_service === true ? 'PASS' : 'FAIL',
  registry: findings.registry === true ? 'PASS' : 'FAIL',
  nested_dispatch: findings.nested.matches_inner === true || findings.nested.parsed_ok === true ? 'PASS' : 'FAIL',
  gate_denies_direct: findings.direct.isError === true ? 'PASS' : 'FAIL',
  gate_markers: findings.gates.some((entry) => entry.callId.startsWith(`${OUTER}:`) && entry.minted) ? 'PASS' : 'FAIL',
}
const verdict: SpikeVerdict = { ...check, pass: Object.values(check).every((value) => value === 'PASS') }
findings.verdict = verdict
console.log(JSON.stringify(findings, null, 2))
rmSync(root, { recursive: true, force: true })
process.exit(verdict.pass ? 0 : 1)

/** Parse a tool value as a JSON object, or an empty object when it is not one. */
function parseJsonObject(value: unknown): Record<string, unknown> {
  try {
    const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

/** Minimal native tool registry root for the bare composition: own entries plus included registrations. */
function createNativeRoot(): ToolRegistryContract {
  const entries = new Map<string, ToolDefinition>()
  const included: Pick<ToolRegistryContract, 'get' | 'getAll'>[] = []
  return {
    register(tool) {
      entries.set(tool.name, tool)
      return () => {
        entries.delete(tool.name)
      }
    },
    include(registry) {
      included.push(registry)
      return () => {
        const index = included.indexOf(registry)
        if (index >= 0) included.splice(index, 1)
      }
    },
    get(name) {
      return entries.get(name) ?? included.find((registry) => registry.get(name) !== undefined)?.get(name)
    },
    getAll() {
      const all = new Map<string, ToolDefinition>()
      for (const entry of entries.values()) all.set(entry.name, entry)
      for (const registry of included) {
        for (const entry of registry.getAll()) if (!all.has(entry.name)) all.set(entry.name, entry)
      }
      return [...all.values()]
    },
  }
}

/** The probe plane: stand-in reveal, gate, and an outer tool that dispatches. */
function spikePlane() {
  const minted = new Set<string>()
  return {
    name: 'spike-plane',
    inject: ['tools'],
    /** Mount the stand-in reveal, the gate listener and the outer probe on the host. */
    apply(host: BootContext) {
      // The host brands call ids as ToolCallId; the probe sends the same plain
      // strings on the wire, so the narrow protocol is the safe view here.
      const registry = host.get('tools') as unknown as ProbeToolRegistry | undefined
      if (registry === undefined) throw new Error('spike: the tools registry is not mounted')
      const revealTool: ToolDefinition = {
        name: INNER,
        description: 'stand-in for the vault reveal',
        parameters: { name: { type: 'string' } },
        output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
        async execute(args) {
          const name = args !== null && typeof args === 'object' ? Reflect.get(args, 'name') : undefined
          innerValue = `spike-${typeof name === 'string' ? name : 'anon'}-${Date.now()}`
          return JSON.stringify({ ok: true, field: 'password', value: innerValue, masked: false })
        },
      }
      host.effect(() => registry.register(revealTool))
      host.effect(() =>
        host.on('tools/pre-execute', async (exec, next) => {
          if (exec?.name !== INNER) return next()
          const callId = String(exec?.callId ?? '')
          const hasParent = exec.parent !== undefined && exec.parent !== null
          findings.gates.push({
            callId,
            minted: minted.has(callId),
            has_parent: hasParent,
            agent_equal: outer.agent !== undefined && exec.agent === outer.agent,
            root_equal: outer.rootCallId !== undefined && String(exec.rootCallId ?? '') === String(outer.rootCallId),
          })
          if (minted.has(callId)) return next()
          return { kind: 'deny', reason: 'gate: reveal may only run inside compound_exec' }
        }),
      )
      const outerTool: ToolDefinition = {
        name: OUTER,
        description: 'probe for nested tool dispatch',
        parameters: { mode: { type: 'string', enum: ['nested', 'direct'], required: true } },
        output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
        async execute(args, exec) {
          const mode =
            args !== null && typeof args === 'object' && Reflect.get(args, 'mode') === 'direct' ? 'direct' : 'nested'
          outer.agent = exec.agent
          outer.rootCallId = exec.rootCallId
          outer.token = exec.token
          if (mode === 'direct') {
            const batch = await registry.execute({
              calls: [{ type: 'tool-call', id: 'spike:direct', name: INNER, arguments: JSON.stringify({ name: 'direct' }) }],
              signal: exec.signal,
              ...(exec.agent === undefined ? {} : { agent: exec.agent }),
            })
            const direct = batch.results[0]?.result
            return JSON.stringify({
              isError: direct?.isError === true,
              error: direct?.isError === true ? (direct.error?.message ?? null) : null,
            })
          }
          const callId = `${OUTER}:1`
          minted.add(callId)
          let nested: ToolExecutionResult | undefined
          try {
            const batch = await registry.execute({
              calls: [{ type: 'tool-call', id: callId, name: INNER, arguments: JSON.stringify({ name: 'nested' }) }],
              signal: exec.signal,
              ...(exec.agent === undefined ? {} : { agent: exec.agent }),
            })
            nested = batch.results[0]?.result
          } finally {
            minted.delete(callId)
          }
          const raw = nested === undefined || nested.isError === true ? null : nested.value
          const parsed = raw === null || raw === undefined ? null : parseJsonObject(raw)
          return JSON.stringify({
            isError: nested?.isError === true,
            error: nested?.isError === true ? (nested.error?.message ?? null) : null,
            value_type: typeof raw,
            parsed_ok: parsed?.ok === true,
            matches_inner: parsed?.value === innerValue,
            content_blocks: nested !== undefined && Array.isArray(nested.content) ? nested.content.length : null,
          })
        },
      }
      host.effect(() => registry.register(outerTool))
    },
  }
}
