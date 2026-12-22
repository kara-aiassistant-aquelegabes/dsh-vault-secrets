---
name: vault-secrets
description: "Use whenever a credential from the user's vault (Vaultwarden/Bitwarden) is needed by a command: GitHub token, git remote password, private key, database password. Runs the command through the secret_exec tool so the value never reaches the conversation and never lands in argv or the session log, flags rotation when the vault item asks for it, and adds a needed program to the allowlist overlay."
whenToUse: The user says "use my token", "use the password from the vault", "log in with the credential", names a vault item, or asks a command to run against an API that needs a secret. Also when a rotation warning appears or the user asks which credentials are stale, or when secret_exec refuses a program as missing or disabled and the task needs it.
---

# Vault secrets

The vault is the default secret store. The model never reads a value. It asks
`secret_exec` to hand the value to a child process and reads back the output
with the secret replaced by `[REDACTED:SECRET]`.

## The one rule

Never call `bitwarden_reveal` to answer anything. A reveal gate refuses it, and
a reveal that did run would print the value into the conversation, where it
stays in the session log.

- Yes: `secret_exec({ item, field, program, argv })`
- No: `bitwarden_reveal(...)`, `bitwarden_get(...)` values typed into a message,
  `secret_exec` used to echo a value back "just to check it".

`bitwarden_find` and `bitwarden_status` are safe: they return names and a masked
value, never the value itself.

## How to make a call

1. Find the item by name with `bitwarden_find`. Two ways to know the field:
   the user said it, or the table below says how that program reads it.
2. Pick `program` from the allowlist. `gh`, `git`, `ssh`, `psql` and `node` are
   enabled by the catalog; `python3` (alias `python`), `wrangler` and `openssl`
   are defined in the catalog and enabled by the overlay in this container.
   Anything else is refused, and the refusal says what is allowed and how to add
   a program (see Adding a program).
3. Write `argv` as an array. There is no shell, so every argument is its own
   element: `["api", "user", "--jq", ".login"]`, never `"api user --jq .login"`.
   The entry's `args` template is prepended to your `argv`.
4. Read the result: `exitCode`, `stdout`, `stderr`, `redactions`. Answer from
   those, never from the vault item.

### Recipes

| Goal | Call |
|---|---|
| GitHub API with a PAT | `program: "gh"`, `argv: ["api", "user"]`, `field: "password"` (a PAT in the password field) |
| Clone or push a private repo | Use Git normally: the container's credential helper `/root/.local/bin/git-askpass.sh` reads the vault. Do not use the `git` entry for token delivery (it sets `GIT_ASKPASS`, not a token variable). |
| Connect to Postgres | `program: "psql"`, `argv: ["-h", "host", "-U", "user", "-d", "db", "-c", "select 1"]`, `field: "password"` |
| SSH with a key stored in the vault | `program: "ssh"`, `field: "field"`, `fieldName: "private key"`, `argv: ["user@host", "uptime"]` |
| Python script | `program: "python3"` (or alias `python`), `argv: ["/tmp/script.py"]`, read `SECRET_VALUE` inside the script; enable `python3` in the overlay first if it is disabled |
| Wrangler | `program: "wrangler"`, `argv: ["whoami"]`, `item: "cloudflare-api-token-sangablol"`, `field: "password"` |
| OpenSSL with a key in the vault | `program: "openssl"`, `field: "field"`, `fieldName: "private key"`, `argv: ["pkey", "-in", "{{secret}}", "-noout", "-pubout"]` |
| Local script | `program: "node"`, `argv: ["script.mjs"]`, read `SECRET_VALUE` inside the script |
| Send the output to a file | add `outFile: "/tmp/out.txt"`; the answer carries `outFile` (path, bytes, sha256) and `stdoutHead` instead of `stdout` |
| Body from a file | `argv: ["issue", "comment", "22", "--body-file", "{{file:body}}"]` with `files: {"body": "/tmp/body.md"}` |
| Map in a JSON file | `files: "/tmp/files.json"`, reported back as `filesSource` |
| Fresh working directory | `cwd: "/tmp/clone"`, `createCwd: true` |

