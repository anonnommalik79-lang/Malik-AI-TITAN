/**
 * Malik Montage render gate through the real Python runtime:
 * .malik-motion (production layout) or MALIK_MONTAGE_PYTHON (local development).
 */
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { join, resolve } from "node:path"

const root = resolve(".malik-motion")
const candidates = [process.env.MALIK_MONTAGE_PYTHON, join(root, "bin", "python"), join(root, "Scripts", "python.exe")].filter(Boolean)
const python = candidates.find(path => existsSync(path))
if (!python) {
  console.log("SKIP Malik Montage render gate: no Skia runtime (.malik-motion or MALIK_MONTAGE_PYTHON)")
  process.exit(process.env.MALIK_MONTAGE_STRICT === "1" ? 1 : 0)
}
const arch = process.arch === "arm64" ? "aarch64-linux-gnu" : "x86_64-linux-gnu"
const env = { ...process.env, PYTHONIOENCODING: "utf-8", OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1",
  LD_LIBRARY_PATH: [join(root, "gl", "usr", "lib", arch), join(root, "gl", "lib", arch), process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") }
const result = spawnSync(python, ["scripts/montage/verify_montage.py"], { stdio: "inherit", env, timeout: 900_000 })
process.exit(result.status ?? 1)
