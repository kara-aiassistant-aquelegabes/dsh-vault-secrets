# dsh-vault-secrets

Give a DSH agent a credential without letting it read one. The agent asks for a
vault field, this bundle hands the value to a child process, and what comes back
is the program's output with every representation of the secret replaced. The
value never reaches the conversation and never goes into argv; for `file`
delivery it lives in a 0600 temp file for the duration of the call and is
deleted afterwards. The output does not land on disk unredacted either,
including when it is written to a file you name.

Works with any Bitwarden-compatible server through the `dsh-vaultwarden` plugin.
The program allowlist is layered: a built-in catalog, an agent-editable overlay
file and plugin configuration.

## What you get

| Piece | What it does |
|---|---|
| `secret_exec` tool | The only thing that reads a vault field. Runs a program from the layered allowlist with the secret in a closed environment and returns the output redacted. Can hand the program files you name, send the output to a file, and create a missing working directory. |
| `vault-secrets` skill | Teaches the agent the contract: recipes per program, how to add a program to the overlay, what each failure means, when to warn about rotation. |
| Reveal gate | Refuses a `bitwarden_reveal` the agent calls on its own, so the value cannot be pasted into a chat. |

## How it works

```
agent -> secret_exec(item, field, program, argv)
           |
           +-> bitwarden_reveal   (internal call, model-facing content withheld)
           +-> allowlist check    (layers: catalog, overlay, profile config; path/fallbacks, real binary, no shell)
           +-> file checks        (paths validated before the vault is read)
           +-> argv assembly      ([real, ...entry.args, ...callerArgv]; file delivery substitutes {{secret}})
           +-> spawn(argv, env)   (shell: false, closed environment)
           +-> redact stdout/stderr in every encoding
           +-> JSON result: exitCode, stdout, stderr, redactions, files, outFile
```

Three guarantees worth naming:

- **No shell, ever.** `argv` is an array that reaches `spawn` untouched, so a
  value that looks like `$(...)` is data.
- **A closed environment.** The child gets `HOME`, `PATH`, `LANG`, `LC_ALL`,
  `TZ`, whatever the call explicitly names, and the secret. It never inherits
  the DSH process environment, which holds provider keys and the vault's own
  master password.
- **Redaction that fails closed.** Raw, base64, base64url, hex, URL-encoded,
  JSON-escaped, Unicode-escaped and spaced hunks are replaced. If a
  representation survives, the call refuses its own output instead of handing it
  over.

## Requirements

- DSH with the `@deepseek-ai/dsh-tools` registry (Node 24 or newer).
- `dsh-vaultwarden` installed and connected to a vault, because the bundle
  dispatches its `bitwarden_reveal` tool.
- A session at `danger-full-access` for anything `secret_exec` does not classify
  as a read. A narrower session can still run a classified read (`gh pr view`,
  `git log`, `psql -c "select ..."`); a write, `outFile`, `createCwd` and a
  content file need the configured `sandboxMode`.

## Install

1. Install the vault plugin and point it at your server:

   ```bash
   cd ~/.dsh/profiles/web
   pnpm add dsh-vaultwarden
   ```

   Open the vault plugin's settings page, fill in `serverUrl`, `email` and the
   master password, and confirm the vault unlocks.

2. Add this bundle:

   ```bash
   cd ~/.dsh/profiles/web
   pnpm add github:<your-github-user>/dsh-vault-secrets#v0.4.0
   ```

3. Declare it in the profile so the loader mounts it. In
   `~/.dsh/profiles/web/package.json`:

   ```json
   {
     "dsh": {
       "profile": {
         "bundles": ["...", "dsh-vaultwarden", "@kara/dsh-vault-secrets"]
       }
     }
   }
   ```

4. Restart the DSH process. A bundle is loaded at startup; editing files under
   `node_modules` while DSH runs changes nothing until the next restart.

5. Check that it mounted:

   ```bash
   ps aux | grep "dsh web"
   grep -m1 '"version"' ~/.dsh/profiles/web/node_modules/@kara/dsh-vault-secrets/package.json
   ```

   The first line shows the process and its start time; the second prints
   `"version": "0.4.0",` when v0.4.0 is the installed copy.

