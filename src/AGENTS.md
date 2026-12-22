# src

<!-- agents-index:begin -->
## Index

### `classify.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `classifyCommand` | 53-62 | `program: unknown, argv: unknown` | Decide whether one command line only reads. |

### `config-loader.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `fail` | 81-83 | `path: string, expectation: string` | Fail with the full config path so a bad edit names the offending key. |
| `rejectUnknownKeys` | 86-92 | `record: UnknownRecord, path: string, allowed: readonly string[]` | Reject any key outside the accepted set so a typo cannot pass silently. |
| `objectAt` | 95-98 | `value: unknown, path: string` | Read one value that must be a plain object. |
| `arrayAt` | 101-104 | `value: unknown, path: string` | Read one value that must be a list. |
| `positiveInteger` | 107-111 | `record: UnknownRecord, path: string, key: string` | Read one value that must be a positive integer. |
| `stringField` | 114-119 | `record: UnknownRecord, path: string, key: string, fallback: string` | Read one value that must be a string, defaulting when it is absent. |
| `plainName` | 122-127 | `value: unknown, path: string` | Read one value that must be a plain program name. |
| `absolutePath` | 130-137 | `value: unknown, path: string` | Read one value that must be an absolute path without NUL bytes. |
| `envName` | 140-143 | `value: unknown, path: string` | Read one environment variable name. |
| `stringList` | 146-152 | `value: unknown, path: string` | Read one optional list of strings. |
| `binaryPath` | 155-160 | `value: unknown, path: string, forbidden: ReadonlySet<string>` | Validate one catalog or fallback path and refuse a forbidden basename. |
| `parseLimits` | 163-176 | `value: unknown` | Validate the limits section and freeze every value. |
| `parseTimeouts` | 179-189 | `value: unknown` | Validate the timeouts section, including the ordering of its bounds. |
| `parseBaseEnvKeys` | 192-198 | `value: unknown` | Validate baseEnvKeys as a non-empty list of unique variable names. |
| `parseForbiddenBasenames` | 201-212 | `value: unknown` | Validate forbiddenBasenames as a non-empty list of unique plain basenames. |
| `parseProgram` | 215-260 | `value: unknown, index: number, forbidden: ReadonlySet<string>` | Validate one program entry and normalize its defaults. |
| `parsePrograms` | 263-279 | `value: unknown, forbidden: readonly string[]` | Validate the built-in catalog and refuse ambiguous names or aliases. |
| `parseTunables` | 282-291 | `raw: unknown` | Validate a decoded config.json value and return the typed, frozen tunables. |
| `loadTunables` | 294-304 | none | Read and validate config.json once at import time. |

### `config.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `pick` | 89-92 | `value: unknown, legal: readonly T[], fallback: T` | The closest legal choice; an unknown value falls back instead of failing the plugin. |
| `readField` | 95-101 | `source: Readonly<Record<string, unknown>>, key: string` | Read one setting through `Reflect.get`, tolerating a guarded host proxy. |
| `positive` | 104-107 | `value: unknown, fallback: number` | A positive finite number, or the fallback when the value is absent or unusable. |
| `textSetting` | 110-114 | `value: unknown, fallback: string` | A string setting, keeping the fallback when the value is absent. |
| `normalizeConfig` | 122-152 | `raw: unknown` | Read the settings with every default applied and every closed set enforced. |

### `errors.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `messageOf` | 17-26 | `value: unknown` | Read the readable message of one link in an error chain, or an empty string. |
| `causeOf` | 29-32 | `value: unknown` | Read the `cause` of one link in an error chain, when it carries one. |
| `describeError` | 43-53 | `error: unknown` | Flatten an error and its causes into one readable string. |

### `exec.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `cwdFailure` | 86-88 | `code: string, message: string` | Build the error shape the tool turns into a `cwd` refusal. |
| `errorMessageOf` | 96-102 | `error: unknown` | Read a readable message from an unknown thrown value. |
| `errorCodeOf` | 110-114 | `error: unknown` | Read the machine error code of an unknown thrown value, when it carries one. |
| `ensureCwd` | 132-151 | `cwd: string \| undefined \| null, options: { readonly create?: boolean } = {}` | Check a working directory, and create it when the caller asked for that. |
| `assertCwd` | 158-160 | `cwd: string \| undefined` | Refuse a working directory that is not there before spawning. |
| `runWithSecret` | 168-216 | `options: RunWithSecretOptions` | Run one command. |
| `decodeCaptured` | 233-247 | `buffer: Buffer` | Decode captured bytes without inventing a replacement character. |
| `spawnOnce` | 255-363 | `request: SpawnRequest` | Spawn one process, cap its two output streams in bytes and settle on close. |
| `spawnOnce.finish` | 289-311 | `exitCode: number \| null, signal: NodeJS.Signals \| null` | Settle the promise once, decoding both captures and clearing the timer. |
| `spawnOnce.take` | 314-330 | `chunk: Buffer, target: 'out' \| 'err'` | Append one chunk to a stream up to the byte ceiling. |
| `spawnOnce.onAbort` | 338-341 | none | Kill the child when the caller aborts the run. |

### `gate.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `execField` | 39-42 | `exec: unknown, key: string` | Read one property of an execution object without trusting its shape. |
| `callNext` | 45-49 | `next: unknown` | Call the pipeline's `next` when it is callable. |
| `isInternalReveal` | 57-62 | `exec: unknown` | Whether a reveal execution is one the bundle dispatched. |
| `installGate` | 71-86 | `ctx: PluginContext, options: GateOptions` | Register the pre-execute gate on a context. |

