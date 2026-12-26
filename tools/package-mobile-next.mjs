// 烃 / 移动版 v2 封包：把 dist/hydrocarbon-mobile-next 打成可上传的静态 ZIP，并输出 SHA-256。
// 用法：node tools/package-mobile-next.mjs
// 产物：dist/hydrocarbon-mobile-next.zip、dist/hydrocarbon-mobile-next-<buildId>.zip、.sha256
// 注意：本脚本只封包，不上传、不修改服务器；真机验收通过后再按 docs/mobile-next-deployment.md 部署。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "dist", "hydrocarbon-mobile-next");
const PYTHON = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const log = (...args) => console.log("[mobile-next-package]", ...args);

async function main() {
  if (!existsSync(OUT)) throw new Error("缺少 dist/hydrocarbon-mobile-next；请先运行 node tools/build-mobile-next.mjs");
  const report = JSON.parse(await readFile(path.join(OUT, "build-report.json"), "utf8"));
  const buildId = String(report.buildId || "build");
  const zipNamed = path.join(ROOT, "dist", `hydrocarbon-mobile-next-${buildId}.zip`);
  const zipLatest = path.join(ROOT, "dist", "hydrocarbon-mobile-next.zip");
  const py = `
import os, sys, zipfile
root, target = sys.argv[1], sys.argv[2]
count = 0
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for base, dirs, files in os.walk(root):
        dirs.sort()
        for name in sorted(files):
            if name.endswith(".zip"):
                continue
            full = os.path.join(base, name)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            z.write(full, rel)
            count += 1
print(count)
`;
  const result = spawnSync(PYTHON, ["-c", py, OUT, zipNamed], { encoding: "utf8" });
  if (result.status !== 0) throw new Error("zip failed: " + (result.stderr || result.stdout || "unknown"));
  await copyFile(zipNamed, zipLatest);
  const data = await readFile(zipNamed);
  const hash = createHash("sha256").update(data).digest("hex");
  const info = await stat(zipNamed);
  const shaLine = `${hash}  ${path.basename(zipNamed)}\n${hash}  ${path.basename(zipLatest)}\n`;
  await writeFile(path.join(ROOT, "dist", "hydrocarbon-mobile-next.sha256"), shaLine, "utf8");
  log("build", buildId, "files", String(result.stdout || "").trim(), "zip", (info.size / 1048576).toFixed(1) + "MB");
  log("sha256", hash);
  log("artifacts:", path.relative(ROOT, zipNamed), "+", path.relative(ROOT, zipLatest), "+ dist/hydrocarbon-mobile-next.sha256");
  log("NOT uploaded; deploy only after real-phone acceptance (see docs/mobile-next-deployment.md).");
}

main().catch((error) => { console.error("[mobile-next-package] failed:", error.message); process.exit(1); });
