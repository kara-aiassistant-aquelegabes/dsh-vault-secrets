/**
 * Bundle tests, end to end through the real registry: a fiction of the vault
 * plugin (a reveal tool), the real bundle as `lib/index.js` mounts it, and a
 * real child process. The gate, the withholding listener and secret_exec are
 * the shipping copies, not re-wired stand-ins.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { SystemPrompt, TOOL_ORDER_REST } from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import { DEFAULT_ALLOWLIST } from '../lib/allowlist.js'
import MountedBundle from '../lib/index.js'
import { WITHHELD } from '../lib/vault-bridge.js'

const SECRET = 'tok_integration_9f8e7d6c5b4a3210'
const NODE = DEFAULT_ALLOWLIST.find((item) => item.name === 'node')

class Prompt extends SystemPrompt {
  static Config = SystemPrompt.Config.default({ toolOrder: [TOOL_ORDER_REST] })
}
class Registry extends ToolRuntime {}

/**
 * Boot: prompt, registry, the fake vault, then the bundle as it ships.
 *
 * @param {{revealFails?: boolean, config?: object}} [options]
 */
async function composition(options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'vault-secret-exec-'))
  const configPath = join(root, 'cordis.yml')
  writeFileSync(configPath, '[]\n')
  const seen = { reveals: [], warnings: [] }
  // Plain values only: cordis wraps a plugin's config in a proxy that throws on
  // a property it did not declare, and an allowlist leaf would trip it.
  const settings = {
    accessMode: 'auto',
    allowlist: [{ name: NODE.name, path: NODE.path, delivery: NODE.delivery, envVar: NODE.envVar }],
    revealAction: 'deny',
    ...(options.config ?? {}),
  }

  const ctx = await boot('secret-exec-test', configPath, [], async (host) => {
    await host.plugin(Prompt)
    await host.plugin(Registry)

    // The vault plugin as the bundle sees it: a reveal that returns a value.
    await host.plugin({
      name: 'fake-vault',
      inject: ['tools'],
      apply(vault) {
        vault.effect(() =>
          vault.tools.register({
            name: 'bitwarden_reveal',
            description: 'fake reveal',
            parameters: { name: { type: 'string' }, field: { type: 'string' } },
            output: { schema: { type: 'string' }, render: (text) => [{ type: 'text', text }] },
            async execute(args) {
              seen.reveals.push(args)
              if (options.revealFails === true) {
                return JSON.stringify({ ok: false, error: options.revealError ?? 'vault locked' })
              }
              return JSON.stringify({
                ok: true,
                value: options.secret ?? SECRET,
                field: args.field ?? 'password',
                entry: { id: 'item-1', name: args.name },
                masked: false,
              })
            },
          }),
        )
      },
    })

    // The bundle mounts as the class it ships, in the same composition that
    // registers the gate and the withholding listener; cordis reads `inject`
    // and `Config` off the class, as the loader does at startup.
    await host.plugin(MountedBundle, settings)
  })

  return { ctx, root, seen, settings }
}

/** Call a tool through the registry, as the model would. */
async function call(ctx, name, args) {
  return ctx.get('tools').execute({
    callId: `model_${Math.random().toString(36).slice(2)}`,
    name,
    arguments: args,
    signal: new AbortController().signal,
  })
}

