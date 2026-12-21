/**
 * `@kara/dsh-vault-secrets`: vault injection for the agent loop.
 *
 * Three pieces, one purpose, no secret in the conversation:
 *  - `secret_exec`, the only tool that reads a vault value, and it never
 *    returns one;
 *  - the `vault-secrets` skill, which teaches that contract;
 *  - the reveal gate, which refuses a model-called `bitwarden_reveal`.
 *
 * The shape is a class, not a function: cordis reads `inject` from the class,
 * and a service property accessed without declaring it is an error, not a
 * silent `undefined`. A function export with `inject` next to it never gets
 * `ctx.tools` at all.
 *
 * @module @kara/dsh-vault-secrets
 */
import type { PluginContext } from './host.js';
import type { Allowlist, NormalizedConfig } from './types.js';
export default class VaultSecrets {
    /** The registry is required; `skills` and `sandboxPolicy` are read through `get`. */
    static inject: string[];
    /** The settings form schema. */
    static Config: import("@deepseek-ai/schemastery").default<Schemastery.ObjectS<NoInfer<{
        accessMode: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        sandboxMode: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        allowReads: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        maxOutputBytes: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        maxFileBytes: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        catalog: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        allowlistOverlay: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        allowlistFile: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        allowlist: import("@deepseek-ai/schemastery").default<import("@deepseek-ai/cosmokit").Dict<string | boolean | string[], string>[], import("@deepseek-ai/cosmokit").Dict<string | boolean | string[], string>[], "defined">;
        revealGate: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        revealAction: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        rotation: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        rotationMaxAgeDays: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        rotationAgeField: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        rotationDueField: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        skill: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
    }>>, Schemastery.ObjectT<NoInfer<{
        accessMode: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        sandboxMode: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        allowReads: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        maxOutputBytes: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        maxFileBytes: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        catalog: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        allowlistOverlay: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        allowlistFile: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        allowlist: import("@deepseek-ai/schemastery").default<import("@deepseek-ai/cosmokit").Dict<string | boolean | string[], string>[], import("@deepseek-ai/cosmokit").Dict<string | boolean | string[], string>[], "defined">;
        revealGate: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        revealAction: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        rotation: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        rotationMaxAgeDays: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        rotationAgeField: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        rotationDueField: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        skill: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
    }>>, "plain">;
    /** The latest settings object; a `settings/changed` event replaces it. */
    private current;
    /**
     * Wire the reveal bridge, the gate, the tool and the skill.
     *
     * @param ctx - narrow plugin context handed over by cordis
     * @param config - settings the loader already resolved against `Config`
     */
    constructor(ctx: PluginContext, config?: unknown);
    /**
     * Register the tool, and the skill when the composition has a skill registry.
     *
     * Every context read happens here, inside an effect: cordis prepares the
     * plugin before applying its config, so a property read straight from the
     * constructor meets a proxy that guards undeclared names. By the time an
     * effect runs, `ctx.tools` is the registry and `ctx.get('skills')` answers.
     *
     * @param ctx - narrow plugin context
     * @param configOf - current normalized settings
     * @param allowlistOf - current merged allowlist
     */
    register(ctx: PluginContext, configOf: () => NormalizedConfig, allowlistOf: () => Allowlist): void;
}
