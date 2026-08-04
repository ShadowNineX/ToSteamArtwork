# ToSteamArtwork

> Convert images, GIFs, and videos into Steam-ready featured artwork — automatically optimized to fit Steam's file size limit.

![Bun](https://img.shields.io/badge/runtime-Bun-black?logo=bun)
![TypeScript](https://img.shields.io/badge/language-TypeScript-3178c6?logo=typescript&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-green)

---

## Features

- **Images** — resize to 630px wide while preserving aspect ratio, output as lossless PNG
- **Animated GIFs** — resize while preserving animation
- **Videos → GIF** — searches for the highest quality GIF under a target size (default 5 MB), with a minimum-quality fallback when the target cannot be reached
- **Batch processing** — pass multiple files or directories, with optional recursion
- **Fast** — parallel quaternary search fires 3 ffmpeg+gifsicle probes simultaneously per round instead of one at a time

---

## Requirements

- [Bun](https://bun.com) v1.0+
- [gifsicle](https://www.lcdf.org/gifsicle/) in PATH *(recommended — significantly improves GIF compression)*
- FFmpeg is bundled via [`node-av`](https://github.com/seydx/node-av) — no separate install needed

---

## Installation

Install the published CLI globally:

```bash
bun add --global to-steam-artwork
```

Or run it without installing:

```bash
bunx to-steam-artwork --help
```

### From source

```bash
git clone https://github.com/ShadowNineX/ToSteamArtwork
cd ToSteamArtwork
bun install
bun run build
bun link
```

---

## Usage

```bash
to-steam-artwork [options] <files or directories...>
```

### Options

| Flag | Default | Description |
|---|---|---|
| `--width <n>` | `630` | Output width in pixels |
| `--target-size <mb>` | `5` | Target GIF size in MB |
| `--fps <n>` | `24` | Starting fps for video→GIF |
| `--suffix <s>` | `_steam_featured_630w` | Output filename suffix |
| `--output-dir <dir>` | same as input | Output directory |
| `--recurse` | off | Process directories recursively |
| `--overwrite` | off | Overwrite existing output files |

### Examples

```bash
# Convert a video to GIF under 5 MB
to-steam-artwork media/clip.mp4

# Target 4.5 MB, start at 60fps, overwrite if exists
to-steam-artwork --overwrite --target-size 4.5 --fps 60 media/clip.mp4

# Batch convert an entire folder
to-steam-artwork --recurse --overwrite media/
```

### Supported formats

| Type | Extensions |
|---|---|
| Image | `.png` `.jpg` `.jpeg` `.bmp` `.webp` `.tif` `.tiff` |
| Animated GIF | `.gif` |
| Video | `.mp4` `.mov` `.webm` `.mkv` `.avi` |

**Output:** images → `.png` &nbsp;|&nbsp; GIF/video → `.gif`

---

## How the optimizer works

For video→GIF conversion, the tool needs to maximize visual quality while staying under a file size limit. It does this by searching over two quality axes:

1. **Frame rate** — tries the requested `--fps` first, then preset levels below it from `60, 48, 30, 24, 20, 15, 12, 10`
2. **Color count** — binary-searched from 8 to 256 at each fps level

At each fps level, a **parallel quaternary search** runs 3 probes simultaneously (at the 25th, 50th, and 75th percentile of the remaining range), cutting the search space by 75% per round instead of 50%. This roughly halves the number of rounds needed while keeping all CPU cores busy.

The first fps level where any color count fits under the target size wins — fps is prioritized over color depth.

Video-to-GIF candidates are post-compressed with `gifsicle --lossy=200 --optimize=3` when gifsicle is available.

---

## Development

```bash
bun run dev        # run the TypeScript source
bun run typecheck  # strict TypeScript validation
bun run test       # Vitest CLI contract tests
bun run build      # create dist/index.mjs with tsdown
bun run check      # typecheck and test
```

## Publishing

`prepublishOnly` runs the checks and `prepack` rebuilds `dist/` automatically.

```bash
bun publish --dry-run
bun publish
```

---

## License

MIT
