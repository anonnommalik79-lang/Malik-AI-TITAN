import {spawnSync} from "node:child_process";
import {resolve} from "node:path";
const root=resolve(process.cwd(),".malik-motion");
const run=(cmd,args)=>spawnSync(cmd,args,{stdio:"inherit",timeout:180000});
if(process.env.MALIK_MOTION_INSTALL==="0") process.exit(0);
const created=run("python3",["-m","venv",root]);
if(created.status!==0){console.warn("Malik Motion unavailable: Python venv missing");process.exit(0);}
const install=run(resolve(root,"bin/python"),["-m","pip","install","--disable-pip-version-check","-r","scripts/procedural-video/requirements.txt"]);
if(install.status!==0) console.warn("Malik Motion unavailable: dependency installation failed");
else console.log("Malik Motion dependencies installed");
