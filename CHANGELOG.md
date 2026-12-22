# Changelog

## 0.4.1, 2026-12-22

- **The bundled skill frontmatter is valid YAML.** The `description` value in
  `skill/SKILL.md` had an unquoted colon followed by a space, which js-yaml and
  the yaml package reject with a mapping error. The scalar is now quoted, and
  `test/provider.test.ts` parses the frontmatter with the `yaml` package so a
  future edit cannot ship invalid YAML again.

## 0.4.0, 2026-12-21

Program allowlist layers and the TypeScript migration.

- **Layered allowlist: built-in catalog, agent overlay, plugin configuration.**
  The allowlist used to be one list: empty meant the built-in five, and a
  non-empty list replaced it whole, so adding one tool meant copying every other
  entry. It is now a merge by name and field across three layers, lowest first:
  the built-in `programs` catalog in `config.json`, the agent overlay at
  `$DSH_HOME/vault-secrets/allowlist.json`, and the plugin `allowlist` in the
  profile patch. A layer changes only the fields it sets; a catalog entry can be
  enabled with `{ "name": "python3", "enabled": true }`. A later layer that sets
  `path` clears inherited `fallbacks` unless it sets them too.
- **New settings `catalog`, `allowlistOverlay` and `allowlistFile`.** `catalog`
  (default `true`) off is closed mode: only the plugin `allowlist` entries apply
  and both the catalog and the overlay are ignored. `allowlistOverlay` (default
  `true`) turns the overlay off while keeping the catalog. `allowlistFile`
  overrides the overlay path; a relative path is reported as an overlay problem.
- **The overlay is read on every call, without a restart.** Its shape is
  `{ "programs": [ ... ] }`; a broken file or invalid entry reports its problem
  without breaking the other programs. The file is capped at 64 KiB
  (`overlayBytes`).
- **Catalog entries for this container, with fallbacks and aliases.** `gh`
  (`/root/.local/bin/gh`, with `/usr/bin/gh` and `/usr/local/bin/gh`), `git`,
  `ssh`, `psql` and `node` are enabled; `python3` (alias `python`), `wrangler`
  and `openssl` are defined and disabled, and the container's overlay enables
  them. `wrangler` is the `/app/data/tools/cloudflare/wrangler` wrapper, which
  maps `SECRET_VALUE` to `CLOUDFLARE_API_TOKEN` and reads `context.json`;
  `openssl` uses file delivery so `{{secret}}` in argv is the key path. Entries
  gain optional `fallbacks` and `aliases`.
- **Path resolution tries `[path, ...fallbacks]`.** The first candidate that
  exists, is a regular executable and whose `realpath` equals the candidate is
  used. A symlink is still refused, so the catalog names real paths rather than
  `PATH` symlinks. An installed binary outside the catalog's candidates is
  refused as not usable instead of spawned.
- **The entry `args` template is applied for the first time.** It was validated
  and stored, then dropped before `spawn`: `ssh` was documented to receive
  `-i <key>` and never did. The tool now runs `[real, ...entry.args,
  ...callerArgv]`, and for `file` delivery replaces `{{secret}}` across the
  template and the caller's argv. `{{secret}}` in `args` is legal only for
  `file` delivery; `env` and `stdin` entries cannot put it there.
- **Refusals say what to do next.** A disabled catalog entry names the overlay
  path and the minimal JSON to enable it; an unknown program lists the allowed
  names, mentions `exec.allowlist` and the overlay path and shows a new entry's
  shape; a forbidden binary says it stays forbidden even in the overlay; an
  invalid entry names its own problem.
- **Forbidden basenames move to `config.json` and are restated.** Shells
  (`sh`, `bash`, `dash`, `zsh`), trampolines (`env`, `xargs`, `find`, `awk`,
  `sed`, `busybox`), network transfer (`curl`, `wget`, `rclone`, `nc`, `ncat`,
  `netcat`, `socat`, `sshpass`) and package managers (`npm`, `npx`, `pnpm`,
  `yarn`, `bun`, `corepack`) are refused even when the overlay names them.
  `python`, `python3` and `perl` were removed from the hard denylist: a runtime
  is now allowed only through an explicit entry, with `node` enabled and
  `python3` disabled in the catalog.
- **`python3` is never a read in a restricted session.** The classifier
  recognises only `gh`, `git` and `psql`; `ssh`, `node` and now `python3` are
  writes, and any other program (`wrangler`, `openssl`, a custom entry) fails
  closed. A classified read still runs in a narrower session.
- **TypeScript sources, committed `dist/`, Node 24.** `lib/*.js` becomes
  `src/*.ts`; `tsc -p config/tsconfig.build.json` emits `dist/`, which is
  committed because a GitHub tag install runs no build scripts. Tests move to
  `test/*.ts` and run on Node 24 type stripping against `dist/`. The 400-line
  ceiling split `files` into modules, `secret-exec` into `secret-exec.ts`,
  `secret-exec-args.ts` and `sandbox-gate.ts`, and the allowlist into
  `src/programs/` with `src/allowlist.ts` as the facade. `config/` holds the
  base, build and test tsconfigs; there is no `any` in `src/` or `test/`.
- **`config.json` holds the immutable values, with one validated loader.**
  `limits` (output, file, argv, head and overlay ceilings), `timeouts`,
  `baseEnvKeys`, `forbiddenBasenames` and the `programs` catalog live there.
  `src/config-loader.ts` validates and freezes them and exports `tunables`;
  `src/config.ts` stays the user-managed Schemastery `Config` schema and takes
  its defaults from `tunables`. No other source file reads `config.json`.
- **Host-only plugin, no browser client.** The package declares no `dsh.client`
  and no `./client` export, so there is no Plugins settings page; the README
  points to the profile patch and the overlay instead of claiming one. No client
  scaffold was added.
- **Package and CI changes.** Version 0.4.0, `type: "module"`, `main`
  `dist/index.js`, `types` `dist/index.d.ts`, `exports` with `types` before
  `default`, `files` including `dist`, `config.json`, `skill/SKILL.md`,
  `cordis.patch.yml`, `README.md`, `CHANGELOG.md` and `LICENSE`; `engines.node`
  `>=24`; `build`, `typecheck`, `pretest`, `test` and `spike` scripts; exact dev
  dependency pins and `package-lock.json`. CI runs Node 24, checks the lockfile
  for local links, runs `npm test`, and fails when `dist/` is stale or has
  untracked output.
- **Documentation.** README and `vault-secrets` skill document the three layers,
  the new settings, the `python3`, `wrangler` and `openssl` recipes, the
  corrected `ssh` recipe, runtime-entry limits, and how an agent adds a program
  to the overlay. The legacy `git` entry's `GIT_ASKPASS` behavior is stated
  plainly: it is not a token-delivery recipe, and this container's Git uses
  `/root/.local/bin/git-askpass.sh`. A root `AGENTS.md` and generated folder
  indexes describe the build, checks and folders.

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
