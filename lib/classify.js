/**
 * Tell a read from a write, per allowlisted program.
 *
 * The gate that keeps `secret_exec` out of a restricted session is the sandbox
 * mode: the tool requires `danger-full-access` because the program it runs could
 * do anything. That is true of `gh pr merge` and false of `gh pr view`, and a
 * session that is deliberately read-only should still be able to look at a
 * private repository.
 *
 * The rule here is positive recognition: a command is a read only when it
 * matches a shape known to change nothing. Anything else, including a flag in a
 * position this module cannot account for, is a write. Omitting a read is an
 * inconvenience; admitting a write would defeat the session mode it runs in.
 *
 * @module @kara/dsh-vault-secrets/classify
 */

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
])

/** Single-word gh subcommands that only read. */
const GH_READ_SINGLES = new Set(['search', 'status', 'help', 'version'])

/** Flags that put a request body on `gh api`, which is a write whatever the verb. */
const GH_API_BODY_FLAGS = ['-f', '--field', '-F', '--raw-field', '--input']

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
]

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
])

/** git global options that take a value and do not change anything themselves. */
const GIT_GLOBAL_WITH_VALUE = new Set(['-C', '--git-dir', '--work-tree'])

/** git global options that take no value. */
const GIT_GLOBAL_BARE = new Set(['--no-pager', '--no-replace-objects', '--literal-pathspecs'])

/** Flags that make `git branch`, `git tag` or `git remote` a listing. */
const GIT_LISTING_FLAGS = new Set(['-l', '--list', '-a', '--all', '-r', '--remotes', '-v', '--verbose', '--show-current', '--contains', '--merged', '--no-merged', '--points-at', '--sort', '-n', '--verify'])

/** `git config` keys that read. */
const GIT_CONFIG_READ = new Set(['--get', '--get-all', '--get-regexp', '--list', '-l'])

/** SQL that only reads. The statement has to start with one of these. */
const SQL_READ_START = /^(?:select|show|explain|values|table|with)\b/

/** SQL that writes, anywhere in the statement. */
const SQL_WRITE_WORD =
  /\b(?:insert|update|delete|drop|create|alter|grant|revoke|truncate|copy|vacuum|reindex|cluster|refresh|comment|call|do|set|reset|discard|listen|notify|prepare|execute|deallocate|lock|into)\b/

/** Programs with no read grammar at all. */
const NEVER_A_READ = Object.freeze({
  ssh: 'ssh is a remote shell: every command it runs is outside this classifier',
  node: 'node runs arbitrary code',
  python: 'python runs arbitrary code',
  bash: 'a shell runs arbitrary commands',
  sh: 'a shell runs arbitrary commands',
})

/**
 * Whether one token carries `name` as a flag.
 *
 * A userland flag parser accepts three spellings, and a classifier that knows
 * only the first two is a hole: `-X POST` and `--method=POST` are obvious, while
 * `-XPOST` puts the value in the same token. cobra, and getopt before it, accept
 * all three, so `gh api /user -XPOST` reached the POST handler while this module
 * called it a read.
 *
 * @param {string} token @param {string} name
 * @returns {boolean}
 */
function isFlag(token, name) {
  if (token === name) return true
  if (token.startsWith(`${name}=`)) return true
  // A single-dash flag may carry its value glued to it, and only then: `--jq`
  // must never answer to `-j`.
  if (name.length === 2 && name[0] === '-' && name[1] !== '-' && token.startsWith(name) && token.length > 2) {
    return true
  }
  return false
}

/**
 * The value of the first matching flag, whichever spelling it used.
 *
 * @param {string[]} tokens @param {string[]} names
 * @returns {string|undefined}
 */
function flagValue(tokens, names) {
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    for (const name of names) {
      if (token === name) return tokens[index + 1]
      if (token.startsWith(`${name}=`)) return token.slice(name.length + 1)
      if (name.length === 2 && name[0] === '-' && name[1] !== '-' && token.startsWith(name) && token.length > 2) {
        return token.slice(name.length)
      }
    }
  }
  return undefined
}

/** @param {string[]} tokens @param {string[]} names */
function hasFlag(tokens, names) {
  return tokens.some((token) => names.some((name) => isFlag(token, name)))
}

/** @param {string[]} tokens @param {string[]} names */
function stripFlagsWithValues(tokens, names) {
  const kept = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (names.includes(token)) {
      index += 1
      continue
    }
    if (names.some((name) => token.startsWith(`${name}=`))) continue
    kept.push(token)
  }
  return kept
}

/**
 * @param {string[]} tokens
 * @returns {{read: boolean, reason: string}}
 */
function classifyGh(tokens) {
  if (tokens.length === 0) return { read: false, reason: 'gh with no subcommand' }
  if (['--version', '--help', '-h'].includes(tokens[0])) return { read: true, reason: 'gh prints its own help or version' }
  if (tokens[0].startsWith('-')) {
    return { read: false, reason: `a global flag before the gh subcommand (${tokens[0]}) cannot be classified` }
  }
  const group = tokens[0]
  const action = tokens[1]
  // `api` is decided by its method and body, not by a subcommand pair, and it has
  // to come before the flag test: `gh api --method GET /user` starts with a flag.
  if (group === 'api') {
    if (hasFlag(tokens, GH_API_BODY_FLAGS)) {
      return { read: false, reason: 'gh api with a request body is a write' }
    }
    const unknown = tokens
      .slice(1)
      .find((token) => token.startsWith('-') && !GH_API_SAFE_FLAGS.some((name) => isFlag(token, name)))
    if (unknown !== undefined) {
      return { read: false, reason: `gh api flag ${unknown} is not known to leave the request body empty` }
    }
    const method = flagValue(tokens, ['--method', '-X'])
    if (method !== undefined && !['GET', 'HEAD'].includes(String(method).toUpperCase())) {
      return { read: false, reason: `gh api --method ${method} is a write` }
    }
    return { read: true, reason: 'gh api with a GET request' }
  }
  if (GH_READ_SINGLES.has(group)) return { read: true, reason: `gh ${group} only reads` }
  if (action === undefined || action.startsWith('-')) {
    return { read: false, reason: `gh ${group} is not a known read` }
  }
  const pair = `${group} ${action}`
  if (GH_READ_PAIRS.has(pair)) return { read: true, reason: `gh ${pair} only reads` }
  return { read: false, reason: `gh ${pair} is not a known read` }
}

