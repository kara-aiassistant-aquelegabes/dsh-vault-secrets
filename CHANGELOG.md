# Changelog

## 0.3.0, 2026-12-14

Three filesystem doors, and every one of them is a write for the mode gate.

- **`outFile` sends the program's stdout to a path.** The output is redacted
  exactly as it would be in the conversation, then written to an absolute path,
  created 0600 and never through a symlink. The answer carries
  `outFile: {path, bytes, sha256}`, a bounded `stdoutHead` and `stdout: null`
  instead of the whole payload. A leftover representation of the value refuses the
  call and nothing is written; binary output is refused too, because the redactor
  works on text.
- **`files` hands the program files, by path or by content.** The map is keyed by
  name and referenced from argv as `{{file:<name>}}`, alone or embedded. A plain
  string hands the program the path; `{path, mode: "content"}` puts the content in
  one argument, for a command with no file flag. A placeholder nobody declared, a
  declared file nothing uses, a relative path, a NUL byte and invalid UTF-8 are
  refused before the vault is read, and content that carries a representation of
  the value is refused before the program runs.
- **`files` may be a JSON file.** The absolute path of a JSON file is read as the
  map, capped at 64 KiB and reported back as `filesSource`, so a long list of files
  never has to be pasted into an argument.
- **`createCwd` creates a missing working directory.** Recursively, 0700, after the
  gate and before the vault is read; an existing directory is left alone and
  `cwdCreated: true` says which case happened.
- **`maxOutputBytes` is honoured for the first time**, and `maxFileBytes` caps the
  capture when `outFile` is set, since that payload is not read back into the
  context.

## 0.2.3, 2026-12-14

Two defects found by exercising 0.2.2 in a read-only session.

- **A missing `cwd` was reported as a missing program.** When the working
  directory does not exist, `spawn` answers `ENOENT` naming the command, and the
  tool wrapped that as `the program could not run`, so a typo in `cwd` sent the
  reader hunting for a binary that was present. The directory is checked before
  anything is spawned, and before the vault is read so a bad path costs no
  reveal; it is refused as `the working directory does not exist: <path>` and
  `ENOENT` is kept for a program that is really absent.
- **A vault refusal is translated in every shape.** 0.2.2 prefixed only the JSON
  `ok: false` body. A value that is not JSON, and a failed outcome carrying
  `error.message`, still printed the vault's own language, so the issue it was
  meant to close stayed reproducible. All three shapes now go through one
  helper that keeps the vault text quoted and names the next step.

## 0.2.2, 2026-12-14

Four findings from a read-only audit, two of them ways to write in a session
restricted to stop exactly that.

- **`gh api` no longer treats a glued short flag as nothing.** cobra accepts
  `-XPOST` and `-fkey=value`, while the classifier matched only `-X` and `-X=`.
  `gh api /user -XPOST` reached the POST handler with the injected token and was
  reported as a read; `gh api graphql -fquery=query{...}` sent a body and came
  back with data. A flag the api grammar does not know is now a write too, so the
  next unknown one fails closed.
- **`git --output` is a write.** `git log --output=<path>` and
  `git diff --output=<path>` create a file, and the child does not run under the
  DSH sandbox.
- **The output cap is a byte budget again.** The room was measured in bytes and
  spent in characters, so three-byte text overshot a 524288 cap by 7.7%, and
  decoding each chunk alone split multibyte sequences into `U+FFFD`. Bytes are
  accumulated raw, cut on the budget, and decoded once, dropping only an
  incomplete trailing sequence.
- **A vault refusal is an English sentence.** The vault answers in its own
  language and the message went through untouched; it is now an English refusal
  that keeps the vault detail quoted and names the next step.

## 0.2.1, 2026-12-14

- **The tool works again on DSH 0.3.0-rc.1.** `ctx.tools.execute` became a batch:
  it now takes a `calls` array and answers with one result per call. The plugin
  still used the single-call shape, so every reveal died inside the registry with
  "Cannot read properties of undefined (reading 'map')". 0.2.0 is what made that
  message readable instead of opaque.
- **The reveal gate marks internal calls with a set of minted ids** instead of the
  caller's parent token, which a batch no longer carries. Only this process writes
  to the set, so a reveal the model asks for cannot be inside it whatever id it
  guesses.

## 0.2.0, 2026-12-14

- **A failure names its cause.** Every failed call used to return the harness text
  "Tool batch execution failed" and nothing else, because the registry's error
  keeps the real reason in `cause` and two call sites dropped it. The tool now
  unpacks the chain, so a refusal says what happened.
- **A read runs in a restricted session.** The sandbox mode used to be required
  for every call, so a `read-only` or `workspace-write` session could not use a
  credential at all. The mode is now checked once the command is known: a command
  classified as a read runs, everything else still needs the configured
  `sandboxMode`. The classifier is positive recognition, so an unrecognised
  command, a new upstream subcommand or a program with no grammar (`ssh`, `node`)
  is a write and fails closed.
- **New `allowReads`** (default `true`) turns the narrowing off and restores the
  previous rule. The result carries `readOnly: true` when a narrower session
  allowed the call.
- The README lists which subcommand of each program counts as a read.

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
