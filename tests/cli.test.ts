import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import packageJson from "../package.json" with { type: "json" };

const execFileAsync = promisify(execFile);
const rootDir = fileURLToPath(new URL("..", import.meta.url));
const bunExecutable = process.platform === "win32" ? "bun.exe" : "bun";

function runCli(args: string[]) {
  return execFileAsync(bunExecutable, ["src/index.ts", ...args], {
    cwd: rootDir,
    encoding: "utf8",
  });
}

describe("to-steam-artwork CLI", () => {
  it("renders generated help", async () => {
    const { stdout, stderr } = await runCli(["--help"]);

    expect(stderr).toBe("");
    expect(stdout).toContain("USAGE to-steam-artwork [OPTIONS] <INPUT>");
    expect(stdout).toContain("--target-size=<mb>");
  });

  it("reports the package version", async () => {
    const { stdout, stderr } = await runCli(["--version"]);

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe(packageJson.version);
  });

  it("rejects invalid numeric options with a non-zero exit", async () => {
    await expect(
      runCli(["--width=invalid", "unused-input"]),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining(
        "Error: --width must be a positive integer.",
      ),
    });
  });
});
