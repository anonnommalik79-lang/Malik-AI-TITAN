import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"

export const basicLanguages = ["python", "javascript", "typescript"]
export const compilerLanguages = ["c", "cpp", "go", "rust", "java", "bash", "sql", "r"]

export function containerArguments({ name, image, runtime, wallMs }) {
  return [
    "run", "--name", name, "--rm", "--interactive", "--pull=never",
    ...(runtime ? ["--runtime", runtime] : []),
    "--network", "none", "--read-only", "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges", "--user", "65534:65534",
    "--pids-limit", "48", "--cpus", "1", "--memory", "512m", "--memory-swap", "512m",
    "--ulimit", "nofile=64:64", "--ulimit", "fsize=16777216:16777216",
    "--tmpfs", "/tmp:rw,nosuid,nodev,size=96m,uid=65534,gid=65534,mode=700",
    "--workdir", "/tmp", "--log-driver", "none",
    "--entrypoint", "/usr/bin/timeout", image, "--signal=KILL", `${Math.ceil(wallMs / 1000)}s`,
    "/usr/local/bin/python3", "-I", "/opt/malik/job.py",
  ]
}

function removeContainer(docker, name) {
  return new Promise(resolve => {
    const cleanup = spawn(docker, ["rm", "-f", name], { stdio: "ignore", timeout: 3000 })
    cleanup.once("error", resolve)
    cleanup.once("close", resolve)
  })
}

export async function runContainer(job, config, signal) {
  signal?.throwIfAborted()
  const name = "malik-code-" + randomUUID()
  const image = basicLanguages.includes(job.language) ? config.image : config.compilerImage
  if (!image) throw new Error("RUNNER_LANGUAGE_UNAVAILABLE")
  const launchedAt = performance.now()
  const args = containerArguments({ name, image, runtime: config.runtime, wallMs: job.wallMs })
  const child = spawn(config.docker, args, { stdio: "pipe" })
  const stdout = [], stderr = []
  let bytes = 0
  let stopped = ""
  let cleanup
  const stop = reason => {
    if (stopped) return
    stopped = reason
    cleanup = removeContainer(config.docker, name)
    child.kill("SIGKILL")
  }
  const record = (chunks, chunk) => {
    const room = Math.max(0, job.maxOutputBytes - bytes)
    if (room) chunks.push(chunk.subarray(0, room))
    bytes += chunk.length
    if (bytes > job.maxOutputBytes) stop("OUTPUT_LIMIT")
  }
  child.stdout.on("data", chunk => record(stdout, chunk))
  child.stderr.on("data", chunk => record(stderr, chunk))
  child.stdin.on("error", () => {})
  const onAbort = () => stop("CANCELLED")
  const timeout = setTimeout(() => stop("WALL_TIMEOUT"), job.wallMs)
  signal?.addEventListener("abort", onAbort, { once: true })
  if (signal?.aborted) onAbort()
  try {
    const exited = new Promise((resolve, reject) => {
      child.once("error", reject)
      child.once("close", resolve)
    })
    child.stdin.end(JSON.stringify({ language: job.language, code: job.code, stdin: job.stdin }))
    const exitCode = await exited
    if (cleanup) {
      await cleanup
      // Run may have been cancelled while the daemon was creating the job.
      await removeContainer(config.docker, name)
    }
    if (!stopped && [125, 126, 127].includes(exitCode)) throw new Error("CONTAINER_UNAVAILABLE")
    return {
      ok: !stopped && exitCode === 0,
      exitCode: stopped ? null : exitCode,
      stdout: Buffer.concat(stdout).toString("utf8"),
      stderr: [Buffer.concat(stderr).toString("utf8"), stopped].filter(Boolean).join("\n"),
      durationMs: Math.round(performance.now() - launchedAt),
    }
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener("abort", onAbort)
  }
}