## Configure the allowlist

The allowlist is the boundary between injection and exfiltration. With a secret
in the environment, any program that speaks the network is an upload tool. So the
list is closed, and every entry names an exact binary and how the value reaches
it.

This plugin ships no browser client and no settings page. Configuration comes
from three layers, merged by name and field, lowest precedence first:

1. **Built-in catalog** in `config.json` (`programs`). It ships with the package
   and carries this container's paths, fallbacks and default enabled states.
2. **Agent overlay** at `$DSH_HOME/vault-secrets/allowlist.json` (in this
   container, `/root/.dsh/vault-secrets/allowlist.json`). The file is read on
   every call, so an edit applies to the next call without a restart. Set
   `allowlistFile` to use another path, or `allowlistOverlay: false` to ignore
   the overlay.
3. **Plugin configuration** `allowlist` in the profile patch
   (`~/.dsh/profiles/web/cordis.patch.yml`). It wins over the overlay and the
   catalog for every name it mentions.

`catalog: false` switches to closed mode: the catalog and the overlay are
ignored and only the plugin `allowlist` entries apply.

### Built-in catalog

The catalog lives in `config.json` at the repository root and is part of the
published package. The defaults target this container, with fallbacks for common
install locations:

| Name | Path (fallbacks) | Delivery | Default | Notes |
|---|---|---|---|---|
| `gh` | `/root/.local/bin/gh` (`/usr/bin/gh`, `/usr/local/bin/gh`) | `env` `GH_TOKEN` | enabled | The GitHub CLI reads `GH_TOKEN` from the environment. |
| `git` | `/usr/bin/git` (`/usr/local/bin/git`) | `env` `GIT_ASKPASS` | enabled | Legacy entry; not a token-delivery recipe. See Recipes. |
| `ssh` | `/usr/bin/ssh` (`/usr/local/bin/ssh`) | `file`, args `-i {{secret}} -o IdentitiesOnly=yes` | enabled | The private key becomes a 0600 temp file deleted after the call. |
| `psql` | `/usr/bin/psql` (`/usr/local/bin/psql`) | `env` `PGPASSWORD` | enabled | psql reads `PGPASSWORD` from the environment. |
| `node` | `/usr/local/bin/node` (`/usr/bin/node`) | `env` `SECRET_VALUE` | enabled | Runtime; arbitrary code with the secret in its environment. |
| `python3` | `/root/.local/python/bin/python3` (`/usr/local/bin/python3`, `/usr/bin/python3`) | `env` `SECRET_VALUE` | disabled | Alias `python`. Enable it in the overlay to use it. |
| `wrangler` | `/app/data/tools/cloudflare/wrangler` | `env` `SECRET_VALUE` | disabled | Wrapper; maps `SECRET_VALUE` to `CLOUDFLARE_API_TOKEN` and reads `context.json` for the account id. |
| `openssl` | `/usr/bin/openssl` (`/usr/local/bin/openssl`) | `file`, args `[]` | disabled | `{{secret}}` in the caller's `argv` becomes the key file path. |

The catalog names real paths: `/usr/local/bin/python3` and
`/root/.local/bin/wrangler` are symlinks, and a candidate must be its own
`realpath` (see Path resolution). A binary that is not installed where the
catalog expects it is reported as not usable rather than spawned; the fallbacks
above are tried in order.

### Agent overlay

Write `$DSH_HOME/vault-secrets/allowlist.json` (the default path; `allowlistFile`
changes it, and a relative path is reported as an overlay problem). The shape is
a `programs` array of partial or full entries:

```json
{
  "programs": [
    { "name": "python3", "enabled": true },
    { "name": "wrangler", "enabled": true },
    { "name": "openssl", "enabled": true }
  ]
}
```

That overlay is the deployment for this container: the three disabled catalog
entries are enabled through it. `python3` gets `SECRET_VALUE`, `wrangler` runs
the wrapper, and `openssl` uses file delivery. The overlay is read on every call
and capped at 64 KiB (`overlayBytes`). An invalid overlay, or one invalid entry,
adds its error to the refusal without breaking the other programs.
`allowlistOverlay: false` ignores the file.

