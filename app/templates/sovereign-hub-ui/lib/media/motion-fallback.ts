type Lang = "ru" | "kk" | "en"

const briefs = {
  ton: {
    kind: "ton",
    titles: {
      ru: ["TON 618", "Аккреционный диск", "Гравитационная линза", "Свет у края тени", "Солнечная система", "Тень TON 618"],
      kk: ["TON 618", "Аккрециялық диск", "Гравитациялық линза", "Көлеңке шетіндегі жарық", "Күн жүйесі", "TON 618 көлеңкесі"],
      en: ["TON 618", "Accretion disk", "Gravitational lens", "Light at the edge", "Solar System", "The shadow of TON 618"],
    },
  },
  magnetar: {
    kind: "magnetar",
    titles: {
      ru: ["Магнетар", "Магнитное поле", "Вспышка"],
      kk: ["Магнетар", "Магнит өрісі", "Жарқыл"],
      en: ["Magnetar", "Magnetic field", "Flare"],
    },
  },
  football: {
    kind: "football",
    titles: {
      ru: ["Разбег", "Удар", "Гол!"],
      kk: ["Екпін", "Соққы", "Гол!"],
      en: ["Run-up", "The shot", "Goal!"],
    },
  },
  orbit: {
    kind: "orbit",
    titles: {
      ru: ["Орбитальное движение", "Плоскость орбиты", "Траектория"],
      kk: ["Орбиталық қозғалыс", "Орбита жазықтығы", "Траектория"],
      en: ["Orbital motion", "The orbital plane", "Trajectory"],
    },
  },
  wave: {
    kind: "wave",
    titles: {
      ru: ["Волновое движение", "Амплитуда", "Волна во времени"],
      kk: ["Толқын қозғалысы", "Амплитуда", "Толқынның өзгеруі"],
      en: ["Wave motion", "Amplitude", "A wave over time"],
    },
  },
  ad: {
    kind: "ad",
    titles: {
      ru: ["Представляем", "В центре внимания", "Узнайте больше"],
      kk: ["Таныстырамыз", "Назарда", "Толығырақ"],
      en: ["Introducing", "In focus", "Discover more"],
    },
  },
} as const

const scaleLabels = {
  ru: ["Тень TON 618 и орбита Нептуна", "Орбиты показаны с увеличением"],
  kk: ["TON 618 көлеңкесі және Нептун орбитасы", "Орбиталар үлкейтіліп көрсетілген"],
  en: ["TON 618's shadow and Neptune's orbit", "Planetary orbits enlarged"],
} as const

const shotTransitions = ["fade", "fade", "flash", "wipe", "fade", "fade"] as const

