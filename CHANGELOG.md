# Changelog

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