### Plugin configuration

`allowlist` in the profile patch wins over the overlay and catalog for each name
it mentions. It merges field by field; it no longer replaces the catalog whole.
In `~/.dsh/profiles/web/cordis.patch.yml`:

```yaml
- id: vault-secrets
  name: "@kara/dsh-vault-secrets"
  config:
    allowlist:
      - name: gh
        path: /opt/github-cli/bin/gh
        delivery: env
        envVar: GH_TOKEN
      - name: jq
        path: /usr/bin/jq
        delivery: env
        envVar: SECRET_VALUE
```

The `gh` entry overrides the catalog path; `jq` is a new program. Catalog entries
you do not mention keep their catalog state, so the profile block no longer hides
`ssh`, `psql` or the rest. With `catalog: false`, this block is the whole
allowlist and neither the catalog nor the overlay applies.

### How layers merge

- Layers are applied in order: catalog, then overlay, then plugin configuration.
- Merge is by entry name and by field. A later layer changes only the fields it
  sets; a field it omits keeps the value from the earlier layer.
- A catalog entry can be enabled with just
  `{ "name": "python3", "enabled": true }`.
- A later layer that sets `path` clears the inherited `fallbacks` unless it also
  sets `fallbacks`, so a binary at a new path does not silently fall back to the
  catalog's old candidates.
- A new entry needs `name`, an absolute `path` and a valid `delivery`: `env`
  requires `envVar`; `file` allows `{{secret}}` in the entry `args` and in the
  caller's `argv`; `stdin` does not allow `{{secret}}` in `args`.
- `enabled` takes a boolean, or the text `"true"` / `"false"`.
- `aliases` names extra ways to call the entry; `python` resolves to `python3`.
- `args` is an argv template applied before the caller's `argv`:
  `[real, ...entry.args, ...callerArgv]`. For `file` delivery, `{{secret}}` in
  either list becomes the temp file path.

| Field | Meaning |
|---|---|
| `name` | What the agent writes in `program`, for example `gh`. |
| `path` | Absolute path the binary must resolve to. Required on a new entry. |
| `fallbacks` | Optional list of other absolute candidates, tried in order. |
| `aliases` | Optional other names; `python` maps to `python3` in the catalog. |
| `delivery` | `env` (variable), `file` (0600 temp file, deleted after the call) or `stdin`. |
| `envVar` | The variable name for `env` delivery, for example `GH_TOKEN`. |
| `args` | argv template prepended to every call. `{{secret}}` is the temp file path for `file` delivery only. |
| `docs` | One line describing how the program reads the secret. |
| `enabled` | Off keeps the entry visible and refuses the program. Boolean or `"true"` / `"false"`. |

### Path resolution

An entry resolves to the first candidate in `[path, ...fallbacks]` that exists,
is a regular executable, and whose `realpath` equals the candidate itself. A
symlink resolves to a different path and is refused; use the real binary path.
A missing binary, a non-executable file, a directory and a symlink are refused,
each with a reason that names the entry and the candidate. When a later layer
sets `path`, the earlier layer's `fallbacks` are not consulted unless the later
layer sets its own.

### Forbidden programs

The hard denylist lives in `config.json` (`forbiddenBasenames`) and applies to
the resolved binary name. These are refused even when an overlay or profile entry
names them, with a message that says they stay forbidden:

- shells: `sh`, `bash`, `dash`, `zsh`;
- trampolines: `env`, `xargs`, `find`, `awk`, `sed`, `busybox`;
- network transfer: `curl`, `wget`, `rclone`, `nc`, `ncat`, `netcat`, `socat`, `sshpass`;
- package managers: `npm`, `npx`, `pnpm`, `yarn`, `bun`, `corepack`.

Runtimes are no longer on the hard list: `python`, `python3` and `perl` were
removed, so a runtime is allowed only through an explicit entry. The catalog
keeps `node` enabled and `python3` disabled. Enabling `python3`, or adding
another interpreter, is an explicit widening of the boundary; read Limits first.

