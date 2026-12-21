# classify

<!-- agents-index:begin -->
## Index

### `gh.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `classifyGh` | 83-117 | `tokens: readonly string[]` | Classify a `gh` command line. |

### `git.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `classifyGit` | 76-140 | `tokens: readonly string[]` | Classify a `git` command line. |

### `psql.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `classifyPsql` | 26-45 | `tokens: readonly string[]` | Classify a `psql` command line. |

### `shared.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `isFlag` | 30-39 | `token: string, name: string` | Whether one token carries `name` as a flag. |
| `flagValue` | 48-61 | `tokens: readonly string[], names: readonly string[]` | The value of the first matching flag, whichever spelling it used. |
| `hasFlag` | 70-72 | `tokens: readonly string[], names: readonly string[]` | Whether any token carries one of the named flags. |
<!-- agents-index:end -->