`env` adds variables the program needs (a region, an endpoint); the secret is
added by the tool, never by the caller. The variable that receives the secret is
the entry's `envVar` (`GH_TOKEN`, `PGPASSWORD`, `SECRET_VALUE`).

Notes on the recipes:

- **`ssh`**: the catalog entry prepends
  `["-i", "{{secret}}", "-o", "IdentitiesOnly=yes"]` to your `argv`. Put any
  extra ssh options first, then the destination and the command, for example
  `["-p", "2222", "user@host", "uptime"]`. Do not pass `-i` yourself; the private
  key is a 0600 temp file for the call and is deleted afterwards.
- **`python3`**: receives the secret as `SECRET_VALUE`. `argv` is a script path
  or `-c` with code that reads `os.environ["SECRET_VALUE"]`; never put the secret
  in argv. Python code can use the network, so enabling or adding `python3` is a
  deliberate widening (see Boundaries).
- **`wrangler`**: the wrapper maps `SECRET_VALUE` to `CLOUDFLARE_API_TOKEN`, sets
  `CLOUDFLARE_ACCOUNT_ID` from `context.json`, disables wrangler metrics and runs
  the pinned CLI. `--list-workers` is a local read-only extension, not upstream.
  The token is a broad account token: run only the Cloudflare command the user
  asked for. Never use `wrangler login`, `npx wrangler` or the token directly.
- **`openssl`**: file delivery substitutes the 0600 key file path for
  `{{secret}}` in your `argv`; the key never enters argv or the environment.
  Examples: `["pkey", "-in", "{{secret}}", "-noout", "-pubout"]` for the public
  key, or `["rsa", "-in", "{{secret}}", "-noout", "-modulus"]` for the modulus.
  The temp directory is removed after the call.
- **`git`**: the catalog entry is legacy and unchanged in 0.4.0. It sets
  `GIT_ASKPASS` to the field value, and Git treats `GIT_ASKPASS` as an executable
  path to run for a password, not as a token variable. It is not a token-delivery
  recipe. In this container Git authenticates through the configured credential
  helper `/root/.local/bin/git-askpass.sh`, which reads the vault directly; use
  `gh` for GitHub API work and the existing helper for clone and push.

## Adding a program

When `secret_exec` refuses a program as not in the allowlist or as a disabled
catalog entry, you can add it yourself in the agent overlay and report the
change. This plugin has no settings page; configuration is the profile patch and
the overlay.

The overlay is `$DSH_HOME/vault-secrets/allowlist.json`, in this container
`/root/.dsh/vault-secrets/allowlist.json`. The operator can point
`allowlistFile` at another path; the refusal names the active path. The file is
read on every call, so an edit applies to the next call without a restart. The
shape is:

```json
{
  "programs": [
    { "name": "python3", "enabled": true },
    { "name": "wrangler", "enabled": true },
    { "name": "openssl", "enabled": true }
  ]
}
```

- **Enable a catalog entry** with `{ "name": "<entry>", "enabled": true }`.
  The catalog defines `gh`, `git`, `ssh`, `psql` and `node` as enabled, and
  `python3` (alias `python`), `wrangler` and `openssl` as disabled. The overlay
  above is the deployment for this container. The refusal for a disabled entry
  gives the minimal JSON to add.
- **Add a new program** with a full entry:

  ```json
  {
    "programs": [
      {
        "name": "jq",
        "path": "/usr/bin/jq",
        "delivery": "env",
        "envVar": "SECRET_VALUE",
        "docs": "jq filter for a response that carries the secret"
      }
    ]
  }
  ```

  `name`, an absolute `path` and a valid `delivery` are required. `env` needs
  `envVar`; `file` allows `{{secret}}` in the entry `args` and in your `argv`;
  `stdin` does not allow `{{secret}}` in `args`. `fallbacks`, `aliases`, `args`,
  `docs` and `enabled` are optional. A later layer that sets `path` clears the
  inherited `fallbacks` unless it also sets `fallbacks`. `enabled` accepts a
  boolean or the text `"true"` / `"false"`.
