# tools

<!-- agents-index:begin -->
## Index

### `sandbox-gate.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `sandboxGate` | 54-86 | `{ ctx, exec, config, programName, argv, writes = [], }: SandboxGateOptions` | Whether this session may run this command. |

### `secret-exec-args.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `coerceArgv` | 52-72 | `value: unknown` | Normalize the `argv` argument into a list of strings. |
| `coerceBoolean` | 85-94 | `value: unknown` | Normalize `createCwd` into a boolean, refusing a shape it cannot read. |
| `shapeOf` | 102-106 | `value: unknown` | The shape of a value, for a refusal that says what arrived. |
| `coerceEnv` | 117-136 | `value: unknown` | Normalize the extra `env` argument into a closed map of variable names. |
| `checkArgvLimits` | 144-157 | `argv: readonly string[]` | Refuse an argv element over the character or byte ceiling before the vault is read. |
| `countSecretPlaceholders` | 165-169 | `tokens: readonly string[]` | Count every `{{secret}}` occurrence in one list of argv elements. |
| `validateSecretPlaceholders` | 183-205 | `entry: ProgramEntry, callerArgv: readonly string[]` | Check `{{secret}}` placement across the entry args template and the caller argv. |
| `combinedArgs` | 217-219 | `entry: ProgramEntry, callerArgv: readonly string[]` | The argument list after the program name: the entry args template, then the caller's. |
| `buildArgv` | 229-231 | `entry: ProgramEntry, real: string, callerArgv: readonly string[]` | Assemble the full argv passed to `spawn`: real binary first, then template, then caller. |
| `clampTimeout` | 239-243 | `value: unknown` | Clamp the caller timeout into the configured range so a turn cannot hang. |

### `secret-exec-schema.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `renderSecretExecOutput` | 115-117 | `_args: unknown, value: unknown` | Render the tool's canonical string value as the one text block the model reads. |

### `secret-exec.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `positive` | 91-94 | `value: unknown, fallback: number` | A positive integer from configuration, with a fallback for a plain test object. |
| `failure` | 104-106 | `code: string, reason: string` | A structured refusal, as a thrown error the registry turns into a failed result, so the model reads the reason instead of a stack trace. |
| `defineSecretExec` | 114-340 | `{ ctx, configOf, allowlistOf, logger }: DefineSecretExecOptions` | Build the tool definition bound to one plugin instance. |
<!-- agents-index:end -->
