---
name: vault-secrets
description: Use whenever a credential from the user's vault (Vaultwarden/Bitwarden) is needed by a command: GitHub token, git remote password, private key, database password. Runs the command through the secret_exec tool so the value never reaches the conversation and never lands in argv or the session log, and flags rotation when the vault item asks for it.
whenToUse: The user says "use my token", "use the password from the vault", "log in with the credential", names a vault item, or asks a command to run against an API that needs a secret. Also when a rotation warning appears or the user asks which credentials are stale.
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
   the user said it, or the skill table below says how that program reads it.
2. Pick `program` from the allowlist. Anything else is refused, and the refusal
   says how to add it.
3. Write `argv` as an array. There is no shell, so every argument is its own
   element: `["api", "user", "--jq", ".login"]`, never `"api user --jq .login"`.
4. Read the result: `exitCode`, `stdout`, `stderr`, `redactions`. Answer from
   those, never from the vault item.

### Recipes

| Goal | Call |
|---|---|
| GitHub API with a PAT | `program: "gh"`, `argv: ["api", "user"]`, `field: "password"` (a PAT in the password field) |
| Clone or fetch a private repo | `program: "git"`, `argv: ["clone", "https://github.com/owner/repo"]`, env `GITHUB_TOKEN` (git asks through the credential helper) |
| Connect to Postgres | `program: "psql"`, `argv: ["-h", "host", "-U", "user", "-d", "db", "-c", "select 1"]`, `field: "password"` |
| SSH with a key stored in the vault | `program: "ssh"`, `field: "field"`, `fieldName: "private key"`, `argv: ["user@host", "uptime"]` (the key becomes a 0600 temp file that is deleted after the call) |
| Local script | `program: "node"`, `argv: ["script.mjs"]`, read `SECRET_VALUE` inside the script |

`env` adds variables the program needs (a region, an endpoint); the secret is
added by the tool, never by the caller.

## How the value travels

The tool reads the field through the vault plugin in memory, puts it in the
child's environment (or a 0600 temp file, or stdin, per the allowlist entry),
runs the program, then replaces the value and its base64 / URL-encoded / hex /
JSON-escaped forms in stdout and stderr before returning. The reveal that
produced it is logged as redacted content, so the session log does not hold it
either. The environment is closed: only `HOME`, `PATH`, `LANG`, `LC_ALL`, `TZ`
and what the call names are passed, never the whole DSH environment.

If the redactor finds a leftover representation, the tool refuses the output
instead of returning it. That is a bug; report it, do not retry with another
encoding.

## When it fails

| Failure | What to do |
|---|---|
| `item is required` or the vault says no such item | Ask the user for the item name. Never guess a similar name. |
| Two or more items share the name | List the candidates to the user and ask which one. |
| `the field "x" is empty` | Ask which field holds the value; do not try every field. |
| `not in the allowlist` | Tell the user the program, and that adding it is a settings change on the Plugins page (vault-secrets → exec.allowlist), with an absolute path. |
| `not usable: not installed` | The binary does not exist in this container. Say so; do not install anything. |
| `secret_exec needs a danger-full-access session` | Say the session is too confined for a credential, and offer the panel or a wider preset. |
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
  context and never reaches disk, but the process does hold it for one call.
- Any allowlisted program can read the secret it is given. The allowlist is the
  boundary between injection and exfiltration; do not ask for `curl`, `wget`,
  `rclone` or a package manager to be added.
- With `ssh` and `psql` declared but not installed, a call fails cleanly. Do not
  work around that with a shell.
