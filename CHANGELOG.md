# Changelog

## 0.1.7, 2026-12-11

- The README says to declare the allowlist explicitly in production. The
  built-in entries are examples pinned to common Linux paths, and a host where
  `gh` lives elsewhere refuses every call with `not installed in this container`
  while `command -v gh` still finds it. The section shows the profile block.

## 0.1.6, 2026-12-11

- Public release. The README now documents installation, the allowlist
  configuration field by field, recipes per program and the limits, for anyone
  installing it.
- The built-in `gh` entry uses `/usr/bin/gh` instead of one machine's private
  path, so the default list is not tied to a single host.
- The maintainer contact moved out of `package.json`; the repository URLs stay,
  because they are how the package is found.

## 0.1.5, 2026-12-10

- `argv` reaches the program. A session delivered the argument as a JSON
  string (`"argv":"[\"user\"]"`) and `secret_exec` ran the program with no
  arguments at all; `gh` prints its help and exits 0, so the call looked like a
  success. Both shapes are now accepted, and an unparsable string is refused
  instead of silently ignored.
- A test asserts that the arguments reach the child (it echoes them back),
  which is the assertion that would have caught this four versions ago.

## 0.1.4, 2026-12-10

- Keep the vault's own refusal message. A missing item reported
  `bitwarden_reveal returned something that is not JSON` because the plugin's
  `ok: false` envelope was parsed and then its `error` text was discarded.
  The message now carries the reason (`not_found`, `trashed`, `vault locked`).
- Name the field when the read fails on a non-JSON body instead of reporting a
  parsing failure in place of the cause.

## 0.1.3, 2026-12-10

- `secret_exec` publishes its real output again. The render used one parameter,
  so the registry passed it the arguments object and the model read
  `[object Object]` while the value was thrown away.
- A test asserts the model-facing content, not only the value: the result JSON
  has to reach `content`.

## 0.1.2, 2026-12-10

- The skill entry carries a string `path`. It was a `URL` object, so the skill
  registry refused it with `non-string path` and every turn failed.
- The entry carries `rank` in `get()` as well as `list()`, the two fields the
  registry validates.
- A catalog test mounts the real skill registry and asserts the entry is
  accepted, because a refused provider entry takes the whole turn down.

## 0.1.1, 2026-12-10

- Mount the bundle as a class plugin. A function plugin with `inject` beside it
  never receives `ctx.tools`, and the loader answered `cannot get property
  "tools" without inject`.
- Registration moves into `ctx.effect`, and every settings read goes through
  `Reflect.get`, so the guarded config object a composition hands over answers
  like a plain one.
- Ship the whole `lib/` directory in `files`, so a new module cannot be left
  out of the published tarball.

## 0.1.0, 2026-12-10

First release.

- `secret_exec`: hands one vault field to an allowlisted program through a
  closed environment, with no shell, a timeout, output truncation and full
  redaction of the value in every encoding a program produces.
- The reveal gate: a `bitwarden_reveal` the model calls directly is refused;
  the bundle's own nested reveal passes. No mutable state involved, so two
  concurrent calls cannot confuse it.
- The `vault-secrets` skill, published by the bundle, read live from disk.
- Settings: closed program allowlist with absolute paths and delivery per entry,
  sandbox mode requirement, reveal policy, rotation thresholds.
- A reveal withholding listener, so the model-facing content of the internal
  reveal is a placeholder instead of the value.
