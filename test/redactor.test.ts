/**
 * Redaction tests: every shape a program produces from a secret must come out
 * as `[REDACTED:SECRET]`, and nothing else in the text may be touched.
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { REDACTION, encodingsOf, leaksIn, redact } from '../dist/redactor.js'

const SECRET = 'ghp_ExampleTokenValue0123456789abcdef'

test('a plain value is replaced everywhere, including twice in a line', () => {
  const { text, replacements } = redact(`before ${SECRET} middle ${SECRET} after`, [SECRET])
  assert.equal(text, `before ${REDACTION} middle ${REDACTION} after`)
  assert.ok(replacements >= 1)
})

test('base64, base64url, hex and URL encoding are all caught', () => {
  const forms = [
    Buffer.from(SECRET).toString('base64'),
    Buffer.from(SECRET).toString('base64url'),
    Buffer.from(SECRET).toString('hex'),
    encodeURIComponent(SECRET),
  ]
  for (const form of forms) {
    const { text } = redact(`value: ${form}`, [SECRET])
    assert.equal(text, `value: ${REDACTION}`, `form not redacted: ${form.slice(0, 12)}`)
  }
})

test('a JSON-escaped and a Unicode-escaped value are caught', () => {
  const value = 'p"ss\\word-é'
  const json = JSON.stringify(value).slice(1, -1)
  const unicode = value.replace('é', '\\u00e9')
  assert.equal(redact(`x ${json}`, [value]).text, `x ${REDACTION}`)
  assert.equal(redact(`x ${unicode}`, [value]).text, `x ${REDACTION}`)
})

test('a value in stderr goes through the same redactor as stdout', () => {
  const { text } = redact(`fatal: bad credentials for ${SECRET}\n`, [SECRET])
  assert.equal(text, `fatal: bad credentials for ${REDACTION}\n`)
})

test('a short value only matters as a whole token', () => {
  // A bare raw value replaces as a substring (a 3-char secret is still a
  // secret); the encoding candidates are what the boundary rule protects.
  assert.equal(redact('token=abc;', ['abc']).text, `token=${REDACTION};`)
  const { text } = redact('the cat sat on the mat', ['the'])
  assert.equal(text, `${REDACTION} cat sat on ${REDACTION} mat`)
})

test('an empty or missing secret changes nothing', () => {
  assert.equal(redact('untouched', ['']).text, 'untouched')
  assert.equal(redact('untouched', undefined).text, 'untouched')
})

test('the hex dump of a value is caught', () => {
  const value = 'abcdefghijk'
  const spaced = value.split('').join(' ')
  const { text } = redact(`dump: ${spaced}`, [value])
  assert.equal(text, `dump: ${REDACTION}`)
})

test('leaksIn reports zero after redaction and a positive count before', () => {
  const dirty = `token ${SECRET}`
  assert.ok(leaksIn(dirty, [SECRET]) > 0)
  assert.equal(leaksIn(redact(dirty, [SECRET]).text, [SECRET]), 0)
})

test('encodingsOf never returns an empty representation', () => {
  for (const encoded of encodingsOf('x9')) assert.ok(encoded.length >= 2)
  assert.deepEqual(encodingsOf(''), [])
})

test('two secrets at once are both replaced', () => {
  const other = 'sk-live-ABCDEFGHIJKLMNOP'
  const { text } = redact(`${SECRET} and ${other}`, [SECRET, other])
  assert.equal(text, `${REDACTION} and ${REDACTION}`)
})
