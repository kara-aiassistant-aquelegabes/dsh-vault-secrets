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
const VALUE_KEYS = Object.freeze(['value', 'data', 'result']);
/**
 * Unwrap one value read from the context.
 *
 * @param value - whatever `ctx.get(...)` or a property access returned
 * @param depth - guard against a nested envelope
 * @returns the payload, or the value itself when it is not an envelope
 */
export function unwrap(value, depth = 0) {
    if (value === null || typeof value !== 'object' || depth > 4)
        return value;
    const record = value;
    const looksLikeEnvelope = record.protocol !== undefined &&
        (record.type === 'value' || record.type === 'function' || record.type === 'object');
    if (!looksLikeEnvelope)
        return value;
    if (record.type === 'function')
        return undefined;
    for (const key of VALUE_KEYS) {
        const candidate = record[key];
        if (candidate !== undefined)
            return unwrap(candidate, depth + 1);
    }
    return undefined;
}
/**
 * Read a property off a service through the context, and unroll its envelope.
 *
 * @param service - service object, possibly a typert proxy
 * @param key - property name to read
 * @returns the unwrapped property, or `undefined` when the read throws
 */
export function readProperty(service, key) {
    try {
        if (service === null || service === undefined)
            return undefined;
        if (typeof service !== 'object' && typeof service !== 'function')
            return undefined;
        const record = service;
        return unwrap(record[key]);
    }
    catch {
        return undefined;
    }
}
