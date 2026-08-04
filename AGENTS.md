# Repository Guidelines

## Project Overview

ToSteamArtwork is a Bun/TypeScript CLI for converting images, animated GIFs, and videos into Steam featured-artwork files. Images become PNGs; GIFs and videos become GIFs. Video conversion searches for the highest-quality frame-rate/color combination that fits a target size, with a best-effort minimum-quality fallback.

## Architecture & Data Flow

`src/index.ts` is the executable and the entire application. Keep the existing function-oriented, single-direction flow:

1. Citty parses CLI arguments in `main`.
2. `parsePositiveNumber` validates numeric options and produces a normalized `Options` object.
3. `collectFiles`/`walkDir` resolve files and directories and filter supported extensions.
4. `getFFmpeg` and `getGifsicle` resolve external tools once.
5. `processFile` selects image, GIF, or video conversion and computes the output path.
6. Images and GIFs call direct FFmpeg wrappers. Videos call `optimizeVideoToGif`, which searches FPS levels and palette sizes before moving the winning temporary file into place.

Input files are processed serially so one failure does not stop the batch. Concurrency is intentionally limited to the three independent optimizer probes in a palette-search round (`Promise.all`) and temporary-file cleanup. Preserve the invariant that only the current best candidate survives each round.

Outputs default beside the input and use `<basename><suffix>.png|.gif`; `--output-dir` is created recursively. Existing outputs are skipped unless `--overwrite` is set. Target size applies only to video-to-GIF conversion and is best effort, not a hard guarantee.

## Key Directories

- `src/`: TypeScript application source. `src/index.ts` is the Citty command and development entrypoint.
- `tests/`: Vitest CLI contract tests that execute the source entrypoint through Bun.
- `dist/`: ignored tsdown output. `dist/index.mjs` is the published executable; never edit it directly.
- `media/`: local/sample media inputs and generated artwork; ignored by the root `.gitignore`. Do not treat these binaries as source fixtures.
- `.fallow/`: ignored local analysis cache, not project configuration.

There are currently no `scripts/`, `tools/`, `docs/`, or CI workflow directories.

## Development Commands

```bash
bun install                 # install from bun.lock
bun run dev -- --help       # run the TypeScript source CLI
bun run typecheck           # strict TypeScript validation
bun run test                # Vitest contract tests
bun run build               # tsdown output in dist/
bun run check               # typecheck and test
bun publish --dry-run       # run lifecycle checks and inspect publish contents
```

`prepublishOnly` runs `check`; `prepack` rebuilds `dist/index.mjs`. The package bin points to that generated file, not to TypeScript source.

## Code Conventions & Common Patterns

- Keep ESM imports, strict TypeScript types, two-space indentation, semicolons, trailing commas, and the existing section-comment organization.
- Use camelCase for functions/locals, PascalCase for interfaces such as `Options` and `GifConfig`, and uppercase names for constant sets/lists such as `IMAGE_EXTS` and `FPS_LEVELS`.
- Prefer small functions over classes or service layers. There is no state-management or dependency-injection framework; resolved tool paths (`ff`, `gs`) and options are passed explicitly to conversion functions.
- Keep subprocess calls on `execFile` with argument arrays. Never construct shell command strings from input paths or options.
- Filesystem discovery is synchronous; encoding, compression, stat, rename, mkdir, and cleanup are promise-based. Do not broaden concurrency across input files without accounting for CPU and temporary-file pressure.
- Temporary files live under `tmpdir()` and must be deleted as search branches are discarded. Use `finally` where ownership crosses a failing async operation.
- Top-level setup/validation errors print `Error: <message>` and set `process.exitCode = 1`. Per-file failures set the same exit code, log the failure, and continue. Missing `gifsicle` is a warning; missing FFmpeg is fatal.
- Add supported formats only through the centralized extension sets and update both conversion dispatch and user documentation.

## Important Files

- `src/index.ts`: Citty command definition, format classification, tool wrappers, optimizer, and top-level `await runMain(main)`.
- `tests/cli.test.ts`: source-CLI help, version, and invalid-argument contracts.
- `tsdown.config.ts`: ESM CLI build, Bun shebang banner, `.mjs` output, and source maps.
- `package.json`: authoritative CLI metadata, published file list, `dist/index.mjs` bin, scripts, dependencies, and Bun `trustedDependencies`.
- `bun.lock`: only dependency lockfile; commit it with dependency changes.
- `tsconfig.json`: ESNext/bundler ESM settings, JSON module support, Bun types, strict checks, and `noEmit`.
- `README.md`: user-facing installation, options, formats, development, and publishing instructions.
- `LICENSE`: MIT license included in the published package.
- `.gitignore`: excludes dependencies, outputs, coverage/cache files, environment variants, and `media/`.

## Runtime/Tooling Preferences

- Use Bun v1.0+ as both runtime and package manager. Do not replace commands with Node/npm assumptions: the entrypoint uses a Bun shebang, `Bun.which`, and top-level await alongside Node built-ins.
- Preserve ESM (`package.json#type = "module"`) and bundler-style TypeScript resolution.
- Build the executable with tsdown as ESM for the Node platform while retaining a Bun shebang. Runtime dependencies remain external and must stay in `dependencies`.
- FFmpeg should come from `node-av` first, with system `ffmpeg` as fallback. `gifsicle` on `PATH` is optional but improves video-to-GIF compression.
- Keep `node-av` and its Windows x64 binary packages in `trustedDependencies`; their install scripts provide the bundled executable.
- Avoid adding formatters, linters, test frameworks, or runtime dependencies unless the change requires them and project metadata/scripts are updated together.

## Testing & QA

Vitest is configured through the `test` script; no separate config is needed for the current suite. Tests spawn Bun against `src/index.ts`, so they assert observable CLI behavior without invoking FFmpeg. No coverage threshold, linter, formatter, hooks, or CI workflow is configured.

For changes:

1. Run `bun run check`.
2. Run `bun run build` and smoke-test `bun dist/index.mjs --help` for packaging changes.
3. For conversion changes, run a real small media input into an isolated temporary output directory; verify the artifact exists and clean it up.
4. Test the affected media branch (image, existing GIF, or video) rather than assuming one FFmpeg path covers the others.

Keep tests deterministic and use generated or deliberately committed small fixtures—not files under ignored `media/`.
