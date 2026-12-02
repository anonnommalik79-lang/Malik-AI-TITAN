import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { once } from "node:events"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { containerArguments } from "./container.mjs"
import { createCodeRunner, readJob } from "./server.mjs"

const token = "isolated-runner-test-credential-00000000"
const job = (extra = {}) => ({
  version: 1, language: "python", code: "print(42)", stdin: "", limits: { network: false, wallTimeMs: 2500, maxOutputChars: 1024 }, ...extra,
})
const config = { token, concurrency: 1, image: "local/runner:basic", compilerImage: "local/runner:compilers", docker: "docker" }

test("an isolated job uses the fixed runtime boundary and no host mounts", () => {
  const args = containerArguments({ name: "test-code", image: "local/runner:basic", runtime: "runsc", wallMs: 3500 })
  for (const [flag, value] of Object.entries({
    "--runtime": "runsc", "--cap-drop": "ALL", "--security-opt": "no-new-privileges", "--network": "none",
    "--user": "65534:65534", "--pids-limit": "48", "--cpus": "1", "--memory": "512m", "--memory-swap": "512m",
    "--log-driver": "none", "--entrypoint": "/usr/bin/timeout",
  })) assert.equal(args[args.indexOf(flag) + 1], value, flag)
  for (const flag of ["--read-only", "--rm", "--pull=never"]) assert.ok(args.includes(flag))
  for (const flag of ["--privileged", "--volume", "--mount", "--env", "--env-file"]) assert.ok(!args.includes(flag))
  assert.ok(args.includes("4s"))
})

test("client cannot select images, enable egress or raise resource caps", () => {
  const oversized = readJob(job({ image: "remote/unknown", limits: { network: false, wallTimeMs: 600000, maxOutputChars: 99_000_000 } }), ["python"])
  assert.equal(oversized.wallMs, 60_000)
  assert.equal(oversized.maxOutputBytes, 160_000)
  assert.equal(oversized.image, undefined)
  assert.throws(() => readJob(job({ limits: { network: true } }), ["python"]), /INVALID_JOB_CONTRACT/)
  assert.throws(() => readJob(job({ language: "--privileged" }), ["python"]), /RUNNER_LANGUAGE_UNAVAILABLE/)
  assert.throws(() => readJob(job({ code: "x".repeat(80_001) }), ["python"]), /INVALID_SOURCE/)
  assert.throws(() => readJob(job({ stdin: "x".repeat(200_001) }), ["python"]), /INVALID_STDIN/)
  assert.throws(() => createCodeRunner({ ...config, token: "short" }), /TOKEN/)
  assert.throws(() => createCodeRunner({ ...config, image: "-arbitrary" }), /image/)
})

async function serve(t, run) {
  const server = createCodeRunner(config, run)
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = "http://127.0.0.1:" + server.address().port
  const send = (body = job(), signal) => fetch(url + "/execute", {
    method: "POST", headers: { authorization: "Bearer " + token }, body: JSON.stringify(body), signal,
  })
  return { url, send }
}

test("invalid requests and auth never reach the container launcher", async t => {
  const { url, send } = await serve(t, () => assert.fail("unexpected launcher"))
  assert.equal((await fetch(url + "/execute", { method: "POST", body: "{}" })).status, 401)
  const caps = await fetch(url + "/capabilities", { headers: { authorization: "Bearer " + token } }).then(response => response.json())
  assert.equal(caps.version, 1)
  assert.ok(caps.languages.includes("java"))
  assert.equal((await send(job({ version: 2 }))).status, 400)
  assert.equal((await send(job({ language: "swift" }))).status, 422)
})

test("concurrency rejection, disconnect cancellation and later admission", async t => {
  const events = new AbortController()
  let calls = 0
  let started
  const active = new Promise(resolve => { started = resolve })
  let stopped
  const stop = new Promise(resolve => { stopped = resolve })
  const { send } = await serve(t, async (input, _config, signal) => {
    assert.equal(input.code, "print(42)")
    if (++calls === 1) {
      started()
      await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }))
      stopped()
    }
    return { ok: true, exitCode: 0, stdout: "42\n", stderr: "", durationMs: 2 }
  })
  const first = send(job(), events.signal)
  const rejected = assert.rejects(first, { name: "AbortError" })
  await active
  assert.equal((await send()).status, 429)
  events.abort()
  await rejected
  await stop
  const response = await send()
  assert.equal(response.status, 200)
  assert.equal((await response.json()).stdout, "42\n")
  assert.equal(calls, 2)
})

const fixed = [
  ["python", "a, b = map(int, input().split())\nprint(a + b)", "18 24", "42"],
  ["javascript", "console.log([...Array(7)].reduce((n, _, i) => n + i * 2, 0));", "", "42"],
  ["typescript", "type Pair = [number, number]; const a: Pair = [17, 25]; console.log(a[0] + a[1]);", "", "42"],
  ["c", "#include <stdio.h>\nint main(void){puts(\"42\");return 0;}", "", "42"],
  ["cpp", "#include <iostream>\nint main(){std::cout << 42 << '\\n';}", "", "42"],
  ["go", 'package main\nimport "fmt"\nfunc main(){fmt.Println(42)}', "", "42"],
  ["bash", "read x y; printf '%s\\n' \"$((x+y))\"", "20 22", "42"],
]
const sandboxEntrypoint = fileURLToPath(new URL("./job.py", import.meta.url))
for (const [language, code, stdin, expected] of fixed) {
  test(`real toolchain smoke for trusted ${language} fixture`, t => {
    const tool = { c: "gcc", cpp: "g++", go: "go", bash: "bash" }[language]
    const available = tool === "go"
      ? /^go version go/u.test(spawnSync(tool, ["version"], { encoding: "utf8" }).stdout || "")
      : !tool || spawnSync(tool, ["--version"], { stdio: "ignore" }).error?.code !== "ENOENT"
    if (!available) {
      t.skip(`${tool} is unavailable on this test host`)
      return
    }
    const cwd = mkdtempSync(join(tmpdir(), "malik-trusted-fixture-"))
    t.after(() => rmSync(cwd, { recursive: true, force: true }))
    const result = spawnSync("python3", ["-I", sandboxEntrypoint], {
      cwd, input: JSON.stringify({ language, code, stdin }), encoding: "utf8", timeout: 45_000,
      env: { PATH: dirname(process.execPath) + ":" + process.env.PATH },
    })
    assert.equal(result.status, 0, result.stderr || String(result.error || ""))
    assert.equal(result.stdout.trim(), expected)
  })
}