/**
 * @param {string[]} tokens
 * @returns {{read: boolean, reason: string}}
 */
function classifyGit(tokens) {
  let rest = [...tokens]
  for (;;) {
    if (rest.length === 0) return { read: false, reason: 'git with no subcommand' }
    const head = rest[0]
    if (GIT_GLOBAL_BARE.has(head)) {
      rest = rest.slice(1)
      continue
    }
    if (GIT_GLOBAL_WITH_VALUE.has(head) && rest.length > 1) {
      rest = rest.slice(2)
      continue
    }
    if (/^--(?:git-dir|work-tree)=/.test(head)) {
      rest = rest.slice(1)
      continue
    }
    break
  }
  const command = rest[0]
  if (command.startsWith('-')) return { read: false, reason: `git ${command} is not a subcommand this module knows` }
  const args = rest.slice(1)
  // A read that redirects itself to a file is a write: `git log --output=<path>`
  // creates it, and the child does not run under the DSH sandbox.
  const writesFile = args.some((token) => token === '--output' || token.startsWith('--output='))
  if (writesFile) return { read: false, reason: `git ${command} --output writes a file` }
  if (GIT_READ.has(command)) return { read: true, reason: `git ${command} only reads` }
  if (command === 'branch') {
    if (args.length === 0) return { read: true, reason: 'git branch lists branches' }
    const mutates = args.some((token) => ['-d', '-D', '--delete', '-m', '-M', '--move', '-c', '-C', '--copy', '-u', '--set-upstream-to', '-f', '--force'].includes(token))
    if (mutates) return { read: false, reason: 'git branch with a delete, move or copy flag is a write' }
    const listing = args.some((token) => GIT_LISTING_FLAGS.has(token) || token.startsWith('--list='))
    return listing
      ? { read: true, reason: 'git branch lists branches' }
      : { read: false, reason: 'git branch without a listing flag can create a branch' }
  }
  if (command === 'tag') {
    if (args.length === 0) return { read: true, reason: 'git tag lists tags' }
    const listing = args.some((token) => ['-l', '--list', '-n', '--verify', '-v'].includes(token) || token.startsWith('--list='))
    return listing
      ? { read: true, reason: 'git tag lists tags' }
      : { read: false, reason: 'git tag with a name creates a tag' }
  }
  if (command === 'remote') {
    if (args.length === 0) return { read: true, reason: 'git remote lists remotes' }
    if (args[0] === 'show' || args[0] === 'get-url') return { read: true, reason: `git remote ${args[0]} only reads` }
    if (args[0] === '-v' || args[0] === '--verbose') return { read: true, reason: 'git remote -v lists remotes' }
    return { read: false, reason: `git remote ${args[0]} changes the configuration` }
  }
  if (command === 'config') {
    const reads = args.some((token) => GIT_CONFIG_READ.has(token))
    return reads
      ? { read: true, reason: 'git config reads a value' }
      : { read: false, reason: 'git config without --get or --list sets a value' }
  }
  return { read: false, reason: `git ${command} is not a known read` }
}

/**
 * @param {string[]} tokens
 * @returns {{read: boolean, reason: string}}
 */
function classifyPsql(tokens) {
  if (hasFlag(tokens, ['-f', '--file'])) {
    return { read: false, reason: 'psql --file runs a script this module cannot read' }
  }
  if (hasFlag(tokens, ['-l', '--list'])) return { read: true, reason: 'psql --list lists databases' }
  const command = flagValue(tokens, ['-c', '--command'])
  if (command === undefined) {
    return { read: false, reason: 'psql without -c opens a session that can run anything' }
  }
  const statement = String(command).trim()
  if (statement.length === 0) return { read: false, reason: 'psql -c with an empty statement' }
  const body = statement.replace(/;\s*$/, '')
  if (body.includes(';')) return { read: false, reason: 'psql -c with more than one statement' }
  if (!SQL_READ_START.test(body.toLowerCase())) {
    return { read: false, reason: 'the SQL statement does not start with a read keyword' }
  }
  const hit = SQL_WRITE_WORD.exec(body.toLowerCase())
  if (hit !== null) return { read: false, reason: `the SQL statement contains "${hit[0]}"` }
  return { read: true, reason: 'the SQL statement only reads' }
}

/**
 * Decide whether one command line only reads.
 *
 * @param {string} program name from the allowlist entry
 * @param {string[]} argv arguments after the program name
 * @returns {{read: boolean, reason: string}}
 */
export function classifyCommand(program, argv) {
  const name = String(program ?? '').trim().toLowerCase()
  const tokens = Array.isArray(argv) ? argv.map((item) => String(item)) : []
  const never = NEVER_A_READ[name]
  if (never !== undefined) return { read: false, reason: never }
  if (name === 'gh') return classifyGh(tokens)
  if (name === 'git') return classifyGit(tokens)
  if (name === 'psql') return classifyPsql(tokens)
  return { read: false, reason: `"${name}" has no read grammar, so it counts as a write` }
}
