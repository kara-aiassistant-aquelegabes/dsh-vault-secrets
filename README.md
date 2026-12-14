# dsh-vault-secrets

Give a DSH agent a credential without letting it read one. The agent asks for a
vault field, this bundle hands the value to a child process, and what comes back
is the program's output with every representation of the secret replaced. The
value never reaches the conversation, never goes into argv, and never lands on
disk.

Works with any Bitwarden-compatible server through the `dsh-vaultwarden` plugin.

## What you get

| Piece | What it does |
|---|---|
| `secret_exec` tool | The only thing that reads a vault field. Runs an allowlisted program with the secret in a closed environment and returns the output redacted. |
| `vault-secrets` skill | Teaches the agent the contract: recipes per program, what each failure means, when to warn about rotation. |
| Reveal gate | Refuses a `bitwarden_reveal` the agent calls on its own, so the value cannot be pasted into a chat. |

## How it works

```
agent -> secret_exec(item, field, program, argv)
           |
           +-> bitwarden_reveal   (internal call, model-facing content withheld)
           +-> allowlist check    (absolute path, real binary, no shell)
           +-> spawn(argv, env)   (shell: false, closed environment)
           +-> redact stdout/stderr in every encoding
           +-> JSON result: exitCode, stdout, stderr, redactions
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

- DSH with the `@deepseek-ai/dsh-tools` registry (Node 22 or newer).
- `dsh-vaultwarden` installed and connected to a vault, because the bundle
  dispatches its `bitwarden_reveal` tool.
- A session running the `danger-full-access` sandbox mode if you want to use
  `secret_exec`. A narrower mode loses the secret to argv or a temp file, so the
  tool refuses instead.

## Install

1. Install the vault plugin and point it at your server:

   ```bash
   cd ~/.dsh/profiles/web
   pnpm add dsh-vaultwarden
   ```

   Open the Plugins page, fill in `serverUrl`, `email` and the master password,
   and confirm the vault unlocks.

2. Add this bundle:

   ```bash
   cd ~/.dsh/profiles/web
   pnpm add github:<your-github-user>/dsh-vault-secrets#v0.1.5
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
   grep -c "coerceArgv" ~/.dsh/profiles/web/node_modules/@kara/dsh-vault-secrets/lib/tools/secret-exec.js
   ```

   The first line shows the process and its start time; the second answers `3`
   when v0.1.5 is the installed copy.

## Configure the allowlist

The allowlist is the boundary between injection and exfiltration. With a secret
in the environment, any program that speaks the network is an upload tool. So the
list is closed and every entry names the exact binary.

Open **Plugins → vault-secrets → allowlist**. Each entry has:

| Field | Meaning |
|---|---|
| `name` | What the agent writes in `program`, for example `gh`. |
| `path` | The absolute path the binary must resolve to. A symlink pointing elsewhere is refused. |
| `delivery` | `env` (variable), `file` (0600 temp file, deleted after the call) or `stdin`. |
| `envVar` | The variable name for `env` delivery, for example `GH_TOKEN`. |
| `args` | argv template prepended to every call. `{{secret}}` becomes the temp file path for `file` delivery. |
| `enabled` | Off keeps the entry visible and refuses the program. |

Example entry for the GitHub CLI:

```yaml
- name: gh
  path: /usr/local/bin/gh
  delivery: env
  envVar: GH_TOKEN
  args: []
  docs: gh reads GH_TOKEN from the environment
```

Leave the list empty to keep the built-in one (`gh`, `git`, `ssh`, `psql`,
`node`). Fill it and it replaces the built-in list whole, so list every program
you still want.

**Declare the list explicitly in production.** The built-in entries are examples
pinned to common Linux paths (`/usr/bin/gh`, `/usr/bin/git`, `/usr/local/bin/node`).
A host where `gh` came from a local install, a package manager prefix or a shell
profile will not match them, and the tool refuses with `"gh" is not usable: not
installed in this container` even though `command -v gh` finds it. Check each
path with `command -v` and write the whole list in the profile patch:

```yaml
- id: vault-secrets
  name: "@kara/dsh-vault-secrets"
  config:
    allowlist:
      - name: gh
        path: /root/.local/bin/gh      # whatever `command -v gh` prints
        delivery: env
        envVar: GH_TOKEN
        args: []
      - name: git
        path: /usr/bin/git
        delivery: env
        envVar: GIT_ASKPASS
        args: []
      - name: node
        path: /usr/local/bin/node
        delivery: env
        envVar: SECRET_VALUE
        args: []