// Local procedural scene grammar, not a prerecorded video. Each selected
// architecture style composes animated primitive objects on a shared canvas.
type CityStyle = "settlement" | "ancient" | "medieval" | "industrial" | "modern" | "future"
const cityStyles: CityStyle[] = ["settlement","ancient","medieval","industrial","modern","future"]
const cityNames: Record<CityStyle, Record<Lang,string>> = {
  settlement:{ru:"Первые поселения",kk:"Алғашқы қоныстар",en:"Early settlement"},
  ancient:{ru:"Древний город",kk:"Ежелгі қала",en:"Ancient city"},
  medieval:{ru:"Средневековый город",kk:"Ортағасырлық қала",en:"Medieval city"},
  industrial:{ru:"Промышленная эпоха",kk:"Өнеркәсіп дәуірі",en:"Industrial era"},
  modern:{ru:"Современный мегаполис",kk:"Қазіргі мегаполис",en:"Modern metropolis"},
  future:{ru:"Город будущего",kk:"Болашақ қаласы",en:"Future city"},
}
const cityPatterns: Record<CityStyle, RegExp> = {
  settlement:/первобыт|поселени|қоныс|settlement|prehistoric|village/iu,
  ancient:/древн|антич|ежелгі|ancient|antiquity/iu,
  medieval:/средневек|замок|ортағасыр|medieval|castle/iu,
  industrial:/промышлен|индустри|өнеркәсіп|industrial|factory/iu,
  modern:/современн|мегаполис|қазіргі|modern|metropolis|skyscraper/iu,
  future:/футур|будущ|болашақ|futur|cyberpunk/iu,
}
type Shape = {type:string;x:number;y:number;w:number;h:number;color:string;toX?:number;toY?:number;endScale?:number;opacity?:number;endOpacity?:number;count?:number;points?:number[][];text?:string}
const shape = (type:string,x:number,y:number,w:number,h:number,color:string,extra:Partial<Shape>={}):Shape=>({type,x,y,w,h,color,...extra})
const triangle = [[0,1],[.5,0],[1,1]]
function cityScene(style:CityStyle,lang:Lang,seed:number,shot:number) {
  const palette:Record<CityStyle,string[]> = {
    settlement:["496C75","D7AF65","5E6943","845937","E5C999"],
    ancient:["A87E51","FFD794","715D48","C2A36F","F5E0BC"],
    medieval:["304565","B0C7DB","344B54","68788B","D0D9DB"],
    industrial:["302D35","C87947","4C4443","85554B","E0AD79"],
    modern:["132949","8CA9D7","263A58","4876A4","B0D5EA"],
    future:["101326","AC79FF","191D39","604E99","8DF4F0"],
  }
  const [sky,sun,ground,wall,accent]=palette[style]
  const objects:Shape[]=[
    shape("glow",.76,.25,.64,.42,sun,{toX:.63,opacity:.65}),
    shape("orb",.76,.25,.12,.08,sun,{toX:.63,toY:.21}),
    shape("polygon",.5,.57,1,.32,ground,{points:[[0,1],[0,.5],[.18,.12],[.35,.6],[.55,0],[.78,.46],[1,.18],[1,1]]}),
    shape("rect",.5,.82,1,.36,ground),
  ]
  const building=(x:number,w:number,height:number,col:string)=>shape("rect",x,.78-height/2,w,height,col,{endOpacity:1,opacity:.8})
  if(style==="settlement"){
    for(let i=0;i<3;i++){
      const x=.22+i*.28
      objects.push(building(x,.19,.15,wall),shape("polygon",x,.61,.25,.13,accent,{points:triangle}))
    }
    objects.push(shape("glow",.52,.76,.21,.12,"FFAC4A",{endScale:1.6}),shape("particles",.52,.66,.12,.21,"FFD4A0",{count:20}))
  }else if(style==="ancient"){
    objects.push(building(.49,.68,.13,wall),shape("polygon",.49,.46,.76,.15,accent,{points:triangle}))
    for(let i=0;i<5;i++)objects.push(building(.23+i*.13,.055,.25,accent))
    objects.push(shape("rect",.49,.54,.76,.035,accent),shape("rect",.49,.76,.79,.035,accent))
  }else if(style==="medieval"){
    objects.push(building(.5,.58,.32,wall),building(.2,.14,.47,accent),building(.8,.14,.47,accent),
      shape("polygon",.2,.29,.2,.15,wall,{points:triangle}),shape("polygon",.8,.29,.2,.15,wall,{points:triangle}),
      shape("rect",.5,.69,.13,.18,sky))
    for(let i=0;i<5;i++)objects.push(shape("rect",.29+i*.105,.44,.05,.06,accent))
  }else if(style==="industrial"){
    objects.push(building(.39,.57,.23,wall),building(.16,.095,.43,accent),building(.67,.09,.49,wall),
      shape("particles",.17,.31,.19,.29,accent,{count:28,opacity:.55}),
      shape("particles",.67,.25,.21,.32,accent,{count:36,opacity:.55}))
    for(let i=0;i<3;i++)objects.push(shape("rect",.29+i*.16,.66,.09,.08,sun))
    objects.push(shape("rect",.16,.82,.23,.055,accent,{toX:.81}))
  }else{
    for(let i=0;i<5;i++){
      const height=.22+((seed+i*7)%5)*.067+(style==="future"?.09:0)
      const x=.12+i*.19
      objects.push(building(x,.14,height,i%2?wall:accent),
        shape("grid",x,.78-height/2,.10,height*.88,style==="future"?"A4F8FF":"E8F4FF",{count:12,opacity:.6}))
    }
    objects.push(shape("rect",.1,.84,.20,.035,sun,{toX:.9}),shape("flare",.1,.84,.26,.075,sun,{toX:.9,opacity:.75}))
  }
  // Foreground travel is a genuine moving layer, separate from the caption.
  if(objects.length<=16)objects.push(shape("circle",.09,.79,.023,.018,accent,{toX:.86}),shape("rect",.09,.82,.017,.035,accent,{toX:.86}))
  if(objects.length<18)objects.push(shape("text",.5,.92,.9,.046,"FFFFFF",{text:cityNames[style][lang]}))
  return {kind:"storyboard" as const,caption:cityNames[style][lang],background:sky,objects,
    camera:{x:shot%2?.56:.43,y:.52,zoom:1.1+shot%3*.07},
    transition:shot%3===1?"cut" as const:"fade" as const}
}
export function composeCityProgram(prompt:string,lang:Lang){
  const urban=/город|цивилизаци|архитектур|мегаполис|қала|city|cities|civilization|civilisation|architecture|metropolis|castle|поселени/iu.test(prompt)
  if(!urban)return null
  const chosen=cityStyles.map(style=>({style,index:prompt.search(cityPatterns[style])})).filter(x=>x.index>=0).sort((a,b)=>a.index-b.index).map(x=>x.style)
  const timeline=/развит|эволюц|эпох|истори|ғасыр|evolution|history|timeline|eras/iu.test(prompt)
  const styles=timeline&&chosen.length<2?cityStyles:chosen
  // Do not invent an unrelated subject or pretend this is arbitrary AI art.
  if(!styles.length)return null
  const seed=Array.from(prompt).reduce((n,ch)=>(n+ch.codePointAt(0)!)%997,0)
  return {audio:"cinematic" as const,scenes:styles.map((style,i)=>cityScene(style,lang,seed,i))}
}

