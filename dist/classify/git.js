/**
 * The `git` read grammar.
 *
 * Global options are consumed first, then the subcommand; a read that can
 * redirect its own output to a file (`--output`) counts as a write, because the
 * child does not run under the DSH sandbox. `branch`, `tag`, `remote` and
 * `config` are reads only in their listing or `--get` form.
 *
 * @module @kara/dsh-vault-secrets/classify/git
 */
/** git subcommands that only read the repository. */
const GIT_READ = new Set([
    'log',
    'show',
    'status',
    'diff',
    'cat-file',
    'rev-parse',
    'ls-remote',
    'ls-files',
    'ls-tree',
    'blame',
    'shortlog',
    'rev-list',
    'merge-base',
    'describe',
    'for-each-ref',
    'show-ref',
    'name-rev',
    'whatchanged',
    'count-objects',
    'verify-commit',
    'verify-tag',
    'help',
    'version',
]);
/** git global options that take a value and do not change anything themselves. */
const GIT_GLOBAL_WITH_VALUE = new Set(['-C', '--git-dir', '--work-tree']);
/** git global options that take no value. */
const GIT_GLOBAL_BARE = new Set(['--no-pager', '--no-replace-objects', '--literal-pathspecs']);
/** Flags that make `git branch`, `git tag` or `git remote` a listing. */
const GIT_LISTING_FLAGS = new Set([
    '-l',
    '--list',
    '-a',
    '--all',
    '-r',
    '--remotes',
    '-v',
    '--verbose',
    '--show-current',
    '--contains',
    '--merged',
    '--no-merged',
    '--points-at',
    '--sort',
    '-n',
    '--verify',
]);
/** `git config` keys that read. */
const GIT_CONFIG_READ = new Set(['--get', '--get-all', '--get-regexp', '--list', '-l']);
/**
 * Classify a `git` command line.
 *
 * @param tokens - arguments after the program name
 * @returns read/write verdict with its reason
 */
export function classifyGit(tokens) {
    let rest = [...tokens];
    for (;;) {
        const head = rest[0];
        if (head === undefined)
            return { read: false, reason: 'git with no subcommand' };
        if (GIT_GLOBAL_BARE.has(head)) {
            rest = rest.slice(1);
            continue;
        }
        if (GIT_GLOBAL_WITH_VALUE.has(head) && rest.length > 1) {
            rest = rest.slice(2);
            continue;
        }
        if (/^--(?:git-dir|work-tree)=/.test(head)) {
            rest = rest.slice(1);
            continue;
        }
        break;
    }
    const command = rest[0];
    if (command === undefined)
        return { read: false, reason: 'git with no subcommand' };
    if (command.startsWith('-'))
        return { read: false, reason: `git ${command} is not a subcommand this module knows` };
    const args = rest.slice(1);
    // A read that redirects itself to a file is a write: `git log --output=<path>`
    // creates it, and the child does not run under the DSH sandbox.
    const writesFile = args.some((token) => token === '--output' || token.startsWith('--output='));
    if (writesFile)
        return { read: false, reason: `git ${command} --output writes a file` };
    if (GIT_READ.has(command))
        return { read: true, reason: `git ${command} only reads` };
    if (command === 'branch') {
        if (args.length === 0)
            return { read: true, reason: 'git branch lists branches' };
        const mutates = args.some((token) => ['-d', '-D', '--delete', '-m', '-M', '--move', '-c', '-C', '--copy', '-u', '--set-upstream-to', '-f', '--force'].includes(token));
        if (mutates)
            return { read: false, reason: 'git branch with a delete, move or copy flag is a write' };
        const listing = args.some((token) => GIT_LISTING_FLAGS.has(token) || token.startsWith('--list='));
        return listing
            ? { read: true, reason: 'git branch lists branches' }
            : { read: false, reason: 'git branch without a listing flag can create a branch' };
    }
    if (command === 'tag') {
        if (args.length === 0)
            return { read: true, reason: 'git tag lists tags' };
        const listing = args.some((token) => ['-l', '--list', '-n', '--verify', '-v'].includes(token) || token.startsWith('--list='));
        return listing
            ? { read: true, reason: 'git tag lists tags' }
            : { read: false, reason: 'git tag with a name creates a tag' };
    }
    if (command === 'remote') {
        const action = args[0];
        if (action === undefined)
            return { read: true, reason: 'git remote lists remotes' };
        if (action === 'show' || action === 'get-url')
            return { read: true, reason: `git remote ${action} only reads` };
        if (action === '-v' || action === '--verbose')
            return { read: true, reason: 'git remote -v lists remotes' };
        return { read: false, reason: `git remote ${action} changes the configuration` };
    }
    if (command === 'config') {
        const reads = args.some((token) => GIT_CONFIG_READ.has(token));
        return reads
            ? { read: true, reason: 'git config reads a value' }
            : { read: false, reason: 'git config without --get or --list sets a value' };
    }
    return { read: false, reason: `git ${command} is not a known read` };
}