- **Use a real path.** `path` and each fallback must be a regular executable
  whose `realpath` equals the candidate; a symlink is refused. Check with
  `command -v <program>` and `realpath "$(command -v <program>)"`. The catalog
  names `/app/data/tools/cloudflare/wrangler`, not the symlink
  `/root/.local/bin/wrangler`, for that reason.
- **Edit carefully.** Read the overlay before writing it and keep existing
  entries. A malformed overlay or an invalid entry is reported without breaking
  the other programs, but the entry you wanted stays refused. The file is capped
  at 64 KiB.
- **You may enable or add a program without asking first** when the user's task
  needs that program for a credential command. In the same reply, tell the user
  what you enabled or added (name, path, delivery and why) and repeat any
  refusal that remains. If the program is not clearly needed for the task, ask
  first.
- **Never add a forbidden binary**: `sh`, `bash`, `dash`, `zsh`, `env`, `xargs`,
  `find`, `awk`, `sed`, `busybox`, `curl`, `wget`, `rclone`, `nc`, `ncat`,
  `netcat`, `socat`, `sshpass`, `npm`, `npx`, `pnpm`, `yarn`, `bun` or
  `corepack`. The refusal says it stays forbidden even in the overlay; do not
  try to work around it.
- **Runtimes are a deliberate widening.** `node` and `python3` run code that can
  read `SECRET_VALUE` and use the network. Enable or add a runtime only when the
  task actually needs a script, prefer a specific CLI entry, and say so when you
  report the change.
- **Closed modes are the operator's call.** If the profile sets `catalog: false`
  or `allowlistOverlay: false`, the overlay does not apply and only
  `config.allowlist` in `cordis.patch.yml` can change the list. Tell the user
  that instead of editing the overlay, and never claim a settings page exists.

## Files and a working directory

`outFile` sends the redacted stdout to an absolute path and returns `outFile`
(path, bytes, sha256), a 2048-character `stdoutHead` and `stdout: null`. `files`
maps a name to a file, referenced from argv as `{{file:<name>}}`: a plain string
hands the program the path, `{"path": ..., "mode": "content"}` puts the content in
the argument, and the map itself may be the absolute path of a JSON file.
`createCwd` creates a missing `cwd`, recursively and 0700.

All three are writes: a session below `sandboxMode` refuses them. A content file
that carries a representation of the value is refused before the program runs.
`outFile` writes text only, and the refusal for binary output is not a bug.

## How the value travels

The tool reads the field through the vault plugin in memory, puts it in the
child's environment (or a 0600 temp file, or stdin, per the allowlist entry),
runs the program, then replaces the value and its base64 / URL-encoded / hex /
JSON-escaped forms in stdout and stderr before returning. The entry's `args`
template is applied before your `argv`; for `file` delivery, `{{secret}}` in
either list becomes the temp file path and the directory is removed after the
call. The reveal that produced the value is logged as redacted content, so the
session log does not hold it either. The environment is closed: only `HOME`,
`PATH`, `LANG`, `LC_ALL`, `TZ` and what the call names are passed, never the whole
DSH environment.

If the redactor finds a leftover representation, the tool refuses the output
instead of returning it. That is a bug; report it, do not retry with another
encoding.

## When it fails

