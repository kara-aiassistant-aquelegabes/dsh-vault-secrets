# Changelog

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
