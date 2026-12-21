/**
 * Shared contracts of the plugin host modules.
 *
 * Every module that crosses a boundary (allowlist layers, configuration,
 * execution, files, the reveal bridge and the registry batch) takes its shapes
 * from here so the modules cannot drift.
 *
 * @module @kara/dsh-vault-secrets/types
 */
/** How a program receives the injected secret. */
export type Delivery = 'env' | 'file' | 'stdin';
/** Vault write access mode the bridge enforces. */
export type AccessMode = 'readonly' | 'ask' | 'auto';
/** Session sandbox mode a command must match to run as a write. */
export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';
/** What a model-direct `bitwarden_reveal` gets. */
export type RevealAction = 'deny' | 'ask' | 'warn';
/** Layer an allowlist problem or entry came from. */
export type AllowlistLayer = 'catalog' | 'configuration' | 'overlay';
/** How one declared file reaches the program. */
export type FileMode = 'path' | 'content';
/** One program definition as the catalog, configuration or overlay layer writes it. */
export interface ProgramDefinition {
    readonly name: string;
    readonly path?: string;
    readonly fallbacks?: readonly string[];
    readonly delivery?: Delivery;
    readonly envVar?: string;
    readonly args?: readonly string[];
    readonly docs?: string;
    readonly enabled?: boolean;
    readonly aliases?: readonly string[];
}
/** One fully normalized allowlist entry after every layer has merged. */
export interface ProgramEntry {
    readonly name: string;
    readonly path: string;
    readonly fallbacks: readonly string[];
    readonly delivery: Delivery;
    readonly envVar?: string;
    readonly args: readonly string[];
    readonly docs: string;
    readonly enabled: boolean;
    readonly aliases: readonly string[];
}
/** One raw entry of the `allowlist` setting, before the allowlist builder validates it. */
export type RawAllowlistEntry = Readonly<Record<string, unknown>>;
/** Verdict on one allowlisted binary as it exists on disk right now. */
export interface AllowlistReportEntry {
    readonly name: string;
    readonly path: string;
    readonly delivery: Delivery;
    readonly envVar?: string;
    readonly enabled: boolean;
    readonly installed: boolean;
    readonly reason?: string;
}
/** One problem found while reading or merging an allowlist layer. */
export interface AllowlistProblem {
    readonly layer: AllowlistLayer;
    readonly message: string;
}
/** Merged allowlist: normalized entries, per-binary verdicts and layer problems. */
export interface Allowlist {
    readonly entries: readonly ProgramEntry[];
    readonly report: readonly AllowlistReportEntry[];
    readonly problems: readonly AllowlistProblem[];
    readonly overlayPath: string;
}
/** Rotation settings of the vault bridge. */
export interface RotationConfig {
    readonly enabled: boolean;
    readonly defaultMaxAgeDays: number;
    readonly maxAgeField: string;
    readonly dueField: string;
}
/** Runtime settings after defaults are applied and closed sets enforced. */
export interface NormalizedConfig {
    readonly accessMode: AccessMode;
    readonly sandboxMode: SandboxMode;
    readonly allowReads: boolean;
    readonly maxOutputBytes: number;
    readonly maxFileBytes: number;
    readonly allowlist: readonly RawAllowlistEntry[];
    readonly catalog: boolean;
    readonly allowlistOverlay: boolean;
    readonly allowlistFile: string;
    readonly revealGate: boolean;
    readonly revealAction: RevealAction;
    readonly rotation: RotationConfig;
    readonly skill: boolean;
}
/** One file declared by the caller before inspection. */
export interface FileEntry {
    readonly name: string;
    readonly path: string;
    readonly mode: FileMode;
}
/** One declared file after it was inspected on disk; content mode carries its text. */
export interface InspectedFile extends FileEntry {
    readonly bytes: number;
    readonly content?: string;
}
/** One entry of the `files` report returned by a run. */
export interface FilesReportEntry {
    readonly name: string;
    readonly mode: FileMode;
    readonly path: string;
    readonly bytes: number;
}
/** Metadata of an `outFile` that received the redacted stdout. */
export interface OutFileReport {
    readonly path: string;
    readonly bytes: number;
    readonly sha256: string;
}
/** JSON payload secret_exec returns to the model. */
export interface SecretExecPayload {
    readonly exitCode: number | null;
    readonly signal: string | null;
    readonly timedOut: boolean;
    readonly durationMs: number;
    readonly delivery: Delivery;
    readonly envVar: string | null;
    readonly readOnly: boolean;
    readonly truncated: boolean;
    readonly redactions: number;
    readonly stdout: string | null;
    readonly stderr: string;
    readonly stdoutHead?: string;
    readonly outFile?: OutFileReport;
    readonly cwdCreated?: boolean;
    readonly files?: readonly FilesReportEntry[];
    readonly filesSource?: string;
}
/** Where a reveal reads its value: an item name or id and one field. */
export interface RevealSource {
    readonly name?: string;
    readonly id?: string;
    readonly field?: string;
    readonly fieldName?: string;
    readonly subfield?: string;
}
/** Item identity the vault returns alongside a revealed value. */
export interface RevealEntry {
    readonly id?: string;
    readonly name?: string;
}
/** Outcome of one internal reveal: the value in memory, or a readable refusal. */
export type RevealResult = {
    readonly ok: true;
    readonly value: string;
    readonly entry: RevealEntry;
    readonly field: string;
} | {
    readonly ok: false;
    readonly reason: string;
};
/** One text content block a tool result carries to the model. */
export interface TextContentBlock {
    readonly type: 'text';
    readonly text: string;
}
/** One raw model tool call inside a registry batch. */
export interface ToolCallBlock {
    readonly type: 'tool-call';
    readonly id: string;
    readonly name: string;
    readonly arguments: string;
}
/** Input of one batch dispatch through the tool registry. */
export interface ToolBatchInput {
    readonly calls: readonly ToolCallBlock[];
    readonly signal?: AbortSignal;
    readonly agent?: unknown;
    readonly log?: {
        readonly turn: number;
        readonly step: number;
    };
}
/** Result of one tool execution, in the shape the bridge reads. */
export interface ToolExecutionResult {
    readonly isError?: boolean;
    readonly value?: unknown;
    readonly error?: {
        readonly message?: string;
    } | null;
    readonly content?: readonly TextContentBlock[];
}
/** One settled call of a batch, correlated with its original call id. */
export interface ToolCallResult {
    readonly callId?: string;
    readonly result?: ToolExecutionResult;
}
/** Outcome of a batch dispatch. */
export interface ToolBatchResult {
    readonly results?: readonly ToolCallResult[];
    readonly additionalContexts?: readonly unknown[];
    readonly concluded?: boolean;
}
