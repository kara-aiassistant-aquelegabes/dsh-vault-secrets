# files

<!-- agents-index:begin -->
## Index

### `inspect.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `errorCodeOf` | 60-64 | `error: unknown` | Read the machine error code of an unknown thrown value, when it carries one. |
| `reasonOf` | 72-79 | `error: unknown` | One short reason from an error, keeping the system code the reader can act on. |
| `describeShape` | 87-91 | `value: unknown` | The shape of a value, for a refusal that says what arrived. |
| `decodeUtf8` | 102-107 | `buffer: Buffer` | Decode a file as UTF-8 text, refusing what cannot be an argument. |
| `coerceEntry` | 117-154 | `entry: unknown, name: string, what: string` | Normalize one entry of the map. |
| `coerceMap` | 163-182 | `value: unknown, what: string` | Normalize a map of name to file. |
| `coerceMapFile` | 190-226 | `path: string` | Read the map from a JSON file. |
| `coerceFiles` | 238-258 | `raw: unknown` | Normalize the `files` argument: a map, the same map serialized as JSON, or the absolute path of a JSON file that holds it. |
| `inspectFiles` | 266-310 | `entries: ReadonlyMap<string, CoercedFile>` | Check every declared file before the vault is read, and load what content mode needs. |

### `substitute.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `placeholdersIn` | 49-58 | `argv: readonly string[]` | Every `{{file:<name>}}` an argv references. |
| `validateFileUsage` | 67-76 | `argv: readonly string[], entries: ReadonlyMap<string, CoercedFile>` | Check that argv and the map agree with each other, before anything runs. |
| `substituteFiles` | 88-119 | `argv: readonly string[], files: ReadonlyMap<string, SubstituteFile>` | Replace every `{{file:<name>}}` in argv. |

### `write.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `assertOutFileTarget` | 37-63 | `value: unknown` | Refuse an `outFile` target that cannot receive the output safely. |
| `writeOutFile` | 76-97 | `path: string, text: string` | Write the redacted output to its destination. |
<!-- agents-index:end -->
