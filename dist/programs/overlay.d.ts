/**
 * The agent-editable overlay: `$DSH_HOME/vault-secrets/allowlist.json`.
 *
 * The file is read on every call, so an edit is the next call's allowlist and
 * no restart is involved. It is optional: an absent file is simply no overlay,
 * while a file that cannot be read, is too large, is not JSON or does not have
 * the `{ "programs": [ ... ] }` shape becomes an overlay problem that does not
 * stop the catalog and the profile allowlist from working.
 *
 * @module @kara/dsh-vault-secrets/programs/overlay
 */
import type { OverlayRead } from './types.js';
/** Folder under `$DSH_HOME` that holds the overlay file. */
export declare const OVERLAY_DIR = "vault-secrets";
/** File name of the default overlay. */
export declare const OVERLAY_FILE = "allowlist.json";
/**
 * Resolve the active overlay path.
 *
 * An explicit `allowlistFile` wins, even when it is relative: the caller wants
 * that path reported as an overlay problem instead of silently using another
 * location. Empty falls back to `$DSH_HOME/vault-secrets/allowlist.json`, with
 * `$HOME/.dsh` standing in when `DSH_HOME` is unset.
 *
 * @param allowlistFile - the `allowlistFile` setting, possibly empty
 * @param env - environment carrying `DSH_HOME`; defaults to `process.env`
 * @param homeDir - fallback home directory when `DSH_HOME` is unset
 * @returns the path the overlay reader is asked to read
 */
export declare function resolveOverlayPath(allowlistFile: unknown, env?: Readonly<Record<string, string | undefined>>, homeDir?: string): string;
/**
 * Read the overlay file once, refusing every shape the builder cannot merge.
 *
 * @param path - absolute overlay path from {@link resolveOverlayPath}
 * @param options - `overlayBytes` ceiling override, mostly for tests
 * @returns decoded entries when the overlay is valid, or the problem that stopped it
 */
export declare function readOverlay(path: string, options?: {
    readonly overlayBytes?: number;
}): OverlayRead;