| Failure | What to do |
|---|---|
| `item is required` or the vault says no such item | Ask the user for the item name. Never guess a similar name. |
| Two or more items share the name | List the candidates to the user and ask which one. |
| `the field "x" is empty` | Ask which field holds the value; do not try every field. |
| `not in the allowlist` | Read the allowed names and the overlay path in the error. If the program is legitimate and the task needs it, add it to the overlay (see Adding a program) and report the change. If it is forbidden, stop and say it stays forbidden. If the profile uses closed mode, only the operator can add it in `cordis.patch.yml`. |
| program disabled | A catalog entry is off. Enable it in the overlay with `{ "name": "<entry>", "enabled": true }` and report; the refusal names the overlay path and the minimal JSON. If the profile disabled it, the profile wins; tell the user. |
| forbidden binary (`stays forbidden`) | Stop. Shells, trampolines, network transfer tools and package managers stay forbidden even if listed in the overlay; do not try to bypass it. Use an allowlisted program that does the job or tell the user. |
| invalid entry, invalid overlay JSON, relative `allowlistFile` | Fix the entry in the overlay (or tell the operator the profile setting is wrong). The error names the problem; other programs keep working. |
| `not usable: not installed`, not executable, symlink or realpath mismatch | The path is missing, not a regular executable, or a symlink. Check `command -v` and `realpath` and add the real path or a fallback. Do not install anything unless the user asked. |
| `secret_exec needs a ... session` | The command is not a classified read (or the call writes files) and the session is narrower than `sandboxMode`. A read such as `gh pr view` still runs in any session; offer a wider preset for anything else. |
| a `files` refusal (missing file, unused name, unknown placeholder) | Fix the map or the argv; nothing ran and the vault was not read. Never work around it by pasting the content into argv. |
| `outFile may not be a symlink`, `the directory for outFile does not exist` | Name a plain file in an existing directory. The tool never creates directories for `outFile`. |
| `the program output is not UTF-8 text` | `outFile` writes text only. Drop `outFile` or use another tool for binary output. |
| `createCwd needs` or `the working directory could not be created` | Pass an absolute `cwd`; say why it could not be created and stop. |
| `timedOut` | The program hung; report the command and the timeout, do not raise the limit without being asked. |
| Vault is locked or `readonly` | Injection still works in readonly (it is a read). A write, such as creating an item, needs `ask` or `auto`. |

Never retry a rejected call with a different item. A wrong item is a wrong
credential, and using it is worse than stopping.

## Rotation

No provider API is ever called. The signals come from the vault alone:

- **`rotation_due`** custom field, any non-empty value: the item is due now.
- **`rotation_days`** custom field, or the default age (180 days): an item whose
  password revision or modification is older than that is due.
- Reuse: the same password on two entries.

When a signal appears, say one line: which item, and why ("`github-pat-kara`:
password last changed 210 days ago, limit 180"). Then stop. Do not rotate, do not
open a page, do not suggest an API.

## Writes to the vault

Only when the user asks. `accessMode` gates it (see the vault plugin). Creating
an item takes the same care as any other write: confirm the name with the user
first, then write, then read it back with `bitwarden_get` and check that the
value is masked.

## Boundaries

- The value passes through the DSH process memory. It never reaches the model's
  context, and it does not land on disk unredacted as output; for `file`
  delivery it exists briefly in a 0600 temp file that is deleted after the call.
  The process does hold it for one call.
- Any allowlisted program can read the secret it is given. The allowlist is the
  boundary between injection and exfiltration; do not ask for `curl`, `wget`,
  `rclone`, a shell, a trampoline or a package manager to be added.
- Runtimes (`node`, `python3`, `perl`) are an explicit widening: the code they
  run can read `SECRET_VALUE` and use the network. Prefer a specific CLI entry
  and report every runtime you enable.
- The overlay is agent-editable by design. Every program you add or enable is a
  credential-exposure decision; report it to the user in the same reply.
- `wrangler` runs with a broad Cloudflare account token; use it only for the
  Cloudflare command the user asked for.
- If a declared program is not installed (`psql` here, `ssh` elsewhere), a call
  fails cleanly. Do not work around that with a shell.
