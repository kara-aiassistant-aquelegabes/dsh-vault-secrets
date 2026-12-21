# test

<!-- agents-index:begin -->
## Index

### `allowlist.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `refusalOf` | 83-87 | `path: string` | Inspect one path and return its refusal reason, failing when it was accepted. |

### `bridge-batch.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `registry` | 27-44 | `answer: (call: ToolCallBlock) => ToolExecutionResult` | Build a registry that records the request and answers it from `answer`. |
| `success` | 47-53 | `_call?: ToolCallBlock` | A successful reveal outcome carrying the vault's JSON payload. |
| `next` | 207-210 | `...args: unknown[]` | Record the arguments a passed-through listener received. |

### `classify.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `verdict` | 13-15 | `program: unknown, argv: unknown` | Classify one command line through the shipped entry point. |
| `table` | 18-28 | `program: string, rows: readonly (readonly [readonly string[], boolean])[]` | Check a table of argv shapes against the expected read/write verdicts. |

### `config-loader.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `rawConfig` | 12-14 | none | The checked-in config.json decoded fresh so a test can mutate its own copy. |
| `section` | 17-21 | `raw: Record<string, unknown>, key: string` | Read one nested object section from a decoded config copy. |
| `programAt` | 24-30 | `raw: Record<string, unknown>, index: number` | Read one program entry from a decoded config copy. |

### `config.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `validate` | 18-22 | `raw: unknown` | Validate one raw settings object against the exported `Config` schema. |

### `errors.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `ctxThatThrows` | 14-25 | `thrown: unknown` | A context whose reveal throws, the way the registry fails a nested batch. |

### `exec.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `catalogNode` | 19-23 | none | The catalog's node entry; the tests fail clearly when it is missing. |
| `codeOf` | 28-30 | `error: unknown` | Read the short code a thrown refusal carries, or `undefined`. |
| `messageOf` | 33-40 | `error: unknown` | Read the readable message of a thrown value. |
| `runNode` | 43-52 | `script: string, secret: string, extra: Partial<RunWithSecretOptions> = {}` | Run node with an inline script, the way the tool runs a program. |

### `files.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `expectOk` | 32-35 | `result: T` | Narrow a result union to its success branch, failing the test on a refusal. |
| `expectRefusal` | 43-46 | `result: T` | Narrow a result union to its refusal branch and return its reason. |
| `entryOf` | 49-53 | `map: ReadonlyMap<K, V>, key: K` | Read one map entry in a test, failing clearly when it is absent. |
| `root` | 56-58 | none | One temp root per test, removed afterwards. |
| `file` | 61-65 | `dir: string, name: string, content: string \| Buffer` | A file with the given content under `dir`. |

### `gate.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `reveal` | 15-17 | `overrides: Record<string, unknown> = {}` | Build an execution object shaped like the registry's pre-execute payload. |
| `next` | 66-69 | none | Record whether the gate advanced to the next listener. |
| `next` | 82-82 | none | Observe that the gate advanced past a non-denied execution. |
| `next` | 92-92 | none | Observe that the gate advanced past a non-denied execution. |

### `harness.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `createPluginContext` | 39-82 | `options: ContextHarnessOptions = {}` | Build a recording PluginContext double for host-entry tests. |
| `createToolRegistry` | 104-143 | `options: ToolRegistryHarnessOptions = {}` | Build a tool-registry double with an optional canned reveal answer. |
| `revealSuccess` | 146-155 | `value: string, entry: { readonly name?: string; readonly id?: string } = {}` | Build a successful reveal result carrying the JSON the bridge parses. |
| `revealFailure` | 158-164 | `message: string` | Build a failed reveal result carrying one vault error message. |
| `createNativeRoot` | 172-201 | none | Minimal native tool registry root for tests that mount the bare registry service. |

### `mode-gate.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `build` | 31-42 | `options: ModeGateOptions = {}` | Build a tool whose sandbox policy reports `mode` and whose vault is unreachable. |

