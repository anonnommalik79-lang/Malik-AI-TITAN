import assert from "node:assert/strict"
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises"
import { resolve, join } from "node:path"
import { pathToFileURL } from "node:url"
const root=await mkdtemp(join(resolve(process.env.MOTION_TEST_ROOT||"."),"motion-planner-"))
try{
  const source=await readFile(new URL("../lib/media/motion-storyboard.ts",import.meta.url),"utf8")
  const target=join(root,"planner.ts")
  await writeFile(target,source.replace(/from "@\/lib\/(?:ai\/providers|ai\/free-mode|limits\/rate-limit)"/g,'from "./stubs.mjs"').replace(/^import type .* from "@\/lib\/ai\/types"\s*$/m,"").replace('from "./motion-brief"', 'from "./motion-brief.ts"'))
  await writeFile(join(root, "motion-brief.ts"), await readFile(new URL("../lib/media/motion-brief.ts", import.meta.url)))
  await writeFile(join(root,"stubs.mjs"),`
    export const providersForTask=()=>globalThis.motionProviders
    export const applyFreeModeRequest=x=>x
    export const checkUsageLimit=async x=>{globalThis.motionQuota=x;return {ok:globalThis.motionAllowed,code:"TEST_LIMIT"}}
    export const recordChatUsage=async (...args)=>{globalThis.motionUsage=args}
  `)
  const {parseMotionStoryboard,planMotionStoryboard,boundedCompletion,composeDetailedMotion}=await import(pathToFileURL(target).href)
  const shape={type:"circle",x:0.4,y:0.4,w:0.2,h:0.2,color:"#FFAABB",toX:0.7}
  const plan={scenes:[{caption:"TON 618",background:"001122",objects:Array.from({length:8},()=>({...shape}))}]}
  const json=JSON.stringify(plan)
  assert.ok((json.match(/,/g)||[]).length>=35)
  assert.equal(parseMotionStoryboard(json)[0].objects[0].color,"FFAABB")
  assert.ok(parseMotionStoryboard("Here is the JSON:\n"+json))
  assert.equal(parseMotionStoryboard(JSON.stringify({scenes:[{...plan.scenes[0],objects:[{...shape,type:"eval"},shape]}]})),null)
  assert.equal(parseMotionStoryboard(JSON.stringify({scenes:[{...plan.scenes[0],objects:[{...shape,x:20},shape]}]})),null)
  const strictShape={...shape,toX:null,toY:null,endScale:null,spin:null,text:null}
  const strictProgram={audio:"cinematic",scenes:[{caption:"City",background:"001122",objects:[strictShape,{...strictShape,x:.7}]}]}
  const normalized=parseMotionStoryboard(JSON.stringify(strictProgram))
  assert.ok(normalized)
  assert.equal(normalized[0].objects[0].toX,undefined)
  assert.equal(parseMotionStoryboard(JSON.stringify({...strictProgram,scenes:[{...strictProgram.scenes[0],objects:[{...strictShape,type:"eval"},strictShape]}]})),null)
  let calls=[]
  const provider=(id,output)=>({id,healthCheck:()=>({configured:true}),sendMessage:async request=>{calls.push(id);assert.equal(request.task,"chat");assert.equal(request.plan,"owner");return {success:true,output,usage:{total_tokens:100}}}})
  globalThis.motionProviders=[provider("cerebras","invalid"),provider("groq",json)]
  globalThis.motionAllowed=true
  const scenes=await planMotionStoryboard("TON 618",15,"test","owner",new AbortController().signal)
  assert.equal(scenes[0].kind,"storyboard");assert.deepEqual(calls,["cerebras","groq"])
  assert.equal(globalThis.motionQuota.allowLocalChatLimit,true)
  assert.deepEqual(globalThis.motionUsage,["test","owner","chat",100])
  let formats=[]
  globalThis.motionProviders=[{id:"groq",healthCheck:()=>({configured:true}),sendMessage:async request=>{
    formats.push(request.metadata.motionPlain?"plain":request.metadata.motionSchema?"strict":"object")
    if(formats.length===1)throw Object.assign(new Error("fixture 400"),{status:400})
    return {success:true,output:JSON.stringify(strictProgram),usage:{total_tokens:100}}
  }}]
  assert.ok(await planMotionStoryboard("Create a new city",15,"test","owner",new AbortController().signal))
  assert.deepEqual(formats,["strict","plain"])
  globalThis.motionProviders=[{id:"groq",healthCheck:()=>({configured:true}),sendMessage:async request=>{
    const shotSchema = request.metadata.motionSchema.properties.scenes.items.properties
    assert.ok(shotSchema.headline && shotSchema.camera && shotSchema.transition && shotSchema.weight)
    assert.deepEqual(shotSchema.cutSound.anyOf[0].enum, ["lead-in","impact","breath"])
    assert.match(request.messages[0].content, /Cut on an action/)
    assert.ok(shotSchema.objects.items.properties.type.enum.includes("path"))
    assert.ok(shotSchema.objects.items.properties.points)
    return {success:true,output:JSON.stringify({scenes:[{caption:"Pour gently",headline:"From bean to cup",background:"301D29",
      weight:null,transition:"wipe",cutSound:"impact",camera:{x:.52,y:.55,zoom:1.15},objects:[
        {...strictShape,type:"path",points:[[.2,0],[.9,.8]],rotation:null,opacity:.8},
        {...strictShape,type:"arrow",x:.7,rotation:45,points:null,opacity:null}
      ]}]})}
  }}]
  const expressive = (await planMotionStoryboard("Brew coffee",12,"test","owner",new AbortController().signal))[0]
  assert.equal(expressive.headline,"From bean to cup"); assert.equal(expressive.weight,undefined)
  assert.equal(expressive.camera.zoom,1.15); assert.equal(expressive.transition,"wipe")
  assert.equal(expressive.cutSound,"impact")
  const beat = cutSound => parseMotionStoryboard(JSON.stringify({scenes:[{ ...plan.scenes[0], cutSound }]}))
  assert.equal(beat(null)[0].cutSound,undefined)
  assert.equal(beat("lead-in")[0].cutSound,"lead-in")
  assert.equal(beat("breath")[0].cutSound,"breath")
  assert.equal(beat("external-track"),null)
  assert.equal(expressive.objects[0].points.length,2); assert.equal(expressive.objects[1].points,undefined)
  assert.equal(parseMotionStoryboard(JSON.stringify({scenes:[{caption:"Broken",background:"301D29",objects:[
    {...shape,type:"polygon",points:[[0,0],[1,1]]},shape]}]})),null)
  assert.equal(parseMotionStoryboard(JSON.stringify({scenes:[{caption:"Broken",background:"301D29",objects:[
    {...shape,type:"path",points:[[0,0],[1,2]]},shape]}]})),null)
  globalThis.motionProviders=[{id:"groq",healthCheck:()=>({configured:true}),sendMessage:async request=>{
    assert.match(request.messages[0].content, /16:9 canvas/)
    assert.match(request.messages[0].content, /voice-over for the shots in kk-KZ/)
    assert.ok(request.metadata.motionSchema.properties.scenes.items.properties.narration)
    return {success:true,output:JSON.stringify({ scenes:[{ ...plan.scenes[0], narration: "Жұлдыздың жарығы кеңістікке таралады." }] })}
  }}]
  const narrated = await planMotionStoryboard("16:9 қазақша дыбыстау", 8, "test", "owner", new AbortController().signal)
  assert.equal(narrated[0].narration, "Жұлдыздың жарығы кеңістікке таралады.")
  const shot = (caption, narration, weight) => ({...plan.scenes[0], caption, narration, weight})
  const opening = shot("Открытие", undefined, 1)
  const middle = shot("Поворот", "Лунный модуль меняет курс.", 3)
  const finish = shot("Посадка", "Опоры касаются поверхности Луны.", 3)
  const longSilent = shot("Вторая половина", undefined, 6)
  const prompt = "Сделай видео кодом с русской озвучкой"
  const checkVoice = (shots, seconds = 12) => {
    globalThis.motionProviders = [provider("groq", JSON.stringify({scenes: shots}))]
    return planMotionStoryboard(prompt, seconds, "test", "owner", new AbortController().signal)
  }
  assert.ok(await checkVoice([opening, middle, finish]))
  assert.ok(await checkVoice([middle, finish, opening]))
  assert.equal(await checkVoice([middle, opening, finish]), null, "never drop an interior line")
  assert.equal(await checkVoice([middle, finish, longSilent]), null, "weight, not shot count, determines coverage")
  assert.equal(await checkVoice([opening, middle, opening], 6), null, "the two quiet edges cannot exceed one third combined")
  assert.equal(await checkVoice([opening, middle, finish], 20), null, "reject a long unvoiced edge even with good total coverage")
  console.log("PASS planned narration covers main shots and tolerates only brief quiet edges")
  const {motionStoryMinimum}=await import(pathToFileURL(join(root,"motion-brief.ts")).href)
  for(const short of ["Кира Великий: начало","Кира Великий","кира великий","Сделай видео про Киру Великого","Аполлон-11","Apollo 11","Жанна д’Арк","Jeanne d'Arc","Astra: The Beginning","Арман: басталуы"]){
    assert.equal(motionStoryMinimum(short,10),3,short)
    assert.equal(motionStoryMinimum(short,8),2,short)
  }
  for(const single of ["Кира Великий: начало — один план","Кира Великий: начало, один непрерывный план","простая схема: начало","Ocean sunset","Синий шар","iPhone 16","Аполлон-11 — один план","Аполлон-13","Видеокарта RTX 5090"]){
    assert.equal(motionStoryMinimum(single,10),0,single)
  }
  const genericOrb = {...plan.scenes[0], caption:"Кира Великий: начало",objects:[{...shape,type:"orb"}, {...shape,type:"particles"}]}
  const storyShots=[
    {...plan.scenes[0],caption:"Зал",background:"0C161C",world:{environment:"city",light:"dawn",framing:"wide",seed:17}},
    {...plan.scenes[0],caption:"Выбор",background:"182533",objects:[{...shape,type:"rect",material:"steel"}, {...shape,type:"ellipse"}]},
    {...plan.scenes[0],caption:"Новый путь",background:"72604F",world:{environment:"alpine",light:"dawn",framing:"wide",seed:18}},
  ]
  let storyCalls=0
  globalThis.motionProviders=[{id:"groq",healthCheck:()=>({configured:true}),sendMessage:async request=>{
    storyCalls++
    assert.match(request.messages[0].content,/short story title is a complete creative brief/)
    if(storyCalls===2)assert.match(request.messages.at(-1).content,/brief:story-shots/)
    return {success:true,output:JSON.stringify({scenes:storyCalls===1?[genericOrb]:storyShots})}
  }}]
  assert.equal((await planMotionStoryboard("кира великий",10,"test","owner",new AbortController().signal)).length,3)
  assert.equal(storyCalls,2)
  for(const weak of [[genericOrb,genericOrb,genericOrb],storyShots.map((s,i)=>({...s,weight:i===0?8:1}))]){
    globalThis.motionProviders=[provider("groq",JSON.stringify({scenes:weak}))]
    assert.equal(await planMotionStoryboard("Кира Великий: начало",10,"test","owner",new AbortController().signal),null)
  }
  globalThis.motionProviders=[provider("groq",JSON.stringify({scenes:[genericOrb]}))]
  assert.ok(await planMotionStoryboard("Кира Великий: начало — один план",10,"test","owner",new AbortController().signal))
  console.log("PASS short names and story titles: repair a single orb, reject repeated decoration or lopsided pacing, honor explicit single take")
  const keyframes = [{ at: 0, x: .2, y: .5 }, { at: .5, x: .5, y: .2 }, { at: 1, x: .8, y: .5 }]
  const tracked = times => JSON.stringify({ scenes: [{ ...plan.scenes[0], objects: [{ ...shape, keyframes: times, interpolation: "spline" }, shape] }] })
  assert.deepEqual(parseMotionStoryboard(tracked(keyframes))[0].objects[0].keyframes, keyframes)
  assert.equal(parseMotionStoryboard(tracked([keyframes[0], keyframes[2], keyframes[1]])), null)
  const lunar = { caption: "Eagle and the crew", background: "0C111A",
    world: { environment: "lunar", framing: "close", light: "night", seed: 1969 },
    objects: [{ ...shape, type: "lunar_lander" }, { ...shape, type: "lunar_astronaut" }] }
  let apolloAttempts = 0
  const wrongApollo = storyShots.map(scene => ({...scene, caption:"Apollo 11"}))
  const lunarBackdropOnly = [{...lunar,objects:[]}, ...storyShots.slice(1)]
  const tinyLander = [{...lunar,objects:[{...lunar.objects[0],w:.01,h:.01}]}, ...storyShots.slice(1)]
  for (const shots of [wrongApollo, lunarBackdropOnly, tinyLander]) {
    globalThis.motionProviders=[provider("groq",JSON.stringify({scenes:shots}))]
    assert.equal(await planMotionStoryboard("Аполлон-11",10,"test","owner",new AbortController().signal),null)
  }
  globalThis.motionProviders=[{id:"groq",healthCheck:()=>({configured:true}),sendMessage:async request=>{
    apolloAttempts++
    if(apolloAttempts===2)assert.match(request.messages.at(-1).content,/brief:apollo-subject/)
    return {success:true,output:JSON.stringify({scenes:apolloAttempts===1?wrongApollo:[...storyShots.slice(0,2),lunar]})}
  }}]
  const apollo=await planMotionStoryboard("Apollo 11",10,"test","owner",new AbortController().signal)
  assert.equal(apolloAttempts,2)
  assert.equal(apollo[2].objects[0].type,"lunar_lander")
  console.log("PASS bare Apollo 11 title: repair wrong artwork; reject captions, empty lunar backdrops and tiny stand-ins")
  assert.deepEqual(parseMotionStoryboard(JSON.stringify({scenes:[lunar]}))[0].objects.map(o=>o.type), ["lunar_lander","lunar_astronaut"])
  assert.equal(parseMotionStoryboard(JSON.stringify({scenes:[{...lunar, world:{...lunar.world,environment:"city"}}]})), null)
  const coast = { caption: "Sunset coast", background: "113049", objects: [],
    world: { environment: "ocean", framing: "wide", light: "dusk", seed: 55 } }
  assert.equal(parseMotionStoryboard(JSON.stringify({scenes:[coast]}))[0].world.environment, "ocean")
  assert.equal(parseMotionStoryboard(JSON.stringify({scenes:[{...coast, world:{...coast.world, url:"https://example.invalid/map"}}]})), null)
  assert.equal(parseMotionStoryboard(JSON.stringify({scenes:[{...coast, world:{...coast.world, environment:"studio"}}]})), null)
  globalThis.motionProviders=[provider("cerebras",json),provider("groq",JSON.stringify({scenes:[coast]}))]
  const realistic = await planMotionStoryboard("Create a photorealistic coastal scene",8,"test","owner",new AbortController().signal)
  assert.equal(realistic[0].world.environment, "ocean")
  globalThis.motionProviders=[provider("groq",json)]
  assert.equal(await planMotionStoryboard("Фотореалистичный космос",8,"test","owner",new AbortController().signal), null)
  const watch = composeDetailedMotion("Фотореалистичный CGI механических наручных часов. 16:9. Три разных плана. Музыка. Без диктора. Без надписей.")
  assert.ok(watch); assert.equal(watch.scenes.length,3)
  assert.ok(watch.scenes.every(s=>s.world.environment==="studio"))
  assert.ok(watch.scenes[0].objects.some(o=>o.type==="dial"))
  assert.ok(watch.scenes[2].objects.some(o=>o.material==="glass"))
  assert.equal(watch.audio,"ambient")
  const titanium=composeDetailedMotion("Реклама матовых титановых часов 16:9 без музыки")
  assert.ok(titanium); assert.equal(titanium.audio,"silent")
  const headphones=composeDetailedMotion("Фотореалистичные керамические наушники 16:9")
  assert.ok(headphones.scenes[0].objects.some(o=>o.material==="ceramic"))
  assert.ok(composeDetailedMotion("Studio ad for white ceramic headphones, 16:9").scenes[0].objects.some(o=>o.material==="ceramic"))
  assert.ok(composeDetailedMotion("Студийные наушники из керамики, 16:9").scenes[0].objects.some(o=>o.material==="ceramic"))
  for(const [prompt,environment] of [["Фотореалистичный океан","ocean"],["Фотореалистичный город","city"],["Фотореалистичная спиральная галактика","galaxy"]]){
    assert.ok(composeDetailedMotion(prompt).scenes.every(s=>s.world.environment===environment))
  }
  assert.equal(composeDetailedMotion("Фотореализм про TON 618"),null)
  assert.equal(composeDetailedMotion("Фотореалистичные часы с озвучкой"),null)
  assert.equal(composeDetailedMotion("Нарисуй простую схему"),null)
  const nullableFields = JSON.stringify({scenes:[{...plan.scenes[0],objects:[{...shape,endOpacity:null,orbit:null,count:null},shape]}]})
  assert.ok(parseMotionStoryboard(nullableFields))
  globalThis.motionAllowed=false;calls=[]
  assert.equal(await planMotionStoryboard("TON 618",15,"test","owner",new AbortController().signal),null)
  assert.deepEqual(calls,[])
  const controller=new AbortController()
  const pending=boundedCompletion(new Promise(()=>{}),controller.signal)
  controller.abort()
  await assert.rejects(pending,/deadline/)
  console.log("PASS: safe schema, detailed worlds, strict realism routing, provider fallback, quota, cancellation")
}finally{await rm(root,{recursive:true,force:true})}