### `host.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `readService` | 92-96 | `ctx: PluginContext, name: string` | Read one optional host service from the narrow plugin context. |

### `index.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `runEffect` | 32-38 | `ctx: PluginContext, install: () => (() => void) \| void` | Run an install callback inside a cordis effect, or immediately on a bare context. |
| `settingsValue` | 41-48 | `event: unknown` | Read the new settings object out of a `settings/changed` event, when it is ours. |
| `VaultSecrets.constructor` | 66-97 | `ctx: PluginContext, config: unknown = {}` | Wire the reveal bridge, the gate, the tool and the skill. |
| `VaultSecrets.constructor.configOf` | 70-70 | none | Read the current settings with every default and closed set applied. |
| `VaultSecrets.constructor.allowlistOf` | 73-73 | none | The overlay is read on every call, so this closure is the whole refresh. |
| `VaultSecrets.register` | 111-127 | `ctx: PluginContext, configOf: () => NormalizedConfig, allowlistOf: () => Allowlist` | Register the tool, and the skill when the composition has a skill registry. |

### `internal-calls.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `mintCallId` | 33-40 | `turn?: unknown, step?: unknown` | Mint the id for one reveal and remember it until it settles. |
| `isMintedCallId` | 48-50 | `callId: unknown` | Whether this id belongs to a reveal the bundle is running right now. |
| `consumeCallId` | 58-60 | `callId: unknown` | Forget an id once its call has settled. |
| `pendingCount` | 67-69 | none | How many ids are open, for the tests. |

### `provider.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `parseFrontmatter` | 49-66 | `raw: unknown` | Parse the small frontmatter subset skill files use. |
| `readSkillFile` | 75-92 | `file: string` | Read and validate a skill file. |
| `fsFileURLToPath` | 100-102 | `file: URL` | Convert a `file:` URL to a path without importing url again in every caller. |
| `pathOf` | 113-117 | `file: string \| URL` | The `path` a skill entry carries, always a plain string. |
| `skillEntry` | 120-132 | `skill: SkillFile, path: string, includeContent: boolean` | Build the catalog entry of one loaded skill, with or without its content. |
| `createSkillProvider` | 140-173 | `options: CreateSkillProviderOptions` | Build the provider object `ctx.skills.registerProvider` expects. |
| `createSkillProvider.load` | 146-158 | none | Load the skill file when its mtime changed, caching the parsed result. |
| `createSkillProvider.listSkills` | 161-164 | none | List the bundled skill without its body, or nothing when the file is invalid. |
| `createSkillProvider.getSkill` | 167-170 | none | Return the bundled skill with its body for a direct skill read. |

### `redactor.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `encodingsOf` | 35-55 | `value: string` | A value encoded in one of the shapes a program produces from it. |
| `encodingsOf.add` | 40-42 | `candidate: string` | Add one encoded candidate when it is long enough not to match ordinary text. |
| `hexDumpOf` | 64-68 | `value: string` | A hex dump of an ASCII value: the bytes separated by spaces. |
| `escapeUnicode` | 77-85 | `text: string` | Escape every non-ASCII character the way a JSON serializer with `ensure_ascii` does, and every quote the way JSON does. |
| `redact` | 97-120 | `text: string, secrets: readonly string[] \| undefined` | Replace every occurrence of every given secret with {@link REDACTION}. |
| `leaksIn` | 130-139 | `text: string, secrets: readonly string[] \| undefined` | Count how many representations of a secret still appear in a text. |
| `escapeRegExp` | 147-149 | `text: string` | Escape a literal for use inside a regular expression. |

### `typert-envelope.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `unwrap` | 26-39 | `value: unknown, depth = 0` | Unwrap one value read from the context. |
| `readProperty` | 48-57 | `service: unknown, key: string` | Read a property off a service through the context, and unroll its envelope. |

### `vault-bridge.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `isRecord` | 44-46 | `value: unknown` | Whether a value is a non-null, non-array object. |
| `execField` | 49-52 | `exec: unknown, key: string` | Read one property of an execution object without trusting its shape. |
| `callNext` | 55-58 | `next: unknown` | Call the pipeline's `next` when it is callable. |
| `vaultRefusal` | 74-78 | `detail: unknown, fallback: string` | One English sentence for every refusal the vault sends back. |
| `execSignal` | 81-84 | `exec: unknown` | Read the signal of the caller execution, or a fresh un-aborted signal. |
| `toRevealEntry` | 87-93 | `value: unknown` | Keep the item identity fields the vault returned, dropping anything else. |
| `installRevealWithholding` | 102-116 | `ctx: PluginContext` | Register the post-execute listener. |
| `revealOnce` | 131-224 | `options: RevealOnceOptions` | Read one field through `bitwarden_reveal` and return the value to the caller. |
<!-- agents-index:end -->

<!-- folder-indexes:begin -->
## Folder indexes

- [src/classify/AGENTS.md](classify/AGENTS.md)
- [src/files/AGENTS.md](files/AGENTS.md)
- [src/programs/AGENTS.md](programs/AGENTS.md)
- [src/tools/AGENTS.md](tools/AGENTS.md)
<!-- folder-indexes:end -->