### What a refusal says

| Case | What the error gives you |
|---|---|
| catalog entry disabled | The overlay path and the minimal JSON to enable it (`{ "name": "python3", "enabled": true }`). |
| unknown program | The names currently allowed, a pointer to `exec.allowlist` and the overlay path, and the shape of a new entry. |
| forbidden binary | That the binary stays forbidden even if it is listed in the overlay. |
| invalid entry | The entry's problem: missing name, relative path, bad delivery or envVar, bad `args`, or `{{secret}}` where it is not legal. |
| broken overlay | The overlay error is appended and the other programs keep working. |

### Find the path on your machine

```bash
command -v gh
command -v git
realpath "$(command -v gh)"
```

Use the `realpath` output. For example, `/root/.local/bin/wrangler` is a symlink
to `/app/data/tools/cloudflare/wrangler`, which is why the catalog names the
latter. Windows users: this bundle targets POSIX hosts. The allowlist model
assumes absolute POSIX paths and a `spawn` without a shell.

### Recipes

| Goal | Call |
|---|---|
| GitHub API with a PAT | `program: "gh"`, `argv: ["api", "user"]`, `field: "password"` |
| Clone or fetch a private repo | `program: "git"`, `argv: ["clone", "https://github.com/owner/repo"]`; see the git note below |
| Postgres | `program: "psql"`, `argv: ["-h", "host", "-U", "user", "-d", "db", "-c", "select 1"]` |
| SSH with a key stored in the vault | `program: "ssh"`, `field: "field"`, `fieldName: "private key"`, `argv: ["user@host", "uptime"]` |
| Python script | `program: "python3"` (or alias `python`), `argv: ["/tmp/script.py"]`, read `SECRET_VALUE` inside the script. Enable the catalog entry in the overlay first. |
| Node script | `program: "node"`, `argv: ["script.mjs"]`, read `SECRET_VALUE` inside the script |
| Wrangler | `program: "wrangler"`, `argv: ["whoami"]`, `item: "cloudflare-api-token-sangablol"`, `field: "password"` |
| OpenSSL with a key in the vault | `program: "openssl"`, `field: "field"`, `fieldName: "private key"`, `argv: ["pkey", "-in", "{{secret}}", "-noout", "-pubout"]` |
| Send the output to a file | add `outFile: "/tmp/kara/who.txt"` to any call |
| Body from a file | `argv: ["issue", "comment", "22", "--body-file", "{{file:body}}"]`, `files: {"body": "/tmp/kara/comment.md"}` |
| Fresh working directory | `cwd: "/tmp/kara/clone"`, `createCwd: true` |

The `ssh` entry prepends `-i {{secret}} -o IdentitiesOnly=yes` to your `argv`.
Put any extra ssh options first, then the destination and the command, for
example `["-p", "2222", "user@host", "uptime"]`. Do not pass `-i` yourself; the
key is written to a 0600 temp file for the call and deleted afterwards.

`python3`, `wrangler` and `openssl` are disabled in the catalog and enabled
through the overlay in this container. Python code receives the secret as
`SECRET_VALUE`; the `argv` is a script path or `-c` with code, never the secret
itself. `openssl` uses file delivery: `{{secret}}` in the caller's `argv`
becomes the 0600 key file path, so the key does not enter argv or the
environment.

`wrangler` is a wrapper at `/app/data/tools/cloudflare/wrangler`. It maps
`SECRET_VALUE` to `CLOUDFLARE_API_TOKEN`, sets `CLOUDFLARE_ACCOUNT_ID` from
`context.json`, disables wrangler metrics and runs the pinned CLI. `--list-workers`
is a local read-only extension, not an upstream command. The Cloudflare token is
a broad account token; use it only for the Cloudflare command the user asked for.

