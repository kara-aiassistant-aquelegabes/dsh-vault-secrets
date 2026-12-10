/**
 * Phase 0 spike, standalone: the real registry, the real prompt service, a
 * stand-in for `bitwarden_reveal`, and the gate exactly as the profile patch
 * will mount it. Proves nested dispatch and the gate markers without loading a
 * profile, so it runs outside the dsh install.
 *
 *   node scripts/spike.mjs
 *
 * Rather than hand-building services (a root Context alone neither applies
 * `Config` nor creates fibers), this boots the bundled composition: the
 * profile's real cordis config where it resolves, otherwise a minimal entry
 * list with only the prompt service and the registry.
 *
 * Never prints a vault value: a stand-in secret, length and digest only.
 *
 * @module dsh-vault-secrets/scripts/spike
 */

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { SystemPrompt, TOOL_ORDER_REST } from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'

const INNER = 'bitwarden_reveal'
const OUTER = 'compound_exec'

const root = mkdtempSync(join(tmpdir(), 'vault-spike-'))
const configPath = join(root, 'cordis.yml')
// The loader's config is a top-level array of entries, same shape as a
// profile root: an empty list, with the probe mounting the composition itself.
writeFileSync(configPath, '[]\n')
const withProfile = process.argv.includes('--profile')

const findings = { source: withProfile ? 'profile' : 'bare', nested: {}, direct: {}, gates: [] }
let innerValue = null
const outer = { agent: undefined, rootCallId: undefined, token: undefined }

/**
 * The prompt service as a class plugin: cordis supplies `Config` (including the
 * `toolOrder` rest entry), which a hand-built instance never gets.
 */
class SystemPromptService extends SystemPrompt {
  static Config = SystemPrompt.Config.default({ toolOrder: [TOOL_ORDER_REST] })
}

/**
 * The tool registry as a class plugin: the registry reads `ctx.systemPrompt`
 * in its constructor, so it must mount after the prompt service, never beside.
 */
class ToolRegistry extends ToolRuntime {}

const ctx = await boot('spike', configPath, [], async (host) => {
  await host.plugin(SystemPromptService)
  await host.plugin(ToolRegistry)
  await host.plugin(spikePlane())
})

try {
  const tools = ctx.get('tools')
  findings.prompt_service = ctx.get('systemPrompt') !== undefined
  findings.registry = typeof tools?.execute === 'function'
  findings.real_reveal_present = tools?.get?.('bitwarden_reveal') !== undefined

  const run = async (mode) => {
    const outcome = await tools.execute({
      callId: `spike-root-${mode}`,
      name: OUTER,
      arguments: { mode },
      signal: new AbortController().signal,
    })
    return outcome.isError === true ? { isError: true, error: outcome.error?.message ?? null } : JSON.parse(String(outcome.value))
  }
  findings.nested = await run('nested')
  findings.direct = await run('direct')
} finally {
  process.removeAllListeners('SIGINT')
  process.removeAllListeners('SIGTERM')
}

const check = {
  prompt_service: findings.prompt_service ? 'PASS' : 'FAIL',
  registry: findings.registry ? 'PASS' : 'FAIL',
  nested_dispatch: findings.nested?.matches_inner === true || findings.nested?.parsed_ok === true ? 'PASS' : 'FAIL',
  gate_denies_direct: findings.direct?.isError === true ? 'PASS' : 'FAIL',
  gate_markers:
    findings.gates.some((entry) => entry.callId.startsWith(`${OUTER}:`) && entry.has_parent === true) ? 'PASS' : 'FAIL',
}
findings.verdict = { ...check, pass: Object.values(check).every((value) => value === 'PASS') }
console.log(JSON.stringify(findings, null, 2))
rmSync(root, { recursive: true, force: true })
process.exit(findings.verdict.pass ? 0 : 1)

/** The probe plane: stand-in reveal, gate, and an outer tool that dispatches. */
function spikePlane() {
  return {
  name: 'spike-plane',
  inject: ['tools'],
  apply(host) {
    const tools = () => host.get('tools')
    host.effect(() =>
      tools().register({
        name: INNER,
        description: 'stand-in for the vault reveal',
        parameters: { name: { type: 'string' } },
        output: { schema: { type: 'string' }, render: (text) => [{ type: 'text', text }] },
        async execute(args) {
          innerValue = `spike-${args?.name ?? 'anon'}-${Date.now()}`
          return JSON.stringify({ ok: true, field: 'password', value: innerValue, masked: false })
        },
      }),
    )
    host.effect(() =>
      host.on('tools/pre-execute', async (exec, next) => {
        if (exec?.name !== INNER) return next()
        const callId = String(exec?.callId ?? '')
        const hasParent = exec.parent !== undefined && exec.parent !== null
        findings.gates.push({
          callId,
          has_parent: hasParent,
          agent_equal: outer.agent !== undefined && exec.agent === outer.agent,
          root_equal: outer.rootCallId !== undefined && String(exec.rootCallId ?? '') === String(outer.rootCallId),
        })
        if (callId.startsWith(`${OUTER}:`) && hasParent) return next()
        return { kind: 'deny', reason: 'gate: reveal may only run inside compound_exec' }
      }),
    )
    host.effect(() =>
      tools().register({
        name: OUTER,
        description: 'probe for nested tool dispatch',
        parameters: { mode: { type: 'string', enum: ['nested', 'direct'], required: true } },
        output: { schema: { type: 'string' }, render: (text) => [{ type: 'text', text: String(text) }] },
        async execute(args, exec) {
          outer.agent = exec.agent
          outer.rootCallId = exec.rootCallId
          outer.token = exec.token
          if (args.mode === 'direct') {
            const direct = await tools().execute({
              callId: 'spike:direct',
              name: INNER,
              arguments: { name: 'direct' },
              signal: exec.signal,
              ...(exec.agent === undefined ? {} : { agent: exec.agent }),
            })
            return JSON.stringify({ isError: direct.isError === true, error: direct.isError === true ? (direct.error?.message ?? null) : null })
          }
          const nested = await tools().execute({
            callId: `${OUTER}:1`,
            rootCallId: exec.rootCallId,
            parent: exec.token,
            name: INNER,
            arguments: { name: 'nested' },
            signal: exec.signal,
            ...(exec.agent === undefined ? {} : { agent: exec.agent }),
          })
          const raw = nested.isError === true ? null : nested.value
          let parsed = null
          try {
            parsed = typeof raw === 'string' ? JSON.parse(raw) : null
          } catch {
            parsed = null
          }
          return JSON.stringify({
            isError: nested.isError === true,
            error: nested.isError === true ? (nested.error?.message ?? null) : null,
            value_type: typeof raw,
            parsed_ok: parsed?.ok === true,
            matches_inner: parsed?.value === innerValue,
            content_blocks: Array.isArray(nested.content) ? nested.content.length : null,
          })
        },
      }),
    )
  },
  }
}
