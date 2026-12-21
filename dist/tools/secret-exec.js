/**
 * Expose one vault field to a child process without the value reaching the
 * model, the session log, or argv.
 *
 * The contract is deliberately narrow: an item, a field, a program from the
 * allowlist and an argv array with no shell. Everything the model gets back is
 * the program's exit code and its output with every representation of the
 * secret replaced.
 *
 * Three filesystem doors are open, and each one is a write for the sandbox gate:
 * `outFile` receives the redacted stdout, `files` hands the program a path or the
 * content of a file the caller names, and `createCwd` makes a missing working
 * directory. None of them ever carries the vault value outward.
 *
 * The entry `args` template is applied before the caller's argv; argument
 * coercion and `{{secret}}` placement live in `secret-exec-args.ts`, and the
 * sandbox-mode check in `sandbox-gate.ts`.
 *
 * @module @kara/dsh-vault-secrets/tools/secret-exec
 */
import { isAbsolute } from 'node:path';
import { resolveProgram } from '../allowlist.js';
import { tunables } from '../config-loader.js';
import { describeError } from '../errors.js';
import { ensureCwd, errorCodeOf, errorMessageOf, runWithSecret } from '../exec.js';
import { assertOutFileTarget, coerceFiles, inspectFiles, substituteFiles, validateFileUsage, writeOutFile, } from '../files.js';
import { leaksIn, redact } from '../redactor.js';
import { revealOnce } from '../vault-bridge.js';
import { buildArgv, checkArgvLimits, clampTimeout, coerceArgv, coerceBoolean, coerceEnv, combinedArgs, validateSecretPlaceholders, } from './secret-exec-args.js';
import { SECRET_EXEC_DESCRIPTION, SECRET_EXEC_PARAMETERS, renderSecretExecOutput, } from './secret-exec-schema.js';
import { sandboxGate } from './sandbox-gate.js';
export { coerceArgv, coerceBoolean } from './secret-exec-args.js';
/**
 * A positive integer from configuration, with a fallback for a plain test object.
 *
 * @param value - configured ceiling
 * @param fallback - ceiling from `config.json` when the caller value is unusable
 * @returns the ceiling as a positive whole number
 */
function positive(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}
/**
 * A structured refusal, as a thrown error the registry turns into a failed
 * result, so the model reads the reason instead of a stack trace.
 *
 * @param code - short refusal code exposed as `error.code`
 * @param reason - readable sentence for the model
 * @returns never returns; always throws
 */
function failure(code, reason) {
    throw Object.assign(new Error(reason), { code });
}
/**
 * Build the tool definition bound to one plugin instance.
 *
 * @param options - plugin context, settings accessors and optional logger
 * @returns the `secret_exec` tool definition for the registry
 */
