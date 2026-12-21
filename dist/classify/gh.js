/**
 * The `gh` read grammar.
 *
 * `gh api` is decided by its method and request body rather than by a
 * subcommand pair, and every flag it might carry is checked against the short
 * list known to leave the body empty. Everything else is a positive match on a
 * subcommand pair that only reads.
 *
 * @module @kara/dsh-vault-secrets/classify/gh
 */
import { flagValue, hasFlag, isFlag } from './shared.js';
/** Subcommands that always only read, as `group action` for gh. */
const GH_READ_PAIRS = new Set([
    'pr view',
    'pr list',
    'pr diff',
    'pr checks',
    'pr status',
    'issue view',
    'issue list',
    'issue status',
    'run view',
    'run list',
    'release view',
    'release list',
    'repo view',
    'repo list',
    'workflow view',
    'workflow list',
    'label list',
    'gist view',
    'gist list',
    'cache list',
    'variable list',
    'secret list',
    'auth status',
    'config get',
    'config list',
    'extension list',
]);
/** Single-word gh subcommands that only read. */
const GH_READ_SINGLES = new Set(['search', 'status', 'help', 'version']);
/** Flags that put a request body on `gh api`, which is a write whatever the verb. */
const GH_API_BODY_FLAGS = ['-f', '--field', '-F', '--raw-field', '--input'];
/**
 * `gh api` flags that provably add no request body.
 *
 * Anything outside this list is a write, because the alternative is deciding
 * about a flag this module has never seen. That is what let `-XPOST` through
 * when only the exact spellings were known.
 */
const GH_API_SAFE_FLAGS = [
    '--jq',
    '-q',
    '--template',
    '-t',
    '--paginate',
    '--slurp',
    '--silent',
    '--verbose',
    '--include',
    '-i',
    '--cache',
    '--hostname',
    '--header',
    '-H',
    '--method',
    '-X',
    '--preview',
];
/**
 * Classify a `gh` command line.
 *
 * @param tokens - arguments after the program name
 * @returns read/write verdict with its reason
 */
export function classifyGh(tokens) {
    const first = tokens[0];
    if (first === undefined)
        return { read: false, reason: 'gh with no subcommand' };
    if (['--version', '--help', '-h'].includes(first))
        return { read: true, reason: 'gh prints its own help or version' };
    if (first.startsWith('-')) {
        return { read: false, reason: `a global flag before the gh subcommand (${first}) cannot be classified` };
    }
    const group = first;
    const action = tokens[1];
    // `api` is decided by its method and body, not by a subcommand pair, and it has
    // to come before the flag test: `gh api --method GET /user` starts with a flag.
    if (group === 'api') {
        if (hasFlag(tokens, GH_API_BODY_FLAGS)) {
            return { read: false, reason: 'gh api with a request body is a write' };
        }
        const unknown = tokens
            .slice(1)
            .find((token) => token.startsWith('-') && !GH_API_SAFE_FLAGS.some((name) => isFlag(token, name)));
        if (unknown !== undefined) {
            return { read: false, reason: `gh api flag ${unknown} is not known to leave the request body empty` };
        }
        const method = flagValue(tokens, ['--method', '-X']);
        if (method !== undefined && !['GET', 'HEAD'].includes(String(method).toUpperCase())) {
            return { read: false, reason: `gh api --method ${method} is a write` };
        }
        return { read: true, reason: 'gh api with a GET request' };
    }
    if (GH_READ_SINGLES.has(group))
        return { read: true, reason: `gh ${group} only reads` };
    if (action === undefined || action.startsWith('-')) {
        return { read: false, reason: `gh ${group} is not a known read` };
    }
    const pair = `${group} ${action}`;
    if (GH_READ_PAIRS.has(pair))
        return { read: true, reason: `gh ${pair} only reads` };
    return { read: false, reason: `gh ${pair} is not a known read` };
}
