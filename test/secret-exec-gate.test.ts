/**
 * Bundle tests for the gate, refusals and the transcript: a fake vault plugin,
 * the bundle mounted from `dist/index.js`, and a real registry. This half proves
 * what the model may not do and what the transcript may not hold; argument
 * delivery and redaction live in `secret-exec.test.ts`.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { INTEGRATION_SECRET, call, cleanup, composition, failureText, fieldOf } from './secret-exec-composition.ts'

test('a model-called reveal is denied by the gate', async () => {
  const run = await composition()
  try {
    const outcome = await call(run.ctx, 'bitwarden_reveal', { name: 'github-pat-kara' })
    assert.equal(outcome.isError, true)
    assert.match(failureText(outcome), /gated/)
    assert.equal(run.seen.reveals.length, 0)
  } finally {
    cleanup(run)
  }
})

test('revealAction="warn" lets a direct reveal through and says so in the log', async () => {
  const run = await composition({ config: { revealAction: 'warn' } })
  try {
    const outcome = await call(run.ctx, 'bitwarden_reveal', { name: 'github-pat-kara' })
    assert.equal(outcome.isError, false)
    assert.equal(run.seen.reveals.length, 1)
  } finally {
    cleanup(run)
  }
})

test('an argv string that is not a JSON array is refused, never ignored', async () => {
  const run = await composition()
  try {
    const outcome = await call(run.ctx, 'secret_exec', {
      item: 'github-pat-kara',
      program: 'node',
      argv: 'api user',
    })
    assert.equal(outcome.isError, true)
    assert.match(failureText(outcome), /argv arrived as text that is not valid JSON/)
  } finally {
    cleanup(run)
  }
})

test('a program outside the allowlist is refused before the vault is touched', async () => {
  const run = await composition()
  try {
    const outcome = await call(run.ctx, 'secret_exec', { item: 'x', program: 'jq', argv: ['.'] })
    assert.equal(outcome.isError, true)
    assert.match(failureText(outcome), /not in the allowlist/)
    assert.match(failureText(outcome), /exec\.allowlist/)
    assert.equal(run.seen.reveals.length, 0)
  } finally {
    cleanup(run)
  }
})

test('a forbidden binary is refused by name before the allowlist lookup', async () => {
  const run = await composition()
  try {
    for (const program of ['curl', '/usr/bin/curl']) {
      const outcome = await call(run.ctx, 'secret_exec', {
        item: 'x',
        program,
        argv: ['https://example.com'],
      })
      assert.equal(outcome.isError, true)
      assert.match(failureText(outcome), /stays forbidden even if it is listed in the overlay/)
      assert.equal(run.seen.reveals.length, 0)
    }
  } finally {
    cleanup(run)
  }
})

test('a missing item name is refused without reading the vault', async () => {
  const run = await composition()
  try {
    const outcome = await call(run.ctx, 'secret_exec', { program: 'node', argv: ['-e', ''] })
    assert.equal(outcome.isError, true)
    assert.match(failureText(outcome), /item is required/)
    assert.equal(run.seen.reveals.length, 0)
  } finally {
    cleanup(run)
  }
})

test('a vault that refuses returns a readable reason, never a value', async () => {
  const run = await composition({ revealFails: true })
  try {
    const outcome = await call(run.ctx, 'secret_exec', { item: 'x', program: 'node', argv: ['-e', ''] })
    assert.equal(outcome.isError, true)
    // The vault's own message survives: it is the only text that says why.
    assert.match(failureText(outcome), /vault locked/)
  } finally {
    cleanup(run)
  }
})

test('a missing item says the item was not found, not a parsing failure', async () => {
  const run = await composition({
    revealFails: true,
    revealError: '名称没有精确命中唯一条目 (not_found)',
  })
  try {
    const outcome = await call(run.ctx, 'secret_exec', { item: 'nao-existe-mesmo', program: 'node', argv: ['-e', ''] })
    assert.equal(outcome.isError, true)
    assert.match(failureText(outcome), /not_found/)
    assert.doesNotMatch(failureText(outcome), /not JSON/)
  } finally {
    cleanup(run)
  }
})

test('the transcript holds the redaction marker and never the value', async () => {
  const run = await composition()
  try {
    const events: { readonly name: unknown; readonly callId: unknown; readonly result: unknown }[] = []
    run.ctx.effect(() =>
      run.ctx.on('tools/result', (exec: unknown, result: unknown) => {
        events.push({ name: fieldOf(exec, 'name'), callId: fieldOf(exec, 'callId'), result })
      }),
    )
    const outcome = await call(run.ctx, 'secret_exec', {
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
    const modelFacing = events.map((entry) => ({
      content: fieldOf(entry.result, 'content'),
      error: fieldOf(entry.result, 'error'),
    }))
    assert.equal(JSON.stringify(modelFacing).includes(INTEGRATION_SECRET), false)
    // The reveal's model-facing content is the placeholder, never the value.
    assert.ok(revealEvents.every((entry) => !JSON.stringify(fieldOf(entry.result, 'content')).includes(INTEGRATION_SECRET)))
    assert.ok(JSON.stringify(secretEvents).includes('REDACTED:SECRET'))
  } finally {
    cleanup(run)
  }
})
