import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { frameBridge, renderWorker } from "@/lib/code-video/sandbox-runtime"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

let threeSource: Promise<string> | undefined
export async function GET(request: Request) {
  const three = new URL(request.url).searchParams.get("webgl") === "1"
  const sources = {
    worker: `(${renderWorker.toString()})();`,
    three: three ? await (threeSource ??= readFile(join(process.cwd(), "node_modules/three/build/three.min.js"), "utf8").catch(error => {
      threeSource = undefined
      throw error
    })) : "",
  }
  const script = `(${frameBridge.toString()})(${JSON.stringify(sources).replaceAll("<", "\\u003c")});`
  const hash = createHash("sha256").update(script).digest("base64")
  const csp = `default-src 'none'; script-src 'sha256-${hash}' 'unsafe-eval'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts`
  return new Response(`<!doctype html><meta charset="utf-8"><script>${script}</script>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": csp,
      "Cache-Control": "private, no-cache",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
