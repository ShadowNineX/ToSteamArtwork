import packageJson from "../package.json" with { type: "json" };
import { defineCommand, runMain } from "citty";
import { ffmpegPath, isFfmpegAvailable } from "node-av/ffmpeg";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, statSync, readdirSync } from "node:fs";
import {
  join,
  extname,
  basename,
  dirname,
  resolve as resolvePath,
} from "node:path";
import { unlink, stat, rename, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";

const execAsync = promisify(execFile);

// ── Types ─────────────────────────────────────────────────────────────────────

interface Options {
  width: number;
  targetSizeMB: number;
  fps: number;
  suffix: string;
  outputDir: string | null;
  recurse: boolean;
  overwrite: boolean;
}

interface GifConfig {
  fps: number;
  colors: number;
  lossy: number;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const IMAGE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".bmp",
  ".webp",
  ".tif",
  ".tiff",
]);
const GIF_EXTS = new Set([".gif"]);
const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi"]);

// fps levels tried in descending quality order
const FPS_LEVELS = [60, 48, 30, 24, 20, 15, 12, 10];

// ── File Collection ───────────────────────────────────────────────────────────

function isSupportedExt(ext: string): boolean {
  const e = ext.toLowerCase();
  return IMAGE_EXTS.has(e) || GIF_EXTS.has(e) || VIDEO_EXTS.has(e);
}

function walkDir(dir: string, recurse: boolean, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isFile() && isSupportedExt(extname(full))) out.push(full);
    else if (entry.isDirectory() && recurse) walkDir(full, recurse, out);
  }
}

function collectFiles(paths: string[], recurse: boolean): string[] {
  const files: string[] = [];
  for (const p of paths) {
    const abs = resolvePath(p);
    if (!existsSync(abs)) throw new Error(`Path not found: ${p}`);
    if (statSync(abs).isFile()) {
      if (isSupportedExt(extname(abs))) files.push(abs);
    } else {
      walkDir(abs, recurse, files);
    }
  }
  return files;
}

// ── Tool Detection ────────────────────────────────────────────────────────────

function getFFmpeg(): string {
  if (isFfmpegAvailable()) return ffmpegPath();
  const sys = Bun.which("ffmpeg");
  if (sys) return sys;
  throw new Error(
    "ffmpeg not found. Install node-av (bundles ffmpeg) or add ffmpeg to PATH.",
  );
}

function getGifsicle(): string | null {
  return Bun.which("gifsicle") ?? null;
}

// ── Utilities ─────────────────────────────────────────────────────────────────

function makeTmp(): string {
  return join(tmpdir(), `steam-art-${randomBytes(6).toString("hex")}.gif`);
}

const rm = (p: string) => unlink(p).catch(() => {});

async function sizeOf(p: string): Promise<number> {
  return (await stat(p)).size;
}

// ── FFmpeg / Gifsicle Wrappers ────────────────────────────────────────────────

async function ffmpegImage(
  ff: string,
  input: string,
  output: string,
  width: number,
  overwrite: boolean,
): Promise<void> {
  await execAsync(ff, [
    "-hide_banner",
    "-loglevel",
    "error",
    overwrite ? "-y" : "-n",
    "-i",
    input,
    "-vf",
    `scale=${width}:-2:flags=lanczos`,
    "-frames:v",
    "1",
    output,
  ]);
}

async function ffmpegGif(
  ff: string,
  input: string,
  output: string,
  width: number,
  overwrite: boolean,
): Promise<void> {
  // sierra2_4a gives better visual quality for static/animated GIF resize
  const fc = `[0:v]scale=${width}:-2:flags=lanczos,split[v1][v2];[v1]palettegen=stats_mode=diff[p];[v2][p]paletteuse=dither=sierra2_4a`;
  await execAsync(ff, [
    "-hide_banner",
    "-loglevel",
    "error",
    overwrite ? "-y" : "-n",
    "-i",
    input,
    "-filter_complex",
    fc,
    "-loop",
    "0",
    output,
  ]);
}

