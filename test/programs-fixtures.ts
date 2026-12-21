/**
 * Scenario fixtures for the layered allowlist tests: hermetic catalog entries,
 * temporary `$DSH_HOME` overlays and ready-made config/options objects.
 */

import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AllowlistConfig, BuildAllowlistOptions } from '../src/allowlist.ts'
import type { ProgramEntry, RawAllowlistEntry } from '../src/types.ts'

/** Real path of the running Node binary; never a symlink, so catalog entries can use it. */
export const REAL_NODE = realpathSync(process.execPath)

/** Build a complete frozen catalog entry with the given values. */
export function catalogEntry(name: string, path: string, overrides: Partial<ProgramEntry> = {}): ProgramEntry {
  const merged: ProgramEntry = {
    name,
    path,
    fallbacks: [],
    delivery: 'env',
    envVar: 'SECRET_VALUE',
    args: [],
    docs: '',
    enabled: true,
    aliases: [],
    ...overrides,
  }
  return Object.freeze({
    ...merged,
    fallbacks: Object.freeze([...(merged.fallbacks ?? [])]),
    args: Object.freeze([...(merged.args ?? [])]),
    aliases: Object.freeze([...(merged.aliases ?? [])]),
  })
}

/** Create one temporary `$DSH_HOME` directory for a test and return its path. */
export function tempHome(prefix = 'vault-allowlist-'): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

/** Remove a temporary directory tree created by {@link tempHome}. */
export function removeHome(home: string): void {
  rmSync(home, { recursive: true, force: true })
}

/** The default overlay path under one `$DSH_HOME`. */
export function overlayFileOf(home: string): string {
  return join(home, 'vault-secrets', 'allowlist.json')
}

/** Write an overlay under `$DSH_HOME`; a string is written verbatim, anything else as JSON. */
export function writeOverlay(home: string, value: unknown): string {
  const path = overlayFileOf(home)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
  return path
}

/** Closed-mode settings: only the explicit profile allowlist applies. */
export function closedConfig(allowlist: readonly RawAllowlistEntry[], overrides: Partial<AllowlistConfig> = {}): AllowlistConfig {
  return { allowlist, catalog: false, allowlistOverlay: false, allowlistFile: '', ...overrides }
}

/** Open-mode settings: catalog, overlay and profile allowlist apply in that order. */
export function openConfig(overrides: Partial<AllowlistConfig> = {}): AllowlistConfig {
  return { allowlist: [], catalog: true, allowlistOverlay: true, allowlistFile: '', ...overrides }
}

/** Build options bound to one temporary `$DSH_HOME`, with optional catalog override. */
export function optionsFor(home: string, overrides: Partial<BuildAllowlistOptions> = {}): BuildAllowlistOptions {
  return { env: { DSH_HOME: home }, catalog: [catalogEntry('node', REAL_NODE)], ...overrides }
}

/** Write a tiny real executable in a temporary directory and return its real path. */
export function writeExecutable(directory: string, name: string): string {
  mkdirSync(directory, { recursive: true })
  const base = realpathSync(directory)
  const file = join(base, name)
  writeFileSync(file, '#!/bin/sh\nexit 0\n')
  chmodSync(file, 0o755)
  return file
}
