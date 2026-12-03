import { readFileSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const asset = new URL("../assets/auth-video/", import.meta.url);
const target = fileURLToPath(new URL("../public/videos/malik-auth-original.mp4", import.meta.url));
const expected = "e6871d4fca30f70965c32ee9cae2a64326fa4adfcbabeb3ec2fcc13244825874";
const parts = Array.from({ length: 17 }, (_, i) => readFileSync(new URL("part-" + String(i).padStart(2, "0") + ".bin", asset)));
const video = Buffer.concat(parts);
if (video.length !== 13164104 || createHash("sha256").update(video).digest("hex") !== expected) {
  throw new Error("Malik AI original auth video is corrupt; refusing to build");
}
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target + ".tmp", video);
renameSync(target + ".tmp", target);
console.log("PASS Malik AI auth video: 13164104 bytes, original SHA-256 verified");