async function ffmpegVideoToGif(
  ff: string,
  input: string,
  output: string,
  width: number,
  fps: number,
  colors: number,
): Promise<void> {
  // Bayer dithering: produces regular grid patterns that LZW compresses far better
  // than diffusion-based methods (key finding from size-targeting research).
  const fc = [
    `[0:v]fps=${fps},scale=${width}:-2:flags=lanczos,`,
    `split[v1][v2];`,
    `[v1]palettegen=stats_mode=diff:max_colors=${colors}[p];`,
    `[v2][p]paletteuse=dither=bayer:bayer_scale=5`,
  ].join("");
  await execAsync(ff, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    input,
    "-filter_complex",
    fc,
    "-loop",
    "0",
    output,
  ]);
}

async function gifsicleCompress(
  gs: string,
  input: string,
  output: string,
  lossy: number,
): Promise<void> {
  await execAsync(gs, [
    `--lossy=${lossy}`,
    "--optimize=3",
    "-o",
    output,
    input,
  ]);
}

// ── GIF Optimization Algorithm ────────────────────────────────────────────────
//
// Research findings (630×630, bayer dithering + gifsicle lossy=200):
//   30fps + 9c  → ~5.07 MB
//   24fps + 9c  → ~4.99 MB  ← sweet spot for 5 MB target
//   24fps + 8c  → ~4.83 MB
//
// Strategy: for each fps level (highest → lowest), binary search the maximum
// color count that fits under targetBytes. Stop at the first fps level that
// succeeds — this maximises quality (highest fps wins over more colors).

async function encodeAndCompress(
  ff: string,
  gs: string | null,
  input: string,
  width: number,
  fps: number,
  colors: number,
): Promise<{ file: string; size: number }> {
  const raw = makeTmp();
  await ffmpegVideoToGif(ff, input, raw, width, fps, colors);

  if (!gs) {
    return { file: raw, size: await sizeOf(raw) };
  }

  const compressed = makeTmp();
  try {
    await gifsicleCompress(gs, raw, compressed, 200);
  } finally {
    await rm(raw);
  }
  return { file: compressed, size: await sizeOf(compressed) };
}

// Returns the best (highest-color) temp file + config that fits under targetBytes,
// or null if even 8 colors at this fps is too large.
async function tryBinarySearchColors(
  ff: string,
  gs: string | null,
  input: string,
  width: number,
  fps: number,
  targetBytes: number,
): Promise<{ file: string; config: GifConfig } | null> {
  // Floor check: if 8 colors doesn't fit, this fps level is a dead end.
  const floor = await encodeAndCompress(ff, gs, input, width, fps, 8);
  const lossy = gs ? 200 : 0;
  console.log(`    ${fps}fps   8c → ${(floor.size / 1048576).toFixed(2)} MB`);

  if (floor.size > targetBytes) {
    await rm(floor.file);
    return null;
  }

  // 8 colors fits — search upward for the maximum colors that still fit.
  let bestFile = floor.file;
  let bestColors = 8;
  let lo = 9,
    hi = 256;

  // Parallel quaternary search: probe 3 quartile points simultaneously per round.
  // Eliminates 3/4 of the range per round vs 1/2 for binary search,
  // reducing ~8 sequential rounds to ~4 while saturating available CPU cores.
  while (hi - lo >= 3) {
    const q1 = Math.floor(lo + (hi - lo) / 4);
    const q2 = Math.floor(lo + (hi - lo) / 2);
    const q3 = Math.floor(lo + ((hi - lo) * 3) / 4);

    const [r1, r2, r3] = await Promise.all([
      encodeAndCompress(ff, gs, input, width, fps, q1),
      encodeAndCompress(ff, gs, input, width, fps, q2),
      encodeAndCompress(ff, gs, input, width, fps, q3),
    ]);

    for (const [c, r] of [
      [q1, r1],
      [q2, r2],
      [q3, r3],
    ] as [number, { file: string; size: number }][]) {
      console.log(
        `    ${fps}fps ${c.toString().padStart(3)}c → ${(r.size / 1048576).toFixed(2)} MB`,
      );
    }

    if (r3.size <= targetBytes) {
      await Promise.all([rm(r1.file), rm(r2.file), rm(bestFile)]);
      bestFile = r3.file;
      bestColors = q3;
      lo = q3 + 1;
    } else if (r2.size <= targetBytes) {
      await Promise.all([rm(r1.file), rm(r3.file), rm(bestFile)]);
      bestFile = r2.file;
      bestColors = q2;
      lo = q2 + 1;
      hi = q3 - 1;
    } else if (r1.size <= targetBytes) {
      await Promise.all([rm(r2.file), rm(r3.file), rm(bestFile)]);
      bestFile = r1.file;
      bestColors = q1;
      lo = q1 + 1;
      hi = q2 - 1;
    } else {
      await Promise.all([rm(r1.file), rm(r2.file), rm(r3.file)]);
      hi = q1 - 1;
    }
  }

  // Finish the remaining tiny range (< 3 apart) sequentially.
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = await encodeAndCompress(ff, gs, input, width, fps, mid);
    console.log(
      `    ${fps}fps ${mid.toString().padStart(3)}c → ${(candidate.size / 1048576).toFixed(2)} MB`,
    );

    if (candidate.size <= targetBytes) {
      await rm(bestFile);
      bestFile = candidate.file;
      bestColors = mid;
      lo = mid + 1;
    } else {
      await rm(candidate.file);
      hi = mid - 1;
    }
  }

  return { file: bestFile, config: { fps, colors: bestColors, lossy } };
}

