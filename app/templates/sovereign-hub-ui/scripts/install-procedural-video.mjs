import {spawnSync} from "node:child_process";
import {resolve,join,delimiter} from "node:path";
import {mkdirSync,readdirSync,rmSync,writeFileSync} from "node:fs";
const root=resolve(process.cwd(),".malik-motion");
const python=join(root,"bin/python");
const arch=process.arch==="arm64"?"aarch64-linux-gnu":"x86_64-linux-gnu";
const gl=join(root,"gl");
const env={...process.env,LD_LIBRARY_PATH:[join(gl,"usr/lib",arch),join(gl,"lib",arch),process.env.LD_LIBRARY_PATH].filter(Boolean).join(delimiter)};
const run=(cmd,args,opts={})=>spawnSync(cmd,args,{stdio:"inherit",timeout:180000,env,...opts});
const unavailable=reason=>{console.error("Malik Motion unavailable: "+reason);process.exit(process.env.MALIK_MOTION_STRICT==="1"?1:0);};
if(process.env.MALIK_MOTION_INSTALL==="0" || (process.env.VERCEL==="1" && process.env.MALIK_MOTION_STRICT!=="1")){console.log("Malik Motion: local CPU runtime not installed on this host");process.exit(0);}
mkdirSync(root,{recursive:true});
rmSync(join(root,"ready"),{force:true});
if(run("python3",["-m","venv","--copies",root]).status!==0)unavailable("Python venv missing");
if(run(python,["-m","pip","install","--disable-pip-version-check","-r","scripts/procedural-video/requirements.txt"]).status!==0)unavailable("Python dependencies failed");
const probe=()=>run(python,["-c","import skia, numpy, imageio_ffmpeg; s=skia.Surface(32,32); s.getCanvas().clear(skia.ColorRED); print('Skia CPU render OK:',skia.__version__,imageio_ffmpeg.get_ffmpeg_exe())"]).status===0;
if(!probe()){
 if(process.platform!=="linux")unavailable("Skia import failed on non-Linux host");
 const packages=join(root,"debs");
 mkdirSync(packages,{recursive:true});mkdirSync(gl,{recursive:true});
 const required=["libegl1","libgl1","libglvnd0","libglx0","libx11-6","libxcb1","libxau6","libxdmcp6","libbsd0","libmd0","libexpat1"];
 // Use the host distribution's signed APT repositories; no sudo and no GPU drivers.
 if(run("apt-get",["download",...required],{cwd:packages}).status!==0)unavailable("APT download failed (host package indexes required)");
 for(const name of readdirSync(packages).filter(n=>n.endsWith(".deb"))){
   if(run("dpkg-deb",["-x",join(packages,name),gl]).status!==0)unavailable("GL library extraction failed");
 }
 if(!probe())unavailable("Skia import or CPU drawing still fails after GL extraction");
}
// Do not mark a broken renderer ready or ship a new build that only imports Skia.
if(run(python,["scripts/procedural-video/verify_cinematic.py"],{env:{...env,OPENBLAS_NUM_THREADS:"1",OMP_NUM_THREADS:"1"}}).status!==0){
  console.error("Malik Motion cinematic release gate failed");
  process.exit(1);
}
writeFileSync(join(root,"ready"),"skia-runtime-v1\n");
console.log("Malik Motion Skia runtime verified");
// Malik Montage shares the runtime. Its gate never blocks Motion: a failure only
// leaves Montage switched off on this build (montageRuntime reads the marker).
rmSync(join(root,"montage-ready"),{force:true});
if(process.env.MALIK_MONTAGE_GATE!=="0"&&run(python,["scripts/montage/verify_montage.py"],{env:{...env,OPENBLAS_NUM_THREADS:"1",OMP_NUM_THREADS:"1",PYTHONIOENCODING:"utf-8"},timeout:600000}).status===0){
  writeFileSync(join(root,"montage-ready"),"montage-v1\n");
  console.log("Malik Montage renderer verified");
}else console.error("Malik Montage render gate failed: Montage stays disabled on this build");