export function defineSecretExec({ ctx, configOf, allowlistOf, logger }) {
    return {
        name: 'secret_exec',
        description: SECRET_EXEC_DESCRIPTION,
        parameters: SECRET_EXEC_PARAMETERS,
        output: {
            schema: { type: 'string' },
            render: renderSecretExecOutput,
        },
        async execute(args, exec) {
            const config = configOf();
            const program = resolveProgram(allowlistOf(), args?.program);
            if (program.ok !== true)
                return failure('allowlist', program.reason);
            const chosen = program.entry;
            const real = program.real;
            const parsed = coerceArgv(args?.argv);
            if (parsed.ok !== true)
                return failure('argv', parsed.reason);
            const argv = parsed.values;
            const limits = checkArgvLimits(argv);
            if (limits.ok !== true)
                return failure('argv', limits.reason);
            const env = coerceEnv(args?.env);
            if (env.ok !== true)
                return failure('env', env.reason);
            const extraEnv = env.env;
            // The placeholder rule is checked before any path is touched or any value
            // is read: an argv slot the delivery mode cannot fill is a caller mistake.
            const placeholders = validateSecretPlaceholders(chosen, argv);
            if (placeholders.ok !== true)
                return failure('argv', placeholders.reason);
            const files = coerceFiles(args?.files);
            if (files.ok !== true)
                return failure('files', files.reason);
            const fileEntries = files.entries;
            const filesSource = files.source;
            // argv and the map must agree before any path is touched or any value is
            // read: a placeholder nobody declared, and a file nothing uses, are both
            // typos that would otherwise run the command with the wrong argument.
            const usage = validateFileUsage(argv, fileEntries);
            if (usage.ok !== true)
                return failure('files', usage.reason);
            let outFile;
            const rawOutFile = args?.outFile;
            if (rawOutFile !== undefined && rawOutFile !== null) {
                if (typeof rawOutFile !== 'string') {
                    return failure('out-file', `outFile must be a string path, received ${typeof rawOutFile}`);
                }
                const text = rawOutFile.trim();
                if (text.length > 0)
                    outFile = text;
            }
            const rawCwd = args?.cwd;
            const cwd = typeof rawCwd === 'string' && rawCwd.length > 0 ? rawCwd : undefined;
            const create = coerceBoolean(args?.createCwd);
            if (create.ok !== true)
                return failure('cwd', create.reason);
            const createDirectory = create.value === true;
            if (createDirectory) {
                if (cwd === undefined)
                    return failure('cwd', 'createCwd needs cwd: there is no directory to create');
                if (!isAbsolute(cwd))
                    return failure('cwd', `createCwd needs an absolute cwd, received ${JSON.stringify(cwd)}`);
            }
            // Every path is resolved before the vault is read: a typo must cost no
            // reveal, and must not be reported as a failed program.
            if (outFile !== undefined) {
                const target = assertOutFileTarget(outFile);
                if (target.ok !== true)
                    return failure('out-file', target.reason);
            }
            const inspected = inspectFiles(fileEntries);
            if (inspected.ok !== true)
                return failure('files', inspected.reason);
            const inspectedFiles = inspected.files;
            const writes = [];
            if (outFile !== undefined)
                writes.push('outFile writes the program output');
            if (createDirectory)
                writes.push('createCwd creates a directory');
            // The mode is checked once the command is known, because a read does not
            // need the session widened. The classifier sees the entry args template
            // first, so a template flag cannot hide a write from the gate.
            const gate = sandboxGate({
                ctx,
                exec,
                config,
                programName: chosen.name,
                argv: combinedArgs(chosen, argv),
                writes,
            });
            if (gate.ok !== true)
                return failure('sandbox', gate.reason);
            const readOnly = gate.readOnly;
            const name = typeof args?.item === 'string' ? args.item.trim() : '';
            if (name.length === 0)
                return failure('item', 'item is required: the vault item name');
            // Created only after the gate: a session that may not write must not leave
            // a directory behind even when the command itself is a read.
            let cwdCreated = false;
            try {
                cwdCreated = ensureCwd(cwd, { create: createDirectory }).created;
            }
            catch (error) {
                return failure('cwd', errorMessageOf(error));
            }
            const source = {
                name,
                field: typeof args?.field === 'string' && args.field.length > 0 ? args.field : 'password',
                ...(typeof args?.fieldName === 'string' && args.fieldName.length > 0 ? { fieldName: args.fieldName } : {}),
            };
            let revealed;
            try {
                revealed = await revealOnce({ ctx, exec, source });
            }
            catch (error) {
                // Anything the bridge let through would otherwise reach the model as the
                // batch layer's "Tool batch execution failed", with the real reason lost.
                return failure('vault', `the vault bridge threw: ${describeError(error)}`);
            }
            if (revealed.ok !== true)
                return failure('vault', revealed.reason);
            let value = revealed.value;
            try {
                // Substitution happens after the reveal because content mode must be
                // checked against the value: a file that carries a representation of the
                // secret would put it in argv, which is the one place it never goes.
                let callerArgv = argv;
                let filesReport;
                if (inspectedFiles.size > 0) {
                    const substituted = substituteFiles(argv, inspectedFiles);
                    if (substituted.ok !== true)
                        return failure('files', substituted.reason);
                    if (substituted.inline.length > 0 && leaksIn(substituted.inline, [value]) > 0) {
                        return failure('files', 'the content of a declared file carries a representation of the vault value, and putting it in argv would expose the value outside the closed environment; hand the program the path instead (mode "path")');
                    }
                    callerArgv = substituted.argv;
                    filesReport = substituted.report;
                }
                // The program runs `[real, ...entry.args, ...callerArgv]`; file delivery
                // substitutes the temp key path in both lists inside `runWithSecret`.
                const finalArgv = buildArgv(chosen, real, callerArgv);
                // The file is not read back into the context, so it has its own ceiling.
                const captureBytes = outFile === undefined
                    ? positive(config.maxOutputBytes, tunables.limits.maxOutputBytes)
                    : positive(config.maxFileBytes, tunables.limits.maxFileBytes);
                let result;
                try {
                    result = await runWithSecret({
                        entry: chosen,
                        real,
                        argv: finalArgv,
                        secret: value,
                        env: extraEnv,
                        cwd,
                        timeoutMs: clampTimeout(args?.timeoutMs),
                        maxBytes: captureBytes,
                        signal: exec?.signal,
                    });
                }
                catch (error) {
                    const message = redact(errorMessageOf(error), [value]).text;
                    const code = errorCodeOf(error);
                    // A directory problem is not a program problem, and saying it was sends
                    // the reader after a binary that is present.
                    if (code === 'cwd-missing' || code === 'cwd-not-directory')
                        return failure('cwd', message);
                    return failure('spawn', `the program could not run: ${message}`);
                }
                if (result.leaks > 0) {
                    const scrubbed = redact(`${result.stdout}\n${result.stderr}`, [value]);
                    return failure('redaction', `the redactor found leftover representations of the value and refused this output: ${scrubbed.text.slice(0, 2000)}`);
                }
                let written;
                if (outFile !== undefined) {
                    // The file is text, and the redactor works on text. Binary output would
                    // have to be written raw, which is the one thing this tool never does.
                    if (result.utf8 !== true) {
                        return failure('out-file', 'the program output is not UTF-8 text, and outFile writes text only; drop outFile to read it here, or use another tool for binary output');
                    }
                    const write = writeOutFile(outFile, result.stdout);
                    if (write.ok !== true) {
                        return failure('out-file', `the program ran (exit code ${result.exitCode}) but its output could not be written to ${outFile}: ${write.reason}`);
                    }
                    written = { bytes: write.bytes, sha256: write.sha256 };
                }
                logger?.debug?.(`secret_exec: injected ${source.field} of ${source.name} into ${chosen.name}`);
                const payload = {
                    exitCode: result.exitCode,
                    signal: result.signal,
                    timedOut: result.timedOut,
                    durationMs: result.durationMs,
                    delivery: chosen.delivery,
                    envVar: chosen.envVar ?? null,
                    readOnly,
                    truncated: result.truncated,
                    redactions: result.redactions,
                    stdout: outFile === undefined ? result.stdout : null,
                    stderr: result.stderr,
                    ...(written !== undefined && outFile !== undefined
                        ? {
                            stdoutHead: result.stdout.slice(0, tunables.limits.headChars),
                            outFile: { path: outFile, bytes: written.bytes, sha256: written.sha256 },
                        }
                        : {}),
                    ...(cwdCreated ? { cwdCreated: true } : {}),
                    ...(filesReport !== undefined
                        ? { files: filesReport, ...(filesSource !== undefined ? { filesSource } : {}) }
                        : {}),
                };
                return JSON.stringify(payload, null, 2);
            }
            finally {
                // Drop the only reference this call held.
                value = '';
            }
        },
    };
}
