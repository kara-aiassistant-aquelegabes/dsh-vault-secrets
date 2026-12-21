/**
 * Parse one raw allowlist entry from any layer into a validated partial
 * definition.
 *
 * Parsing checks field shapes that do not depend on earlier layers: plain
 * names, absolute paths, forbidden basenames, delivery modes, envVar shape,
 * string args, boolean or `"true"` / `"false"` enabled, and unique aliases.
 * Requirements that depend on the merged entry (a new entry needs `path` and
 * `delivery`, `env` needs `envVar`, `{{secret}}` belongs to `file` only) are
 * checked by the merge in `build.ts` once every layer has been folded in.
 *
 * @module @kara/dsh-vault-secrets/programs/parse
 */
import { basename } from 'node:path';
import { forbiddenRefusal } from './inspect.js';
/** Closed set of delivery modes. */
export const DELIVERIES = ['env', 'file', 'stdin'];
/** Placeholder the `file` delivery replaces with the temp key path. */
export const SECRET_PLACEHOLDER = '{{secret}}';
/** Keys one allowlist entry may carry in any layer besides the catalog. */
const ENTRY_KEYS = [
    'name',
    'path',
    'fallbacks',
    'delivery',
    'envVar',
    'args',
    'docs',
    'enabled',
    'aliases',
];
/** Environment variable name shape of `envVar`. */
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;
/** Plain program name shape shared by names and aliases. */
const PROGRAM_NAME = /^[A-Za-z0-9._-]+$/;
/** Human prefix of each layer used in problem sentences. */
const LAYER_LABEL = {
    catalog: 'catalog programs',
    overlay: 'overlay programs',
    configuration: 'configuration allowlist',
};
/** Whether a decoded value is a non-null, non-array object. */
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
/** Read one property safely through any proxy the host hands over. */
function fieldOf(record, key) {
    return Reflect.get(record, key);
}
/** Build a problem tagged with its layer. */
export function problemOf(layer, message) {
    return { layer, message };
}
/** Entry-level problem sentence naming the layer and the entry. */
export function entryProblem(layer, name, detail) {
    return problemOf(layer, `${layer} entry "${name}": ${detail}`);
}
/** Parse a string list of absolute paths, refusing a forbidden basename. */
function parsePaths(value, field, forbidden, fail) {
    if (value === undefined)
        return { ok: true };
    if (!Array.isArray(value))
        return fail(`${field} must be a list of absolute paths`);
    const paths = [];
    for (let index = 0; index < value.length; index += 1) {
        const item = value[index];
        if (typeof item !== 'string')
            return fail(`${field}[${index}] must be an absolute path (got ${JSON.stringify(item)})`);
        const text = item.trim();
        if (!text.startsWith('/') || text.includes('\0')) {
            return fail(`${field}[${index}] must be an absolute path (got ${JSON.stringify(item)})`);
        }
        const base = basename(text);
        if (forbidden.has(base)) {
            return fail(`${field}[${index}] ${JSON.stringify(text)} resolves to a forbidden binary: ${forbiddenRefusal(base)}`);
        }
        paths.push(text);
    }
    return { ok: true, paths };
}
/** Parse one raw entry of one layer into a partial definition. */
export function parseEntry(raw, layer, index, forbidden) {
    /** Build the `layer[index] ("name")` label used in problem sentences. */
    const label = (name) => `${LAYER_LABEL[layer]}[${index}]${name.length > 0 ? ` ("${name}")` : ''}`;
    if (!isRecord(raw)) {
        return { ok: false, names: [], problem: problemOf(layer, `${label('')}: entry must be an object`) };
    }
    const rawName = fieldOf(raw, 'name');
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    const nameValid = PROGRAM_NAME.test(name);
    const rawAliases = fieldOf(raw, 'aliases');
    // Best-effort names let a broken entry refuse the names it tried to define.
    const names = [];
    if (nameValid)
        names.push(name);
    if (Array.isArray(rawAliases)) {
        for (const alias of rawAliases) {
            if (typeof alias !== 'string')
                continue;
            const text = alias.trim();
            if (PROGRAM_NAME.test(text) && !names.includes(text))
                names.push(text);
        }
    }
    /** Build one failure naming the entry label and the field detail. */
    const fail = (detail) => ({
        ok: false,
        names,
        problem: problemOf(layer, `${label(name)}: ${detail}`),
    });
    if (!nameValid)
        return fail('name is required and must be a plain program name');
    if (forbidden.has(name))
        return fail(forbiddenRefusal(name));
    for (const key of Object.keys(raw)) {
        if (!ENTRY_KEYS.includes(key)) {
            return fail(`unknown key ${JSON.stringify(key)}; accepted keys are ${ENTRY_KEYS.join(', ')}`);
        }
    }
    let aliases;
    if (rawAliases !== undefined) {
        if (!Array.isArray(rawAliases))
            return fail('aliases must be a list of plain program names');
        const list = [];
        for (let aliasIndex = 0; aliasIndex < rawAliases.length; aliasIndex += 1) {
            const item = rawAliases[aliasIndex];
            if (typeof item !== 'string' || !PROGRAM_NAME.test(item.trim())) {
                return fail(`aliases[${aliasIndex}] must be a plain program name (got ${JSON.stringify(item)})`);
            }
            const alias = item.trim();
            if (forbidden.has(alias))
                return fail(`alias ${forbiddenRefusal(alias)}`);
            if (alias === name)
                return fail(`alias "${alias}" repeats the entry name`);
            if (list.includes(alias))
                return fail(`aliases must be unique; "${alias}" is listed twice`);
            list.push(alias);
        }
        aliases = list;
    }
    let path;
    const rawPath = fieldOf(raw, 'path');
    if (rawPath !== undefined) {
        if (typeof rawPath !== 'string')
            return fail(`path must be an absolute path string (got ${JSON.stringify(rawPath)})`);
        const text = rawPath.trim();
        if (!text.startsWith('/') || text.includes('\0'))
            return fail(`path must be absolute (got ${JSON.stringify(rawPath)})`);
        const base = basename(text);
        if (forbidden.has(base)) {
            return fail(`path ${JSON.stringify(text)} resolves to a forbidden binary: ${forbiddenRefusal(base)}`);
        }
        path = text;
    }
    const parsedFallbacks = parsePaths(fieldOf(raw, 'fallbacks'), 'fallbacks', forbidden, fail);
    if (!parsedFallbacks.ok)
        return parsedFallbacks;
    const fallbacks = parsedFallbacks.paths;
    let delivery;
    const rawDelivery = fieldOf(raw, 'delivery');
    if (rawDelivery !== undefined) {
        const text = typeof rawDelivery === 'string' ? rawDelivery.trim() : '';
        if (!DELIVERIES.includes(text))
            return fail(`delivery must be one of ${DELIVERIES.join(', ')} (got ${JSON.stringify(rawDelivery)})`);
        delivery = text;
    }
    let envVar;
    const rawEnvVar = fieldOf(raw, 'envVar');
    if (rawEnvVar !== undefined) {
        if (typeof rawEnvVar !== 'string' || !ENV_NAME.test(rawEnvVar.trim())) {
            return fail(`envVar must be an environment variable name like GH_TOKEN (got ${JSON.stringify(rawEnvVar)})`);
        }
        envVar = rawEnvVar.trim();
    }
    let args;
    const rawArgs = fieldOf(raw, 'args');
    if (rawArgs !== undefined) {
        if (!Array.isArray(rawArgs))
            return fail('args must be a list of strings, never a command string');
        const list = [];
        for (const item of rawArgs) {
            if (typeof item !== 'string')
                return fail('args must be a list of strings, never a command string');
            list.push(item);
        }
        args = list;
    }
    let docs;
    const rawDocs = fieldOf(raw, 'docs');
    if (rawDocs !== undefined) {
        if (typeof rawDocs !== 'string')
            return fail(`docs must be a string (got ${JSON.stringify(rawDocs)})`);
        docs = rawDocs;
    }
    let enabled;
    const rawEnabled = fieldOf(raw, 'enabled');
    if (rawEnabled !== undefined) {
        if (typeof rawEnabled === 'boolean')
            enabled = rawEnabled;
        else if (typeof rawEnabled === 'string') {
            const text = rawEnabled.trim().toLowerCase();
            if (text === 'true')
                enabled = true;
            else if (text === 'false')
                enabled = false;
            else
                return fail(`enabled must be true or false (got ${JSON.stringify(rawEnabled)})`);
        }
        else
            return fail(`enabled must be true or false (got ${JSON.stringify(rawEnabled)})`);
    }
    return {
        ok: true,
        contribution: { layer, name, aliases, path, fallbacks, delivery, envVar, args, docs, enabled },
    };
}
