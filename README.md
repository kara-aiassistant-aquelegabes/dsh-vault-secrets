# @kara/dsh-vault-secrets

Vault injection for the DSH agent loop. The model uses a credential from
Vaultwarden without ever reading it: one tool hands the value to a child
process, and what comes back is the program's output with the secret replaced.

Three pieces:

| Piece | What it does |
|---|---|
| `secret_exec` | The only tool that reads a vault field. Runs an allowlisted program with the value in its closed environment, then redacts the output. |
| `vault-secrets` skill | Teaches that contract: recipes per program, what to do on each failure, rotation signals. |
| Reveal gate | Refuses a `bitwarden_reveal` the model calls outside `secret_exec`. |

## Why the gate exists

`bitwarden_reveal` is not the problem. The problem is that its result is a
`tool/result` event, so a model that calls it sees the value and writes it into
the conversation, thousands of tokens deep. `secret_exec` dispatches that
same reveal internally under a call id the gate recognises, withholds its
model-facing content, and never returns the value.

## What is redacted, and what is not

Redacted: the program's stdout and stderr, in every representation the value
takes (raw, base64, base64url, hex, URL-encoded, JSON-escaped, Unicode-escaped,
spaced hex dump). A run that leaves a representation behind refuses its own
output instead of handing it on.

Not redacted today: the nested reveal's execution-local `value` field, which the
registry keeps next to the withheld content. No public tool API lets a tool set
that field, so the bundle relies on the vault plugin's log sweep (its
`sweepMode`) to erase it from the session files. Turn it on.

## Configuration

On the Plugins page, `vault-secrets`:

| Field | Default | Meaning |
|---|---|---|
| `accessMode` | `auto` | Vault write access. Reads work in all three. |
| `sandboxMode` | `danger-full-access` | A session must be in this mode for `secret_exec` to run. A narrower mode loses the secret to argv or the temp file. |
| `allowlist` | empty (built-in list) | The closed list of programs. An entry names the absolute path, the delivery (`env`, `file`, `stdin`), the variable, and an argv template. |
| `revealGate` / `revealAction` | `true` / `deny` | What a direct reveal gets: `deny`, `ask`, `warn`. |
| `rotation*` | on, 180 days | Vault-only rotation signals. |

The built-in allowlist: `gh` (`/root/.local/bin/gh`), `git` (`/usr/bin/git`),
`ssh` (`/usr/bin/ssh`), `psql` (`/usr/bin/psql`), `node` (`/usr/local/bin/node`).
The last one exists for tests and for scripts the user writes. `ssh` and `psql`
may not be installed; a call fails cleanly with "not usable" and nothing else
happens.

Adding a program is a settings change, not a code change: absolute path, a name,
the delivery, the variable. A shell, `env`, `xargs`, `curl`, `wget`, `rclone` and
the package managers are refused even when configured, because with a secret in
the environment they turn injection into exfiltration.

## Install

```bash
cd /root/.dsh/profiles/web
pnpm add github:kara-aiassistant-aquelegabes/dsh-vault-secrets#v0.1.0
```

Add `@kara/dsh-vault-secrets` to `dsh.profile.bundles` in `package.json`, then
restart the DSH process. The bundle mounts one row (`cordis.patch.yml`) and
needs `dsh-vaultwarden` for the `bitwarden_reveal` tool it dispatches.

## Limits, stated plainly

- The value passes through the DSH process memory for one call. It never
  reaches the model's context.
- Any allowlisted program can read the secret it is given. That is what the
  allowlist is for.
- A reveal under `accessMode: ask` would need an approval channel the nested
  dispatch does not have; the plugin leaves reveal outside that tier.
- The skill forbids `bitwarden_reveal`; the gate is what enforces it.

## Tests

```bash
npm test
```

Runs on Node 22+, no vault and no network. The integration tests boot a real
registry with a fake reveal and run a real child.
