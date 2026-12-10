/**
 * Decode the typert envelope the context returns for a service that carries a
 * declared property table, without importing the typert package.
 *
 * A `tools` service read through `ctx.get` is wrapped: the proxy looks the
 * property up in `ctx.reflect.props` and calls its getter, which answers
 * `{ protocol, data }`. For methods that is `{ type: 'function', name, ref }`
 * and `ref` is the method's id, so a method is only callable through the
 * service's own runtime object, which a plugin reaches as `ctx.tools`. A plain
 * property like `callId` answers `{ type: 'value', value }`, which is the real
 * value a gate can read.
 *
 * @module @kara/dsh-vault-secrets/typert-envelope
 */

/** Keys a decoded envelope carries, in the order this module checks them. */
const VALUE_KEYS = Object.freeze(['value', 'data', 'result'])

/**
 * Unwrap one value read from the context.
 *
 * @param {unknown} value whatever `ctx.get(...)` or a property access returned
 * @param {number} [depth] guard against a nested envelope
 * @returns {unknown} the payload, or the value itself when it is not an envelope
 */
export function unwrap(value, depth = 0) {
  if (value === null || typeof value !== 'object' || depth > 4) return value
  const record = /** @type {Record<string, unknown>} */ (value)
  const looksLikeEnvelope =
    record.protocol !== undefined &&
    (record.type === 'value' || record.type === 'function' || record.type === 'object')
  if (!looksLikeEnvelope) return value
  if (record.type === 'function') return undefined
  for (const key of VALUE_KEYS) {
    if (record[key] !== undefined) return unwrap(record[key], depth + 1)
  }
  return undefined
}

/**
 * Read a property off a service through the context, and unroll its envelope.
 *
 * @param {any} service
 * @param {string} key
 * @returns {unknown}
 */
export function readProperty(service, key) {
  try {
    return unwrap(service?.[key])
  } catch {
    return undefined
  }
}