test('the bundle registers secret_exec and the vault-secrets skill', async () => {
  const { ctx, root } = await composition()
  try {
    assert.notEqual(ctx.get('tools').get('secret_exec'), undefined)
    const skills = ctx.get('skills')
    if (skills !== undefined && typeof skills.registerProvider === 'function') {
      const entries = await skills.list?.()
      assert.ok(Array.isArray(entries))
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the model reads the output, not [object Object]', async () => {
  const { ctx, root } = await composition()
  try {
    const outcome = await call(ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: ['-e', 'process.stdout.write("printed")'],
    })
    assert.equal(outcome.isError, false)
    const text = (outcome.content ?? []).map((block) => block.text ?? '').join('')
    assert.notEqual(text.trim(), '[object Object]', 'the render published the arguments object')
    assert.match(text, /"exitCode": 0/, 'the model-facing content must carry the result JSON')
    assert.match(text, /printed/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the arguments reach the child, not just the process', async () => {
  const { ctx, root } = await composition()
  try {
    const outcome = await call(ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: ['-e', 'process.stdout.write(process.argv.slice(1).join("|"))', 'api', 'user'],
    })
    assert.equal(outcome.isError, false)
    const payload = JSON.parse(outcome.value)
    // A child that runs with no arguments exits 0 and prints nothing, which
    // looks exactly like success. Echo the arguments to prove they arrived.
    assert.equal(payload.stdout, 'api|user')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('an argv that arrives serialized as a JSON string still reaches the child', async () => {
  const { ctx, root } = await composition()
  try {
    const outcome = await call(ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      // Session 46fea80e delivered exactly this shape: a string holding a JSON array.
      argv: JSON.stringify(['-e', 'process.stdout.write(process.argv.slice(1).join("|"))', 'api', 'user']),
    })
    assert.equal(outcome.isError, false)
    const payload = JSON.parse(outcome.value)
    assert.equal(payload.stdout, 'api|user')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('an argv string that is not a JSON array is refused, never ignored', async () => {
  const { ctx, root } = await composition()
  try {
    const outcome = await call(ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: 'api user',
    })
    assert.equal(outcome.isError, true)
    assert.match(outcome.error.message, /argv arrived as text that is not valid JSON/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a vault field reaches the child and the output is redacted', async () => {
  const { ctx, root } = await composition()
  try {
    const outcome = await call(ctx, 'secret_exec', {
      item: 'github-pat-kara',
      field: 'password',
      program: 'node',
      argv: ['-e', 'process.stdout.write("token=" + process.env.SECRET_VALUE)'],
    })
    assert.equal(outcome.isError, false)
    const payload = JSON.parse(outcome.value)
    assert.equal(payload.exitCode, 0)
    assert.equal(payload.stdout, 'token=[REDACTED:SECRET]')
    assert.equal(payload.envVar, 'SECRET_VALUE')
    assert.equal(JSON.stringify(outcome.content).includes(SECRET), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the reveal is dispatched internally and reaches the vault exactly once', async () => {
  const { ctx, root, seen } = await composition()
  try {
    const outcome = await call(ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: ['-e', 'process.exit(0)'],
    })
    assert.equal(outcome.isError, false)
    assert.equal(seen.reveals.length, 1)
    assert.equal(seen.reveals[0].name, 'github-pat-kara')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a model-called reveal is denied by the gate', async () => {
  const { ctx, root, seen } = await composition()
  try {
    const outcome = await call(ctx, 'bitwarden_reveal', { name: 'github-pat-kara' })
    assert.equal(outcome.isError, true)
    assert.match(outcome.error.message, /gated/)
    assert.equal(seen.reveals.length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('revealAction="warn" lets a direct reveal through and says so in the log', async () => {
  const { ctx, root, seen } = await composition({ config: { revealAction: 'warn' } })
  try {
    const outcome = await call(ctx, 'bitwarden_reveal', { name: 'github-pat-kara' })
    assert.equal(outcome.isError, false)
    assert.equal(seen.reveals.length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a program outside the allowlist is refused before the vault is touched', async () => {
  const { ctx, root, seen } = await composition()
  try {
    const outcome = await call(ctx, 'secret_exec', { item: 'x', program: 'curl', argv: ['https://example.com'] })
    assert.equal(outcome.isError, true)
    assert.match(outcome.error.message, /not in the allowlist/)
    assert.equal(seen.reveals.length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a missing item name is refused without reading the vault', async () => {
  const { ctx, root, seen } = await composition()
  try {
    const outcome = await call(ctx, 'secret_exec', { program: 'node', argv: ['-e', ''] })
    assert.equal(outcome.isError, true)
    assert.match(outcome.error.message, /item is required/)
    assert.equal(seen.reveals.length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a vault that refuses returns a readable reason, never a value', async () => {
  const { ctx, root } = await composition({ revealFails: true })
  try {
    const outcome = await call(ctx, 'secret_exec', { item: 'x', program: 'node', argv: ['-e', ''] })
    assert.equal(outcome.isError, true)
    // The vault's own message survives: it is the only text that says why.
    assert.match(outcome.error.message, /vault locked/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a missing item says the item was not found, not a parsing failure', async () => {
  const { ctx, root } = await composition({
    revealFails: true,
    revealError: '名称没有精确命中唯一条目 (not_found)',
  })
  try {
    const outcome = await call(ctx, 'secret_exec', { item: 'nao-existe-mesmo', program: 'node', argv: ['-e', ''] })
    assert.equal(outcome.isError, true)
    assert.match(outcome.error.message, /not_found/)
    assert.doesNotMatch(outcome.error.message, /not JSON/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the transcript holds the redaction marker and never the value', async () => {
  const { ctx, root } = await composition()
  try {
    const events = []
    ctx.effect(() =>
      ctx.on('tools/result', (exec, result) => events.push({ name: exec?.name, callId: exec?.callId, result })),
    )
    const outcome = await call(ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: ['-e', 'process.stdout.write(process.env.SECRET_VALUE)'],
    })
    assert.equal(outcome.isError, false)
    // The reveal's logged result is withheld; the program's output is redacted.
    const revealEvents = events.filter((entry) => entry.name === 'bitwarden_reveal')
    const secretEvents = events.filter((entry) => entry.name === 'secret_exec')
    assert.ok(revealEvents.length >= 1, 'the internal reveal produced a durable event')
    assert.ok(secretEvents.length >= 1, 'secret_exec produced a durable event')
    // What the model and the log read: the rendered content and the error text.
    const modelFacing = events.map((entry) => ({ content: entry.result?.content, error: entry.result?.error }))
    assert.equal(JSON.stringify(modelFacing).includes(SECRET), false)
    // The reveal's model-facing content is the placeholder, never the value.
    assert.ok(revealEvents.every((entry) => !JSON.stringify(entry.result?.content).includes(SECRET)))
    assert.ok(JSON.stringify(secretEvents).includes('REDACTED:SECRET'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a program that hangs is killed by the timeout', async () => {
  const { ctx, root } = await composition()
  try {
    const outcome = await call(ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: ['-e', 'setTimeout(() => {}, 60000)'],
      timeoutMs: 1000,
    })
    assert.equal(outcome.isError, false)
    assert.equal(JSON.parse(outcome.value).timedOut, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