async function optimizeVideoToGif(
  ff: string,
  gs: string | null,
  input: string,
  output: string,
  width: number,
  startFps: number,
  targetBytes: number,
): Promise<GifConfig> {
  // Build fps search order: requested fps first, then descending from FPS_LEVELS
  const fpsList = [
    ...new Set([startFps, ...FPS_LEVELS.filter((f) => f < startFps)]),
  ];

  for (const fps of fpsList) {
    const result = await tryBinarySearchColors(
      ff,
      gs,
      input,
      width,
      fps,
      targetBytes,
    );
    if (result) {
      await rename(result.file, output);
      return result.config;
    }
    if (fps !== fpsList.at(-1)) {
      console.log(`  → Can't fit at ${fps}fps, trying lower...`);
    }
  }

  // Absolute fallback: encode at minimum quality and accept the result.
  console.warn(
    "  Warning: could not reach target size — using minimum quality.",
  );
  const lowestFps = fpsList.at(-1)!;
  const raw = makeTmp();
  try {
    await ffmpegVideoToGif(ff, input, raw, width, lowestFps, 8);
    if (gs) {
      await gifsicleCompress(gs, raw, output, 200);
      return { fps: lowestFps, colors: 8, lossy: 200 };
    }
    await rename(raw, output);
    return { fps: lowestFps, colors: 8, lossy: 0 };
  } finally {
    await rm(raw);
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function processFile(
  file: string,
  options: Options,
  ff: string,
  gs: string | null,
  targetBytes: number,
): Promise<void> {
  const ext = extname(file).toLowerCase();
  const isImage = IMAGE_EXTS.has(ext);
  const isGif = GIF_EXTS.has(ext);

  const outDir = options.outputDir
    ? resolvePath(options.outputDir)
    : dirname(file);
  const outExt = isImage ? ".png" : ".gif";
  const outFile = join(outDir, basename(file, ext) + options.suffix + outExt);

  if (existsSync(outFile) && !options.overwrite) {
    console.log(`Skipping (exists): ${basename(outFile)}`);
    return;
  }

  console.log(`Converting: ${basename(file)}`);

  if (isImage) {
    await ffmpegImage(ff, file, outFile, options.width, options.overwrite);
    const sz = await sizeOf(outFile);
    console.log(
      `  → ${basename(outFile)}  (${(sz / 1048576).toFixed(2)} MB)\n`,
    );
    return;
  }

  if (isGif) {
    await ffmpegGif(ff, file, outFile, options.width, options.overwrite);
    const sz = await sizeOf(outFile);
    console.log(
      `  → ${basename(outFile)}  (${(sz / 1048576).toFixed(2)} MB)\n`,
    );
    return;
  }

  // video
  console.log(
    `  Searching for best quality ≤${options.targetSizeMB} MB at ${options.width}px wide…`,
  );
  const config = await optimizeVideoToGif(
    ff,
    gs,
    file,
    outFile,
    options.width,
    options.fps,
    targetBytes,
  );
  const sz = await sizeOf(outFile);
  const lossy = config.lossy ? `, lossy=${config.lossy}` : "";
  console.log(
    `  → ${basename(outFile)}  (${(sz / 1048576).toFixed(2)} MB | ${config.fps}fps, ${config.colors}c${lossy})\n`,
  );
}

function parsePositiveNumber(
  value: string,
  option: string,
  integer = false,
): number {
  const number = Number(value);
  if (
    !Number.isFinite(number) ||
    number <= 0 ||
    (integer && !Number.isInteger(number))
  ) {
    throw new Error(
      `${option} must be a positive${integer ? " integer" : " number"}.`,
    );
  }
  return number;
}

const main = defineCommand({
  meta: {
    name: "to-steam-artwork",
    version: packageJson.version,
    description:
      "Convert images, GIFs, and videos into Steam-ready featured artwork.",
  },
  args: {
    input: {
      type: "positional",
      description: "Files or directories to convert",
      required: true,
    },
    width: {
      type: "string",
      description: "Output width in pixels",
      valueHint: "pixels",
      default: "630",
    },
    "target-size": {
      type: "string",
      description: "Target GIF size in MB",
      valueHint: "mb",
      default: "5",
    },
    fps: {
      type: "string",
      description: "Starting frame rate for video-to-GIF conversion",
      valueHint: "fps",
      default: "24",
    },
    suffix: {
      type: "string",
      description: "Output filename suffix",
      valueHint: "suffix",
      default: "_steam_featured_630w",
    },
    "output-dir": {
      type: "string",
      description: "Write all output files to this directory",
      valueHint: "directory",
    },
    recurse: {
      type: "boolean",
      description: "Process directories recursively",
      alias: "r",
      default: false,
    },
    overwrite: {
      type: "boolean",
      description: "Overwrite existing output files",
      alias: "f",
      default: false,
    },
  },
  async run({ args }) {
    try {
      const options: Options = {
        width: parsePositiveNumber(args.width, "--width", true),
        targetSizeMB: parsePositiveNumber(args["target-size"], "--target-size"),
        fps: parsePositiveNumber(args.fps, "--fps", true),
        suffix: args.suffix,
        outputDir: args["output-dir"] ?? null,
        recurse: args.recurse,
        overwrite: args.overwrite,
      };
      const paths = args._;
      const files = collectFiles(paths, options.recurse);
      if (files.length === 0) {
        throw new Error("No supported files found.");
      }

      const ff = getFFmpeg();
      const gs = getGifsicle();
      const targetBytes = options.targetSizeMB * 1048576;

      if (options.outputDir) {
        await mkdir(resolvePath(options.outputDir), { recursive: true });
      }
      if (!gs) {
        console.warn(
          "Note: gifsicle not in PATH — GIF compression less effective. Install gifsicle for best results.\n",
        );
      }

      console.log(
        `Files: ${files.length}  Width: ${options.width}px  Target: ${options.targetSizeMB} MB  Start fps: ${options.fps}\n`,
      );

      let processed = 0;
      for (const file of files) {
        try {
          await processFile(file, options, ff, gs, targetBytes);
          processed++;
        } catch (error) {
          process.exitCode = 1;
          console.error(`  ✗ ${String(error)}\n`);
        }
      }

      console.log(`Done. ${processed}/${files.length} converted.`);
    } catch (error) {
      process.exitCode = 1;
      console.error(
        `Error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  },
});

await runMain(main);