The `git` catalog entry is legacy and unchanged in 0.4.0: it sets `GIT_ASKPASS`
to the field value, and Git treats `GIT_ASKPASS` as an executable path to run for
a password, not as a token variable. It is not a token-delivery recipe. In this
container Git authenticates through the configured credential helper
`/root/.local/bin/git-askpass.sh`, which reads the vault directly, so `git clone`
and `git fetch` work through that helper. Use `gh` for GitHub API work and the
existing helper for clone and push.

## Files and a working directory

Three doors, and every one of them is a write for the mode gate: a session below
`sandboxMode` refuses them before the command is classified.

### `outFile`: the output goes to a file

```json
{
  "item": "github-pat-kara", "program": "gh",
  "argv": ["api", "user", "--jq", ".login"],
  "outFile": "/tmp/kara/who.txt"
}
```

The stdout is redacted exactly as it would be in the conversation, then written to
an absolute path, created 0600 and never through a symlink. The answer carries
`outFile: {path, bytes, sha256}`, `stdout: null` and a 2048-character `stdoutHead`;
`stderr` still comes back whole. A leftover representation of the value refuses the
call and nothing is written. Binary output is refused too: the redactor works on
text, and writing raw bytes would bypass it.

### `files`: a file behind a flag

```json
{
  "item": "github-pat-kara", "program": "gh",
  "argv": ["issue", "comment", "22", "--body-file", "{{file:body}}"],
  "files": { "body": "/tmp/kara/comment.md" }
}
```

`{{file:body}}` becomes the absolute path and the program reads the file. With
`{"path": "...", "mode": "content"}` the content becomes one argument instead, which
is how a command without a file flag receives a body, a patch or a statement.
Placeholders work embedded (`"--pathspec-from-file={{file:p}}"`), and several files go
in one call, one flag each.

Refused before the vault is read: a placeholder nobody declared, a file nothing uses,
a relative path, a missing file, a NUL byte, invalid UTF-8, and a content file over
100000 bytes. Content that carries a representation of the value is refused before the
program runs, because it would put the value in argv.

### `files` from a JSON file

`files` also takes the absolute path of a JSON file that holds the map:

```json
{ "body": "/tmp/kara/comment.md", "sql": { "path": "/tmp/kara/q.sql", "mode": "content" } }
```

The tool reads it (64 KiB ceiling), and the answer reports `filesSource`. A string that
starts with `{` or `[` is the map itself, not a path.

### `createCwd`: a working directory that does not exist yet

```json
{
  "item": "github-pat-kara", "program": "git",
  "argv": ["clone", "--depth", "1", "https://github.com/o/r", "."],
  "cwd": "/tmp/kara/clone", "createCwd": true
}
```

The directory and its parents are created 0700, after the mode gate and before the
vault is read. An existing directory is left alone, and the answer says
`cwdCreated: true` only when it was created.

## Reads in a restricted session

`secret_exec` requires `sandboxMode` because the program it runs could do anything. That
is true of `gh pr merge` and false of `gh pr view`, so the check now happens after the
command is known:

- a session at `sandboxMode` runs anything;
- a narrower session runs only a command classified as a read, and refuses everything else
  with the reason it was refused;
- `outFile` and `createCwd` are filesystem writes, so a narrower session refuses them
  before the classifier is asked, whatever the command does;
- `allowReads: false` restores the old rule, where the mode alone decides.

A read never changes state, so allowing it does not weaken the session it runs in. The
classifier is positive recognition, not a denylist: a command it does not recognise is a
write. Adding a new `gh` subcommand upstream therefore fails closed until it is listed.

| Program | Recognised as a read |
|---|---|
| `gh` | `pr view`, `pr list`, `pr diff`, `pr checks`, `issue view`, `issue list`, `run view`, `run list`, `release view`, `repo view`, `search`, `auth status`, `config get`, and `api` only with a GET, no body field, and no flag outside the ones known to leave the body empty |
| `git` | `log`, `show`, `status`, `diff`, `rev-parse`, `cat-file`, `ls-remote`, `ls-files`, `blame`, `shortlog`, `rev-list`, `merge-base`, `describe`, plus `branch`, `tag`, `remote` and `config` in their listing or `--get` form |
| `psql` | `--list`, or one `-c` whose statement starts with `select`, `show`, `explain`, `values`, `table` or `with`, has no second statement and no write keyword |
| `ssh`, `node`, `python3` | never. One is a remote shell, the other two are arbitrary code |
| `wrangler`, `openssl`, custom entries | never. The classifier only has grammars for `gh`, `git` and `psql`; anything else is a write |

