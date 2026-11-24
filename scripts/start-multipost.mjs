import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, win32 } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const isWindows = process.platform === "win32";
const environment = { ...process.env };
const flags = process.argv.slice(2);
const npm = isWindows ? "npm.cmd" : "npm";
const assets = join(root, "frontend", "dist");
const rustManifest = join(root, "server", "Cargo.toml");

if (isWindows) {
  const mingw = "C:\\msys64\\mingw64\\bin";
  if (existsSync(join(mingw, "gcc.exe"))) {
    environment.Path = [mingw, environment.Path || environment.PATH].filter(Boolean).join(";");
    environment.CC ??= win32.join(mingw, "gcc.exe");
    environment.AR ??= win32.join(mingw, "ar.exe");
    environment.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER ??= environment.CC;
  }
}

function run(executable, args) {
  return new Promise((resolve, reject) => {
    const usesCmd = isWindows && executable.endsWith(".cmd");
    const execution = spawn(usesCmd ? (environment.ComSpec || "cmd.exe") : executable,
      usesCmd ? ["/d", "/c", executable, ...args] : args,
      { cwd: root, env: environment, stdio: "inherit" });
    execution.once("error", reject);
    execution.once("exit", (code, signal) => signal === "SIGINT" || code === 0
      ? resolve()
      : reject(Error(executable + " завершился с кодом " + code)));
  });
}

try {
  if (!existsSync(join(assets, "index.html"))) {
    if (!existsSync(join(root, "frontend", "node_modules"))) await run(npm, ["--prefix", "frontend", "ci"]);
    await run(npm, ["--prefix", "frontend", "run", "build"]);
  }
  const release = join(dirname(rustManifest), "target", "release", isWindows ? "multipost.exe" : "multipost");
  if (!existsSync(release)) await run("cargo", ["build", "--locked", "--release", "--manifest-path", "server/Cargo.toml"]);
  await run(release, ["--assets", assets, "--open", ...flags]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
