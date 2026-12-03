import "./prepare-auth-video.mjs";
import {rmSync} from "node:fs";
import {resolve} from "node:path";
// Only generated Python environments: Next must never traverse venv symlinks.
for(const dir of [".video-venv",".malik-motion"]){
  rmSync(resolve(process.cwd(),dir),{recursive:true,force:true});
}
console.log("Malik Motion: generated runtimes removed before Next compilation");