### `programs-fixtures.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `catalogEntry` | 16-35 | `name: string, path: string, overrides: Partial<ProgramEntry> = {}` | Build a complete frozen catalog entry with the given values. |
| `tempHome` | 38-40 | `prefix = 'vault-allowlist-'` | Create one temporary `$DSH_HOME` directory for a test and return its path. |
| `removeHome` | 43-45 | `home: string` | Remove a temporary directory tree created by {@link tempHome}. |
| `overlayFileOf` | 48-50 | `home: string` | The default overlay path under one `$DSH_HOME`. |
| `writeOverlay` | 53-58 | `home: string, value: unknown` | Write an overlay under `$DSH_HOME`; a string is written verbatim, anything else as JSON. |
| `closedConfig` | 61-63 | `allowlist: readonly RawAllowlistEntry[], overrides: Partial<AllowlistConfig> = {}` | Closed-mode settings: only the explicit profile allowlist applies. |
| `openConfig` | 66-68 | `overrides: Partial<AllowlistConfig> = {}` | Open-mode settings: catalog, overlay and profile allowlist apply in that order. |
| `optionsFor` | 71-73 | `home: string, overrides: Partial<BuildAllowlistOptions> = {}` | Build options bound to one temporary `$DSH_HOME`, with optional catalog override. |
| `writeExecutable` | 76-83 | `directory: string, name: string` | Write a tiny real executable in a temporary directory and return its real path. |

### `programs.test.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `profileProblem` | 25-33 | `raw: Record<string, unknown>` | Build a closed-mode allowlist with a good entry plus one bad profile entry and return its problem. |
| `standardCatalog` | 36-42 | none | Catalog with node (real path), python3 (disabled, alias python) and git. |

### `secret-exec-composition.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `catalogNode` | 26-30 | none | The catalog's node entry; the tests fail clearly when it is missing. |
| `fieldOf` | 110-112 | `value: unknown, key: string` | Read a property off an unknown value, or `undefined` when it is not an object. |
| `registryOf` | 115-119 | `ctx: BootContext` | Read the narrow tools service off the boot context. |
| `fakeVaultPlugin` | 122-160 | `options: CompositionOptions, seen: { readonly reveals: RevealedCall[] }` | The fake vault plugin: registers the stand-in `bitwarden_reveal` tool. |
| `composition` | 171-210 | `options: CompositionOptions = {}` | Boot: prompt, registry, the fake vault, then the bundle as it ships. |
| `call` | 213-228 | `ctx: BootContext, name: string, args: Record<string, unknown>` | Call a tool through the registry, as the model would. |
| `payloadOf` | 231-236 | `outcome: Outcome` | Parse the JSON payload a successful secret_exec outcome carries. |
| `textOf` | 239-241 | `outcome: Outcome` | The model-facing text of one tool outcome. |
| `failureText` | 244-246 | `outcome: Outcome` | The error text of a failed tool outcome. |
| `cleanup` | 249-251 | `compositionResult: Composition` | Remove a composition's temporary config directory after a test. |

### `secret-exec-harness.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `buildEntry` | 61-75 | `spec: EntrySpec` | Fill the required ProgramEntry fields around one test entry override. |
| `refusalCode` | 78-84 | `error: unknown` | Read the short code a thrown refusal carries, or `'none'`. |
| `refusalMessage` | 87-94 | `error: unknown` | Read the readable message of an unknown thrown value. |
| `buildTool` | 105-146 | `options: StubToolOptions = {}` | Build the tool bound to a stub sandbox policy and a stub vault registry. |
| `refusal` | 149-156 | `tool: SecretExecTool, args: SecretExecArgs` | Run a tool call and return its structured refusal instead of throwing. |
| `parsePayload` | 167-169 | `value: string` | Parse the tool's JSON answer into the payload contract. |
| `runTool` | 172-175 | `tool: SecretExecTool, args: SecretExecArgs` | Run the tool with the default item and program and return its parsed payload. |
<!-- agents-index:end -->