export function localMotionProgram(prompt: string) {
  const lang: Lang = /[әғқңөұүһі]|бейне|жаса/iu.test(prompt) ? "kk" : /[а-яё]/iu.test(prompt) ? "ru" : "en"
  const subject = /\bton\s*[-–]?\s*618\b/iu.test(prompt) ? "ton"
    : /магнетар|magnetar/iu.test(prompt) ? "magnetar"
    : /футбол|football|soccer/iu.test(prompt) ? "football"
    : /орбит|orbit|күн жүйес/iu.test(prompt) ? "orbit"
    : /синус|sinus|waveform|sine\s+wave|волнов|толқын/iu.test(prompt) ? "wave"
    : /реклам|жарнама|commercial|advertis|\bproduct\s+(?:trailer|promo|ad)\b/iu.test(prompt) ? "ad"
    : null
  if (!subject) {
    const city = composeCityProgram(prompt,lang)
    if (!city) return null
    return { ...city, audio: /без\s+(?:музыки|звука)|\b(?:mute|no (?:music|sound)|silent)\b|дыбыссыз/iu.test(prompt) ? "silent" as const : city.audio }
  }
  const { kind, titles } = briefs[subject]
  const product = subject === "ad" ? /[«"“]([^»"”\r\n]{1,36})[»"”]/u.exec(prompt)?.[1] : undefined
  return {
    audio: /без\s+(?:музыки|звука)|\b(?:mute|no (?:music|sound)|silent)\b|дыбыссыз/iu.test(prompt)
      ? "silent" as const : subject === "ton" ? "cinematic" as const : subject === "ad" ? "bright" as const : subject === "football" ? "pulse" as const : "ambient" as const,
    scenes: titles[lang].map((caption, shot) => ({
      caption: shot === 1 && product ? product : caption,
      kind,
      shot,
      transition: subject === "ton" ? shotTransitions[shot] : (["fade", "cut", "wipe"] as const)[shot % 3],
      ...(subject === "ton" && shot === 4 ? { labels: scaleLabels[lang] } : {}),
    })),
  }
}
