/**
 * The layered allowlist facade.
 *
 * This is the line between injection and exfiltration: with a free argv and a
 * free environment, any binary that speaks the network turns a vault value into
 * a one-line upload. The allowlist is built from three layers (built-in catalog,
 * agent overlay, plugin configuration) and an entry names the absolute paths the
 * binary must resolve to, how the secret is delivered, and nothing else.
 *
 * The implementation lives in `programs/`: `build` merges the layers, `inspect`
 * resolves the binary candidates, `overlay` reads the agent file and `resolve`
 * turns a request into an entry and a closed child environment.
 *
 * @module @kara/dsh-vault-secrets/allowlist
 */

import { tunables } from './config-loader.js'
import { buildAllowlist } from './programs/build.js'
import { inspectBinary, resolveBinary } from './programs/inspect.js'
import { readOverlay, resolveOverlayPath } from './programs/overlay.js'
import { childEnv, resolveProgram } from './programs/resolve.js'

/** How a tool hands the secret to its program. */
export const DELIVERY = Object.freeze({
  /** The secret is set as an environment variable the caller names. */
  env: 'env',
  /** The parent creates a 0600 temp file and substitutes its path into argv. */
  file: 'file',
  /** The secret is written to stdin. */
  stdin: 'stdin',
} as const)

/** The built-in catalog (`tunables.programs`), frozen. */
export const DEFAULT_ALLOWLIST = tunables.programs

export { buildAllowlist, childEnv, inspectBinary, readOverlay, resolveBinary, resolveOverlayPath, resolveProgram }
export { FORBIDDEN_HINT, forbiddenRefusal, forbiddenSet, isForbiddenName } from './programs/inspect.js'
export type {
  AllowlistConfig,
  AllowlistView,
  BinaryVerdict,
  BuildAllowlistOptions,
  BuiltAllowlist,
  InvalidEntry,
  OverlayRead,
  ResolvedBinary,
} from './programs/types.js'
export type { ResolveProgramResult } from './programs/resolve.js'
