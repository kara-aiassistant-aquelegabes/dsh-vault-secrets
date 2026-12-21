# programs

<!-- agents-index:begin -->
## Index

### `build.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `countPlaceholders` | 62-64 | `args: readonly string[]` | Count `{{secret}}` occurrences across an argv template. |
| `applyContribution` | 67-105 | `drafts: Map<string, Draft>, contribution: Contribution, order: number` | Fold one parsed contribution into the drafts, applying the field merge rules. |
| `freezeEntry` | 108-120 | `draft: Draft, path: string, delivery: Delivery, aliases: readonly string[]` | Build the frozen normalized entry of a validated draft. |
| `validateDraft` | 123-144 | `draft: Draft` | Validate a merged draft and return its normalized entry or its problem. |
| `reportOf` | 147-158 | `entry: ProgramEntry, forbidden: readonly string[]` | Build a report row with the verdict on the entry's current binary candidates. |
| `collectLayers` | 161-194 | `config: AllowlistConfig, options: BuildAllowlistOptions, catalogEnabled: boolean, overlayEnabled: boolean, overlayPath: string, forbidden: ReadonlySet<string>, problems: AllowlistProblem[], pendingInvalid: PendingInvalid[]` | Fold the three layers into drafts, collecting problems in layer order. |
| `acceptCandidates` | 197-256 | `candidates: readonly Candidate[], pendingInvalid: readonly PendingInvalid[], problems: AllowlistProblem[], invalidEntries: InvalidEntry[], disabledSources: Map<string, AllowlistLayer>` | Accept entries in layer order, dropping colliding aliases and deciding which invalid names refuse. |
| `buildAllowlist` | 265-299 | `config: AllowlistConfig, options: BuildAllowlistOptions = {}` | Read the three layers, merge them and resolve every entry against the host. |

### `inspect.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `forbiddenSet` | 26-28 | `forbidden?: readonly string[]` | Build the forbidden basename set, defaulting to the immutable tunables. |
| `forbiddenRefusal` | 31-33 | `name: string` | One refusal sentence for a basename that stays forbidden whatever layer names it. |
| `isForbiddenName` | 36-40 | `name: string, forbidden: ReadonlySet<string>` | Whether a requested program name or path basename is on the forbidden list. |
| `inspectCandidate` | 43-77 | `candidate: string, forbidden: ReadonlySet<string>` | Inspect one candidate path and say why it cannot be used when it cannot. |
| `inspectBinary` | 86-88 | `path: unknown, forbidden?: readonly string[]` | Whether a configured path is a real, non-forbidden executable. |
| `resolveBinary` | 97-109 | `entry: ProgramEntry, forbidden?: readonly string[]` | Resolve an entry against its candidate list `[path, ...fallbacks]`. |

### `overlay.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `overlayProblem` | 28-30 | `message: string` | Build one overlay problem record. |
| `emptyOverlay` | 33-35 | `problem?: AllowlistProblem` | An empty overlay read, optionally carrying the one problem that stopped it. |
| `isMissingFile` | 38-41 | `error: unknown` | Whether a filesystem error means the overlay simply does not exist. |
| `resolveOverlayPath` | 56-66 | `allowlistFile: unknown, env: Readonly<Record<string, string \| undefined>> = process.env, homeDir?: string` | Resolve the active overlay path. |
| `parseOverlayShape` | 69-87 | `parsed: unknown, path: string` | Validate the decoded overlay root and return its program list. |
| `readOverlay` | 96-132 | `path: string, options: { readonly overlayBytes?: number } = {}` | Read the overlay file once, refusing every shape the builder cannot merge. |

### `parse.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `isRecord` | 78-80 | `value: unknown` | Whether a decoded value is a non-null, non-array object. |
| `fieldOf` | 83-85 | `record: Record<string, unknown>, key: string` | Read one property safely through any proxy the host hands over. |
| `problemOf` | 88-90 | `layer: AllowlistLayer, message: string` | Build a problem tagged with its layer. |
| `entryProblem` | 93-95 | `layer: AllowlistLayer, name: string, detail: string` | Entry-level problem sentence naming the layer and the entry. |
| `parsePaths` | 98-121 | `value: unknown, field: string, forbidden: ReadonlySet<string>, fail: (detail: string) => FailedParse` | Parse a string list of absolute paths, refusing a forbidden basename. |
| `parseEntry` | 124-241 | `raw: unknown, layer: AllowlistLayer, index: number, forbidden: ReadonlySet<string>` | Parse one raw entry of one layer into a partial definition. |
| `parseEntry.label` | 131-131 | `name: string` | Build the `layer[index] ("name")` label used in problem sentences. |
| `parseEntry.fail` | 150-154 | `detail: string` | Build one failure naming the entry label and the field detail. |

### `resolve.ts`

| Function | Lines | Parameters | Description |
| --- | --- | --- | --- |
| `sentence` | 34-37 | `text: string` | Make sure a refusal sentence ends with a period. |
| `overlayStateOf` | 40-47 | `list: AllowlistView` | Read the state of the overlay from a possibly hand-built allowlist view. |
| `appendProblems` | 50-56 | `reason: string, list: AllowlistView, excludeMessage?: string` | Append the problems collected while building the allowlist to a refusal. |
| `allowedNames` | 59-69 | `list: AllowlistView` | Names a caller may currently write, enabled entries and their aliases first. |
| `forbiddenRequestRefusal` | 72-75 | `requested: string, base: string` | One sentence for a requested binary that is on the hard forbidden list. |
| `unknownRefusal` | 78-94 | `requested: string, list: AllowlistView, state: OverlayState` | One sentence for an unknown program, naming the allowed set and the way in. |
| `disabledRefusal` | 97-112 | `entry: ProgramEntry, list: AllowlistView, state: OverlayState` | One sentence for a disabled entry, naming the layer that can turn it on. |
| `invalidRefusal` | 115-117 | `requested: string, invalid: InvalidEntry, list: AllowlistView` | One sentence for an entry the builder refused, carrying its own problem. |
| `findEntry` | 120-126 | `entries: readonly ProgramEntry[], requested: string, plain: string` | Find the entry a request names, by name, alias or basename of a path. |
| `resolveProgram` | 135-156 | `list: AllowlistView, program: unknown` | Resolve one program request to an enabled, installed entry. |
| `childEnv` | 171-196 | `entry: ProgramEntry, secret: string, requested?: Readonly<Record<string, string>> \| null, inherited?: Readonly<Record<string, string \| undefined>> \| null` | Build the closed environment a child process receives. |
<!-- agents-index:end -->
