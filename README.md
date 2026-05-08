# ToSteamArtwork

> Convert images, GIFs, and videos into Steam-ready featured artwork — automatically optimized to fit Steam's file size limit.

![Bun](https://img.shields.io/badge/runtime-Bun-black?logo=bun)
![TypeScript](https://img.shields.io/badge/language-TypeScript-3178c6?logo=typescript&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-green)

---

## Features

- **Images** — resize to 630×630px, output as lossless PNG
- **Animated GIFs** — resize while preserving animation
- **Videos → GIF** — converts and finds the highest quality GIF that fits under a target size (default 5 MB) using a parallel search over frame rate and color count
- **Batch processing** — pass multiple files or directories, with optional recursion
- **Fast** — parallel quaternary search fires 3 ffmpeg+gifsicle probes simultaneously per round instead of one at a time

---

## Requirements

- [Bun](https://bun.com) v1.0+
- [gifsicle](https://www.lcdf.org/gifsicle/) in PATH *(recommended — significantly improves GIF compression)*
- FFmpeg is bundled via [`node-av`](https://github.com/seydx/node-av) — no separate install needed

---

## Installation

```bash
git clone https://github.com/yourname/ToSteamArtwork
cd ToSteamArtwork
bun install
```

---

## Usage

```bash
bun run src/index.ts [options] <files or directories...>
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
bun run src/index.ts media/clip.mp4

# Target 4.5 MB, start at 60fps, overwrite if exists
bun run src/index.ts --overwrite --target-size 4.5 --fps 60 media/clip.mp4

# Batch convert an entire folder
bun run src/index.ts --recurse --overwrite media/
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

1. **Frame rate** — tried in descending order: `60, 48, 30, 24, 20, 15, 12, 10` (starting at `--fps`)
2. **Color count** — binary-searched from 8 to 256 at each fps level

At each fps level, a **parallel quaternary search** runs 3 probes simultaneously (at the 25th, 50th, and 75th percentile of the remaining range), cutting the search space by 75% per round instead of 50%. This roughly halves the number of rounds needed while keeping all CPU cores busy.

The first fps level where any color count fits under the target size wins — fps is prioritized over color depth.

GIFs are post-compressed with `gifsicle --lossy=200 --optimize=3`.

---

## License

MIT