The result carries `readOnly: true` when a narrower session allowed it, so a caller can
tell which mode it ran under.

## Other settings

| Field | Default | Meaning |
|---|---|---|
| `accessMode` | `auto` | Vault write access, same meaning as the vault plugin. Reads work in all three. |
| `sandboxMode` | `danger-full-access` | The session mode `secret_exec` requires for a command that is not a read. |
| `allowReads` | `true` | In a narrower session, still run a command classified as a read. Off requires `sandboxMode` for every call. |
| `catalog` | `true` | Use the built-in catalog and the overlay. Off is closed mode: only the plugin `allowlist` entries apply, and the catalog and overlay are ignored. |
| `allowlistOverlay` | `true` | Read the agent overlay at `$DSH_HOME/vault-secrets/allowlist.json` on every call. Off ignores it. |
| `allowlistFile` | empty | Overlay path. Empty means `$DSH_HOME/vault-secrets/allowlist.json`; a relative path is reported as an overlay problem. |
| `maxOutputBytes` | `524288` | Cap on captured stdout and stderr, each, before truncation. Default from `config.json` (`limits.maxOutputBytes`). |
| `maxFileBytes` | `4194304` | Cap on captured stdout when `outFile` is set: the file is not read back into the context. Default from `config.json` (`limits.maxFileBytes`). |
| `revealGate` / `revealAction` | `true` / `deny` | What a direct reveal gets: `deny`, `ask` or `warn`. |
| `rotation` / `rotationMaxAgeDays` | on / 180 | Rotation reminders from vault data only. No provider API is ever called. |
| `skill` | `true` | Publish the bundled skill. |

## What is redacted, and what is not

Redacted: the program's stdout and stderr, in every representation listed above.

Not redacted: the nested reveal's execution-local value, which the tool registry
keeps next to the withheld content. No public tool API lets a plugin set that
field, so the bundle relies on the vault plugin's log sweep (`sweepMode`) to
erase it from session files. **Turn `sweepMode` on in the vault plugin.**

## Limits

- The value passes through the DSH process memory for one call. It never reaches
  the agent's context, but it does exist in that process while the child runs.
- Any allowlisted program can read the secret it is given. That is the point of
  the allowlist, and the reason it is short.
- **Runtime entries are the widest part of the allowlist.** `node` and `python3`
  run arbitrary code with the secret in `SECRET_VALUE`; that code can use the
  network, read files as the process user, or start other processes. Enabling
  `python3`, adding `perl` or another interpreter, and even the enabled `node`
  entry turn the boundary from a specific CLI verb into "whatever the code
  does". Keep runtime use to scripts the task needs, and prefer a specific
  program entry when one exists. The catalog keeps `python3` disabled; the live
  overlay enables `python3`, `wrangler` and `openssl` for this container.
- `wrangler` runs with a broad Cloudflare account token. The wrapper maps
  `SECRET_VALUE` to `CLOUDFLARE_API_TOKEN` and does not print the environment or
  write the token to disk, but the token's permissions are the command's
  permissions. `openssl` receives the key as a 0600 temp file whose path appears
  in argv, not in the environment; the temp directory is removed after the call.
- **The overlay is agent-editable.** That is deliberate: an agent that needs a
  program can add it and report the change instead of stopping to ask. It is a
  reviewable record and takes effect on the next call; it is not a sandbox
  against the agent itself. Shells, trampolines, network transfer tools and
  package managers stay forbidden even from the overlay.
- Under `accessMode: ask`, a nested reveal has no approval channel to answer.
  Use `auto` if you want injection in an `ask` deployment.
- The skill forbids `bitwarden_reveal`; the gate is what enforces it. Neither
  replaces a careful operator.
