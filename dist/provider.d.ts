/**
 * The bundled skill, exposed as a skill provider.
 *
 * The file is read on every catalog lookup, so editing `skill/SKILL.md` is the
 * new skill on the next turn: no reinstall, no restart. A project copy of the
 * same name still wins, because project entries outrank plugin entries.
 *
 * @module @kara/dsh-vault-secrets/provider
 */
import type { LoggerLike, SkillProviderLike } from './host.js';
/** Provider name shown in logs and used to label the source. */
export declare const PROVIDER_NAME = "vault-secrets";
/** Parsed frontmatter fields and the trimmed body of a skill file. */
export interface Frontmatter {
    readonly data: Record<string, string>;
    readonly body: string;
}
/** One validated skill file. */
export interface SkillFile {
    readonly name: string;
    readonly description: string;
    readonly whenToUse?: string;
    readonly content: string;
}
/** Options of {@link createSkillProvider}. */
export interface CreateSkillProviderOptions {
    /** Skill file path or file URL. */
    readonly file: string | URL;
    /** Host logger for a malformed skill file. */
    readonly logger?: LoggerLike;
}
/**
 * Parse the small frontmatter subset skill files use.
 *
 * @param raw - file text, possibly empty or without frontmatter
 * @returns the parsed fields and the trimmed body
 */
export declare function parseFrontmatter(raw: unknown): Frontmatter;
/**
 * Read and validate a skill file. A malformed file is skipped, not published
 * half-written.
 *
 * @param file - absolute path of the skill file
 * @returns the validated skill, or `undefined` when the file is missing or invalid
 */
export declare function readSkillFile(file: string): SkillFile | undefined;
/**
 * The `path` a skill entry carries, always a plain string.
 *
 * The module URL arrives as a `URL` object, and a `URL` is not a string: the
 * registry refuses the entry with `non-string path` and the whole turn fails.
 *
 * @param file - path string or URL of the skill file
 * @returns a plain path string
 */
export declare function pathOf(file: string | URL): string;
/**
 * Build the provider object `ctx.skills.registerProvider` expects.
 *
 * @param options - skill file and optional logger
 * @returns provider whose `list` and `get` re-read the skill file when its mtime changed
 */
export declare function createSkillProvider(options: CreateSkillProviderOptions): SkillProviderLike;
