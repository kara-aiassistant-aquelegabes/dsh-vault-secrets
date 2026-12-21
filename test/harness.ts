/**
 * Shared test harness: a recording PluginContext double and a tool-registry stub.
 *
 * Tests import compiled `../dist/*.js` at runtime; this helper and the other
 * test modules may use type-only imports from `../src/*.ts`.
 */

import type { LoggerLike, PluginContext, ToolRegistryLike } from '../src/host.ts'
import type { ToolBatchInput, ToolCallBlock, ToolCallResult, ToolExecutionResult } from '../src/types.ts'
import type { ToolDefinition, ToolRegistry } from '@deepseek-ai/dsh-tools'

/** One event listener recorded on the fake context. */
export interface RecordedListener {
  readonly event: string
  readonly listener: (...args: unknown[]) => unknown
}

/** A fake plugin context plus everything the plugin registered on it. */
export interface ContextHarness {
  readonly ctx: PluginContext
  readonly listeners: RecordedListener[]
  readonly disposers: (() => void)[]
  readonly warnings: string[]
  readonly debugs: string[]
  dispose(): void
}

/** Options of the recording plugin-context double. */
export interface ContextHarnessOptions {
  /** Services answered by `ctx.get(name)`; `tools` may be included here too. */
  readonly services?: Readonly<Record<string, unknown>>
  /** Registry exposed as the `ctx.tools` property. */
  readonly tools?: ToolRegistryLike
  /** Logger double; omitted installs one that records warnings and debug lines. */
  readonly logger?: LoggerLike
}

/** Build a recording PluginContext double for host-entry tests. */
export function createPluginContext(options: ContextHarnessOptions = {}): ContextHarness {
  const services: Record<string, unknown> = { ...(options.services ?? {}) }
  const listeners: RecordedListener[] = []
  const disposers: (() => void)[] = []
  const warnings: string[] = []
  const debugs: string[] = []
  const logger: LoggerLike = options.logger ?? {
    warn: (message) => {
      warnings.push(message)
    },
    debug: (message) => {
      debugs.push(message)
    },
  }
  const ctx: PluginContext = {
    get: (name) => services[name],
    on: (event, listener) => {
      const entry: RecordedListener = { event, listener }
      listeners.push(entry)
      return () => {
        const index = listeners.indexOf(entry)
        if (index >= 0) listeners.splice(index, 1)
      }
    },
    effect: (callback) => {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    logger,
  }
  return {
    ctx,
    listeners,
    disposers,
    warnings,
    debugs,
    /** Run every recorded disposer in reverse registration order, like an effect teardown. */
    dispose() {
      for (const dispose of disposers.splice(0).reverse()) dispose()
    },
  }
}

/** Answer one batch call; return the execution result the registry settles. */
export type ToolCallResponder = (call: ToolCallBlock) => ToolExecutionResult | Promise<ToolExecutionResult>

/** Options of the fake tool registry. */
export interface ToolRegistryHarnessOptions {
  /** Answers `bitwarden_reveal` calls; omitted makes a reveal call fail. */
  readonly reveal?: ToolCallResponder
  /** Tool names `get(name)` resolves to a definition, in addition to `bitwarden_reveal`. */
  readonly names?: readonly string[]
}

/** A fake tool registry that records registrations and batch dispatches. */
export interface ToolRegistryHarness {
  readonly registry: ToolRegistryLike
  readonly registered: unknown[]
  readonly batches: ToolBatchInput[]
  readonly reveals: ToolCallBlock[]
}

/** Build a tool-registry double with an optional canned reveal answer. */
export function createToolRegistry(options: ToolRegistryHarnessOptions = {}): ToolRegistryHarness {
  const registered: unknown[] = []
  const batches: ToolBatchInput[] = []
  const reveals: ToolCallBlock[] = []
  const extraNames = new Set(options.names ?? [])
  const reveal = options.reveal
  const registry: ToolRegistryLike = {
    register: (tool) => {
      registered.push(tool)
      return () => {
        const index = registered.indexOf(tool)
        if (index >= 0) registered.splice(index, 1)
      }
    },
    get: (name) => {
      if (name === 'bitwarden_reveal' && reveal !== undefined) return { name }
      return extraNames.has(name) ? { name } : undefined
    },
    execute: async (input) => {
      batches.push(input)
      const results: ToolCallResult[] = []
      for (const call of input.calls) {
        let result: ToolExecutionResult
        if (call.name === 'bitwarden_reveal' && reveal !== undefined) {
          reveals.push(call)
          result = await reveal(call)
        } else {
          result = {
            isError: true,
            error: { message: `tool ${call.name} is not provided by the harness` },
            content: [],
          }
        }
        results.push({ callId: call.id, result })
      }
      return { results, additionalContexts: [], concluded: false }
    },
  }
  return { registry, registered, batches, reveals }
}

/** Build a successful reveal result carrying the JSON the bridge parses. */
export function revealSuccess(
  value: string,
  entry: { readonly name?: string; readonly id?: string } = {},
): ToolExecutionResult {
  return {
    isError: false,
    value: JSON.stringify({ ok: true, value, field: 'password', entry, masked: false }),
    content: [{ type: 'text', text: '[REDACTED:SECRET]' }],
  }
}

/** Build a failed reveal result carrying one vault error message. */
export function revealFailure(message: string): ToolExecutionResult {
  return {
    isError: true,
    error: { message },
    content: [{ type: 'text', text: message }],
  }
}

/** Minimal `sessionProjections` stub that lets SystemPrompt activate in a bare composition. */
export const SESSION_PROJECTIONS_STUB = Object.freeze({
  register: async () => ({ stateOf: () => undefined, dispose: () => {} }),
})

/** Minimal native tool registry root for tests that mount the bare registry service. */
export function createNativeRoot(): ToolRegistry {
  const entries = new Map<string, ToolDefinition>()
  const included: Pick<ToolRegistry, 'get' | 'getAll'>[] = []
  return {
    register(tool) {
      entries.set(tool.name, tool)
      return () => {
        entries.delete(tool.name)
      }
    },
    include(registry) {
      included.push(registry)
      return () => {
        const index = included.indexOf(registry)
        if (index >= 0) included.splice(index, 1)
      }
    },
    get(name) {
      return entries.get(name) ?? included.find((registry) => registry.get(name) !== undefined)?.get(name)
    },
    getAll() {
      const all = new Map<string, ToolDefinition>()
      for (const entry of entries.values()) all.set(entry.name, entry)
      for (const registry of included) {
        for (const entry of registry.getAll()) if (!all.has(entry.name)) all.set(entry.name, entry)
      }
      return [...all.values()]
    },
  }
}
