/**
 * Minimal Cordis context and host-service protocols.
 *
 * The plugin models only the fields the entry reads instead of importing the
 * full Cordis `Context`. `readService` is the single boundary where an
 * `unknown` lookup becomes a structural service interface, and every service
 * interface keeps its methods optional so a partial host or a test double takes
 * the same fallback path as an absent service.
 *
 * @module @kara/dsh-vault-secrets/host
 */
/**
 * Read one optional host service from the narrow plugin context.
 *
 * This is the one boundary where an `unknown` lookup becomes a structural
 * service type; call sites still guard the method they call.
 *
 * @param ctx - narrow plugin context passed to `apply`
 * @param name - context service key, for example `tools` or `sandboxPolicy`
 * @returns the service, or `undefined` when it is not mounted
 */
export function readService(ctx, name) {
    if (typeof ctx.get !== 'function')
        return undefined;
    const value = ctx.get(name);
    return value === null || value === undefined ? undefined : value;
}