```

List every program you want: writing the block replaces the built-in list
whole.

Some paths are refused even when you add them by hand: `sh`, `bash`, `env`,
`xargs`, `awk`, `sed`, `perl`, `python`, `nc`, `socat`, `curl`, `wget`, `rclone`
and the package managers. A relative path, a missing binary, a non-executable
file and a symlink whose real target differs from the configured path are refused
too, each with a message that says why.

### Find the path on your machine

```bash
command -v gh
command -v git
```

Windows users: this bundle targets POSIX hosts. The allowlist model assumes
absolute POSIX paths and a `spawn` without a shell.

### Recipes

| Goal | Call |
|---|---|
| GitHub API with a PAT | `program: "gh"`, `argv: ["api", "user"]`, `field: "password"` |
| Clone a private repo | `program: "git"`, `argv: ["clone", "https://github.com/owner/repo"]` with `GH_TOKEN` in the environment |
| Postgres | `program: "psql"`, `argv: ["-h", "host", "-U", "user", "-d", "db", "-c", "select 1"]` |
| SSH with a key stored in the vault | `program: "ssh"`, `field: "field"`, `fieldName: "private key"`, `argv: ["user@host", "uptime"]` |

## Reads in a restricted session

`secret_exec` requires `sandboxMode` because the program it runs could do anything. That
is true of `gh pr merge` and false of `gh pr view`, so the check now happens after the
command is known:

- a session at `sandboxMode` runs anything;
- a narrower session runs only a command classified as a read, and refuses everything else
  with the reason it was refused;
- `allowReads: false` restores the old rule, where the mode alone decides.

A read never changes state, so allowing it does not weaken the session it runs in. The
classifier is positive recognition, not a denylist: a command it does not recognise is a
write. Adding a new `gh` subcommand upstream therefore fails closed until it is listed.

| Program | Recognised as a read |
|---|---|
| `gh` | `pr view`, `pr list`, `pr diff`, `pr checks`, `issue view`, `issue list`, `run view`, `run list`, `release view`, `repo view`, `search`, `auth status`, `config get`, and `api` only with a GET, no body field, and no flag outside the ones known to leave the body empty |
| `git` | `log`, `show`, `status`, `diff`, `rev-parse`, `cat-file`, `ls-remote`, `ls-files`, `blame`, `shortlog`, `rev-list`, `merge-base`, `describe`, plus `branch`, `tag`, `remote` and `config` in their listing or `--get` form |
| `psql` | `--list`, or one `-c` whose statement starts with `select`, `show`, `explain`, `values`, `table` or `with`, has no second statement and no write keyword |
| `ssh`, `node` | never. One is a remote shell, the other is arbitrary code |

The result carries `readOnly: true` when a narrower session allowed it, so a caller can
tell which mode it ran under.

## Other settings

| Field | Default | Meaning |
|---|---|---|
| `accessMode` | `auto` | Vault write access, same meaning as the vault plugin. Reads work in all three. |
| `sandboxMode` | `danger-full-access` | The session mode `secret_exec` requires for a command that is not a read. |
| `allowReads` | `true` | In a narrower session, still run a command classified as a read. Off requires `sandboxMode` for every call. |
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

## Develop

```bash
git clone https://github.com/<your-github-user>/dsh-vault-secrets
cd dsh-vault-secrets
npm test
```

`npm test` runs on Node 22+, with no vault and no network. The integration tests
boot a real tool registry with a fake reveal and run a real child process. They
assert what the agent reads (`result.content`), not only the raw value, because a
tool that returns the right value and renders the wrong text looks exactly like
success.

Releases are tagged: `git tag -a vX.Y.Z`, pushed, and pinned in the profile as
`github:<owner>/dsh-vault-secrets#vX.Y.Z`.

## License

MIT. See [LICENSE](LICENSE).