- A failure inside the tool registry arrives as the batch layer's own wording,
  "Tool batch execution failed", with the real reason in `cause`. The tool
  unpacks that chain, so a refusal names what happened instead of the wrapper.
- A `cwd` that is not an existing directory is refused before anything is
  spawned and before the vault is read, as
  `the working directory does not exist: <path>`. A failed `chdir` reaches
  `spawn` as `ENOENT` naming the program, which reads as a missing binary, so
  the directory is checked first and `ENOENT` stays for a program that is really
  absent.
- A vault refusal is one English sentence that quotes the vault's own text and
  names the next step, whichever shape it arrives in: a failed outcome, a value
  that is not JSON, or a JSON body with `ok: false`.
- `outFile` writes text only. Binary output is refused instead of being written
  raw, because the redactor works on text and raw bytes would bypass it.
- A file in `mode: "content"` becomes an argument, so it is visible in the process
  table for as long as the program runs. `mode: "path"` is the default for exactly
  that reason.
- The JSON map that `files` may point at is read once, capped at 64 KiB, and cannot
  point at another JSON map.
- The immutable ceilings live in `config.json`: `maxOutputBytes` 524288,
  `maxFileBytes` 4194304, `headChars` 2048, `fileContentBytes` 100000,
  `filesMapBytes` 65536, `argvElementChars` 8192, `argvElementBytes` 131072 and
  `overlayBytes` 65536. `timeouts` holds default 60000 ms, minimum 1000 ms and
  maximum 600000 ms for `timeoutMs`. An argv element over either limit is
  refused before the vault is read.

## Develop

```bash
git clone https://github.com/<your-github-user>/dsh-vault-secrets
cd dsh-vault-secrets
npm ci
npm test
```

`npm test` runs on Node 24 or newer, with no vault and no network. It builds
`dist/` first (`pretest`), typechecks the tests and then runs
`node --test test/*.test.ts` with Node's type stripping. The integration tests
boot a real tool registry with a fake reveal and run a real child process. They
assert what the agent reads (`result.content`), not only the raw value, because a
tool that returns the right value and renders the wrong text looks exactly like
success.

The source is TypeScript under `src/`; `npm run build` compiles it with
`tsc -p config/tsconfig.build.json` into `dist/`. `dist/` is committed on purpose:
profile pins consume `github:...#v<version>`, and a GitHub tag install does not run
build scripts without `allowBuilds`. Run `npm run build` after editing `src/` and
commit the updated `dist/`; CI runs `git diff --exit-code -- dist` and checks that
no `dist` file is untracked. `config.json` holds only immutable values (`limits`,
`timeouts`, `baseEnvKeys`, `forbiddenBasenames`, `programs` catalog);
`src/config-loader.ts` is its single validated loader and exports `tunables`,
while `src/config.ts` is the user-managed Schemastery `Config` schema. Never read
`config.json` anywhere else.

This plugin is Host-only: it ships no browser client, no `dist/client.js`, no
`exports["./client"]` and no `dsh.client`. There is no Plugins settings page;
configuration is the profile patch (`config.allowlist`, other settings) and the
overlay file.

Standards checks before a release:

```bash
node /root/.dsh/skills/dsh-plugin-standards/scripts/audit-plugin.mjs /app/data/projects/dsh-vault-secrets
node /root/.dsh/skills/dsh-plugin-standards/scripts/check-plugin.mjs /app/data/projects/dsh-vault-secrets
node /root/.dsh/skills/coding-standards/scripts/agents-index.mjs /app/data/projects/dsh-vault-secrets --write --recursive
node /root/.dsh/skills/coding-standards/scripts/agents-index.mjs /app/data/projects/dsh-vault-secrets --check --recursive
```

`check-plugin.mjs` skips the form-schema, client-bundle and scaffold checks
because the package declares no client; the audit and the generated folder
`AGENTS.md` indexes are the checks that apply. Every named function needs a
one-sentence leading comment. Releases are tagged: `git tag -a vX.Y.Z`, pushed,
and pinned in the profile as `github:<owner>/dsh-vault-secrets#vX.Y.Z`.

## License

MIT. See [LICENSE](LICENSE).
