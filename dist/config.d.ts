/**
 * Settings schema and normalization.
 *
 * Cordis validates the plugin config against the `Config` schema and passes the
 * resolved value to the constructor, so the schema declares the settings and
 * their defaults. `normalizeConfig` is still the authority on the runtime
 * values: a missing key takes its default, every closed set is validated name
 * by name, and every property is read through `Reflect.get` so a value the
 * loader hands over as a guarded environment object answers like a plain one.
 *
 * The `allowlist` entries use a dictionary-union entry schema on purpose: a
 * `z.object` entry would make Schemastery fill absent array fields with `[]`,
 * and an overlay-only change such as `{ name: "ssh", enabled: false }` would
 * then erase the inherited `args` and `fallbacks` before the layer merge runs.
 * The entry rules (merge, new-entry requirements, placeholders) live in
 * `programs/build.ts`; this schema only keeps the entry shape as written.
 *
 * @module @kara/dsh-vault-secrets/config
 */
import z from '@deepseek-ai/schemastery';
import type { NormalizedConfig } from './types.js';
/** User-managed plugin settings; every default is declared here. */
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    accessMode: z<string, string, "defined">;
    sandboxMode: z<string, string, "defined">;
    allowReads: z<boolean, boolean, "defined">;
    maxOutputBytes: z<number, number, "defined">;
    maxFileBytes: z<number, number, "defined">;
    catalog: z<boolean, boolean, "defined">;
    allowlistOverlay: z<boolean, boolean, "defined">;
    allowlistFile: z<string, string, "defined">;
    allowlist: z<import("@deepseek-ai/cosmokit").Dict<string | boolean | string[], string>[], import("@deepseek-ai/cosmokit").Dict<string | boolean | string[], string>[], "defined">;
    revealGate: z<boolean, boolean, "defined">;
    revealAction: z<string, string, "defined">;
    rotation: z<boolean, boolean, "defined">;
    rotationMaxAgeDays: z<number, number, "defined">;
    rotationAgeField: z<string, string, "defined">;
    rotationDueField: z<string, string, "defined">;
    skill: z<boolean, boolean, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    accessMode: z<string, string, "defined">;
    sandboxMode: z<string, string, "defined">;
    allowReads: z<boolean, boolean, "defined">;
    maxOutputBytes: z<number, number, "defined">;
    maxFileBytes: z<number, number, "defined">;
    catalog: z<boolean, boolean, "defined">;
    allowlistOverlay: z<boolean, boolean, "defined">;
    allowlistFile: z<string, string, "defined">;
    allowlist: z<import("@deepseek-ai/cosmokit").Dict<string | boolean | string[], string>[], import("@deepseek-ai/cosmokit").Dict<string | boolean | string[], string>[], "defined">;
    revealGate: z<boolean, boolean, "defined">;
    revealAction: z<string, string, "defined">;
    rotation: z<boolean, boolean, "defined">;
    rotationMaxAgeDays: z<number, number, "defined">;
    rotationAgeField: z<string, string, "defined">;
    rotationDueField: z<string, string, "defined">;
    skill: z<boolean, boolean, "defined">;
}>>, "plain">;
/**
 * Read the settings with every default applied and every closed set enforced.
 *
 * @param raw - whatever the host handed over as plugin config, possibly partial
 * @returns normalized settings with the raw `allowlist` entries merged later
 */
export declare function normalizeConfig(raw: unknown): NormalizedConfig;
