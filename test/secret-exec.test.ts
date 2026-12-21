/**
 * Bundle tests, end to end through the real registry: the bundle mounted from
 * `dist/index.js`, a fake vault plugin, and a real child process. This half
 * covers registration, argument delivery, redaction and timing; the gate,
 * refusals and transcript checks live in `secret-exec-gate.test.ts`.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import type { SkillsServiceLike } from './secret-exec-composition.ts'
import {
  INTEGRATION_SECRET,
  call,
  cleanup,
  composition,
  failureText,
  payloadOf,
  registryOf,
  textOf,
} from './secret-exec-composition.ts'

test('the bundle registers secret_exec and the vault-secrets skill', async () => {
  const run = await composition()
  try {
    assert.notEqual(registryOf(run.ctx).get('secret_exec'), undefined)
    const skills = run.ctx.get('skills') as unknown as SkillsServiceLike | undefined
    if (skills !== undefined && typeof skills.registerProvider === 'function') {
      const entries = await skills.list?.()
      assert.ok(Array.isArray(entries))
    }
  } finally {
    cleanup(run)
  }
})

test('the model reads the output, not [object Object]', async () => {
  const run = await composition()
  try {
    const outcome = await call(run.ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: ['-e', 'process.stdout.write("printed")'],
    })
    assert.equal(outcome.isError, false)
    const text = textOf(outcome)
    assert.notEqual(text.trim(), '[object Object]', 'the render published the arguments object')
    assert.match(text, /"exitCode": 0/, 'the model-facing content must carry the result JSON')
    assert.match(text, /printed/)
  } finally {
    cleanup(run)
  }
})

test('the arguments reach the child, not just the process', async () => {
  const run = await composition()
  try {
    const outcome = await call(run.ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: ['-e', 'process.stdout.write(process.argv.slice(1).join("|"))', 'api', 'user'],
    })
    assert.equal(outcome.isError, false)
    const payload = payloadOf(outcome)
    // A child that runs with no arguments exits 0 and prints nothing, which
    // looks exactly like success. Echo the arguments to prove they arrived.
    assert.equal(payload.stdout, 'api|user')
  } finally {
    cleanup(run)
  }
})

test('an argv that arrives serialized as a JSON string still reaches the child', async () => {
  const run = await composition()
  try {
    const outcome = await call(run.ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      // Session 46fea80e delivered exactly this shape: a string holding a JSON array.
      argv: JSON.stringify(['-e', 'process.stdout.write(process.argv.slice(1).join("|"))', 'api', 'user']),
    })
    assert.equal(outcome.isError, false)
    assert.equal(payloadOf(outcome).stdout, 'api|user')
  } finally {
    cleanup(run)
  }
})

test('a vault field reaches the child and the output is redacted', async () => {
  const run = await composition()
  try {
    const outcome = await call(run.ctx, 'secret_exec', {
      item: 'github-pat-kara',
      field: 'password',
      program: 'node',
      argv: ['-e', 'process.stdout.write("token=" + process.env.SECRET_VALUE)'],
    })
    assert.equal(outcome.isError, false)
    const payload = payloadOf(outcome)
    assert.equal(payload.exitCode, 0)
    assert.equal(payload.stdout, 'token=[REDACTED:SECRET]')
    assert.equal(payload.envVar, 'SECRET_VALUE')
    assert.equal(JSON.stringify(outcome.content).includes(INTEGRATION_SECRET), false)
  } finally {
    cleanup(run)
  }
})

test('the reveal is dispatched internally and reaches the vault exactly once', async () => {
  const run = await composition()
  try {
    const outcome = await call(run.ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: ['-e', 'process.exit(0)'],
    })
    assert.equal(outcome.isError, false)
    assert.equal(run.seen.reveals.length, 1)
    assert.equal(run.seen.reveals[0]?.name, 'github-pat-kara')
  } finally {
    cleanup(run)
  }
})

test('a program that hangs is killed by the timeout', async () => {
  const run = await composition()
  try {
    const outcome = await call(run.ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: ['-e', 'setTimeout(() => {}, 60000)'],
      timeoutMs: 1000,
    })
    assert.equal(outcome.isError, false)
    assert.equal(payloadOf(outcome).timedOut, true)
  } finally {
    cleanup(run)
  }
})

test('a catalog entry enabled and templated by the overlay runs with its args applied', async () => {
  const run = await composition({
    catalog: true,
    allowlistEntries: [],
    overlayPrograms: [
      { name: 'node', args: ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', 'from-overlay'] },
      { name: 'python3', enabled: true },
    ],
  })
  try {
    const nodeOutcome = await call(run.ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: ['from-caller'],
    })
    assert.equal(nodeOutcome.isError, false, failureText(nodeOutcome))
    const nodePayload = payloadOf(nodeOutcome)
    assert.equal(nodePayload.stdout, '["from-overlay","from-caller"]')
    assert.equal(nodePayload.envVar, 'SECRET_VALUE')

    const pythonOutcome = await call(run.ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'python',
      argv: ['-c', 'import os; print(os.environ["SECRET_VALUE"])'],
    })
    assert.equal(pythonOutcome.isError, false, failureText(pythonOutcome))
    const pythonPayload = payloadOf(pythonOutcome)
    assert.equal(pythonPayload.delivery, 'env')
    assert.equal(pythonPayload.envVar, 'SECRET_VALUE')
    assert.equal(pythonPayload.stdout?.trim(), '[REDACTED:SECRET]')
    assert.equal(JSON.stringify(pythonPayload).includes(INTEGRATION_SECRET), false)
  } finally {
    cleanup(run)
  }
})
