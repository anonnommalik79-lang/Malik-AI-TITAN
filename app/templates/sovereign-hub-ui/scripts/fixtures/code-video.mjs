// Controlled model responses for the browser test. The animation code is
// rendered by the production sandbox and encoder at the requested size.
const caption = (title, subtitle) => `
  h.text(${JSON.stringify(title)},width*.45,height*.22,{size:width*.068,maxWidth:width*.72,color:"#fff",glow:6});
  h.text(${JSON.stringify(subtitle)},width*.45,height*.71,{size:width*.027,maxWidth:width*.67,color:"#e8e8e8",weight:500});
`
const canvas = (title, subtitle, body, setup = "") =>
  `const {ctx,width,height,scene,duration,h}=api; ${setup}
return function render(t) { const p=t/duration; ${body} ${caption(title, subtitle)} };`

const hole = (title, phase) => `
const {ctx,width,height,THREE,renderer,h,duration}=api;
const world=new THREE.Scene(); world.background=new THREE.Color(0x05040d);
const camera=new THREE.PerspectiveCamera(42,width/height,.05,100);
const horizon=new THREE.Mesh(new THREE.SphereGeometry(1.08,36,24),new THREE.MeshBasicMaterial({color:0x010104}));
world.add(horizon);
const swarm=new THREE.Group(); world.add(swarm); swarm.rotation.x=1.08;
for(let i=0;i<12;i++){
  const rgb=new THREE.Color().setHSL(.035+i*.009,.86,.34+i*.024);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(1.32+i*.108,.034+i*.002,7,72),new THREE.MeshBasicMaterial({color:rgb,transparent:true,opacity:1-i*.037}));
  ring.rotation.y=i*.024; ring.position.z=Math.sin(i*.8)*.10; swarm.add(ring);
}
const random=h.seed(62), values=[];
for(let i=0;i<1100;i++)values.push((random()-.5)*34,(random()-.5)*30,(random()-.5)*30-3);
const geo=new THREE.BufferGeometry(); geo.setAttribute("position",new THREE.Float32BufferAttribute(values,3));
world.add(new THREE.Points(geo,new THREE.PointsMaterial({color:0xd7d6ff,size:.032})));
return function render(t){
  const phase=${phase}+t*.24;
  swarm.rotation.z=phase*.6; swarm.rotation.y=Math.sin(phase)*.48;
  h.camera(camera,[Math.sin(phase)*1.6,.35+Math.cos(phase)*.85,7.6-t*.55],[0,0,0]);
  renderer.render(world,camera);
  ${caption(title, "КВАЗАР • АККРЕЦИОННЫЙ ДИСК")}
};`

const rome = (title, subtitle, phase) => canvas(title, subtitle, `
  ctx.fillStyle=h.gradient(0,0,0,height,[[0,"#211429"],[.48,"#bd644c"],[1,"#2b1719"]]);ctx.fillRect(0,0,width,height);
  ctx.fillStyle="#ffc67b"; ctx.beginPath();ctx.arc(width*.70,height*.39,width*.085,0,Math.PI*2);ctx.fill();
  const px=width*(.11-h.ease(p)*.035), py=height*.47;
  for(let row=0;row<3;row++) {
    const y=py+row*height*.052;
    ctx.fillStyle=["#694250","#7a4b50","#552e3b"][row]; ctx.fillRect(px,y,width*.80,height*.057);
    ctx.fillStyle="#f4a477"; ctx.fillRect(px,y,width*.80,height*.004);
    for(let i=0;i<12;i++) {
      const x=px+(i+.65)*width*.066; ctx.fillStyle="#241924";
      ctx.beginPath();ctx.moveTo(x-width*.019,y+height*.051);ctx.lineTo(x-width*.019,y+height*.025);
      ctx.arc(x,y+height*.025,width*.019,Math.PI,Math.PI*2);ctx.lineTo(x+width*.019,y+height*.051);ctx.fill();
    }
  }
  for(let i=0;i<6;i++) {ctx.fillStyle=i%2?"#482b34":"#55323b";ctx.fillRect(i*width*.19-width*.08,height*.66,width*.24,height*.34);}
  h.grain(9+${phase},.14);h.vignette(.4);
`)

const football = (title, subtitle, phase) => canvas(title, subtitle, `
  ctx.fillStyle=h.gradient(0,0,width,height,[[0,"#06292c"],[1,"#091c26"]]);ctx.fillRect(0,0,width,height);
  ctx.save();ctx.translate(width*.46,height*.47);ctx.rotate(-.15+Math.sin(p)*.14);
  const w=width*.74,y=height*.155;
  for(let i=0;i<8;i++){ctx.fillStyle=i%2?"#1c754a":"#22664c";ctx.fillRect(-w/2+i*w/8,-y,w/8,2*y);}
  ctx.strokeStyle="#d8f6db";ctx.lineWidth=width*.004;ctx.strokeRect(-w/2,-y,w,2*y);
  ctx.beginPath();ctx.moveTo(0,-y);ctx.lineTo(0,y);ctx.stroke();ctx.beginPath();ctx.arc(0,0,width*.064,0,Math.PI*2);ctx.stroke();
  ctx.strokeRect(-w/2,-y*.57,w*.15,y*1.14);ctx.strokeRect(w*.35,-y*.57,w*.15,y*1.14);
  for(let i=0;i<13;i++) {const a=i*2.4+p*.72;ctx.fillStyle=i%2?"#ffa987":"#86d7ff";
    ctx.beginPath();ctx.arc(Math.cos(a)*w*.43,Math.sin(a+i)*y*.78,width*.010,0,Math.PI*2);ctx.fill();}
  const vx=(h.ease(p)-.5)*w*.86, vy=-Math.sin(p*Math.PI)*y*.61;
  ctx.strokeStyle="#ffdf8e";ctx.setLineDash([10,7]);ctx.beginPath();ctx.moveTo(-w*.43,0);ctx.quadraticCurveTo(vx*.4,-y*.6,vx,vy);ctx.stroke();ctx.setLineDash([]);
  ctx.fillStyle="#fff";ctx.beginPath();ctx.arc(vx,vy,width*.022,0,Math.PI*2);ctx.fill();ctx.restore();
  h.vignette(.53);
`)

const automobile = (title, subtitle, phase) => canvas(title, subtitle, `
  ctx.fillStyle=h.gradient(0,0,width,height,[[0,"#060710"],[.5,"#122542"],[1,"#0a0a13"]]);ctx.fillRect(0,0,width,height);
  for(let i=0;i<14;i++){ctx.strokeStyle=i%2?"#365f87":"#243554";ctx.lineWidth=4;ctx.beginPath();
    const x=(((i+.2-p*.9)/14+1)%1)*width;ctx.moveTo(x,height*.71);ctx.lineTo(width*.52+(x-width*.52)*.19,height*.48);ctx.stroke();}
  const x=width*(.47+Math.sin(p*2.1+${phase})*.055), y=height*.51, u=width*.84;
  ctx.save();ctx.translate(x,y);
  ctx.fillStyle=h.gradient(0,-u*.11,0,u*.13,[[0,"#e7f7ff"],[.38,"#689ac8"],[1,"#152844"]]);
  ctx.beginPath();ctx.moveTo(-u*.45,u*.07);ctx.quadraticCurveTo(-u*.43,-u*.005,-u*.27,-u*.027);ctx.lineTo(-u*.13,-u*.117);
  ctx.bezierCurveTo(u*.065,-u*.147,u*.20,-u*.12,u*.27,-u*.040);ctx.quadraticCurveTo(u*.47,-u*.027,u*.49,u*.060);
  ctx.lineTo(u*.39,u*.107);ctx.lineTo(-u*.40,u*.107);ctx.closePath();ctx.fill();
  ctx.fillStyle="#142637";ctx.beginPath();ctx.moveTo(-u*.23,-u*.037);ctx.lineTo(-u*.12,-u*.104);ctx.quadraticCurveTo(u*.087,-u*.127,u*.25,-u*.043);ctx.closePath();ctx.fill();
  for(const xx of [-.29,.30]){ctx.fillStyle="#060813";ctx.beginPath();ctx.arc(u*xx,u*.086,u*.071,0,Math.PI*2);ctx.fill();ctx.strokeStyle="#acd2ee";ctx.lineWidth=u*.012;ctx.beginPath();ctx.arc(u*xx,u*.086,u*.045,p*9,p*9+4.9);ctx.stroke();}
  ctx.shadowColor="#7bdcfb";ctx.shadowBlur=26;ctx.fillStyle="#d2fcff";ctx.fillRect(u*.36,u*.011,u*.105,u*.017);ctx.restore();h.vignette(.42);
`)

const wave = (title, subtitle, phase) => canvas(title, subtitle, `
  ctx.fillStyle=h.gradient(0,0,width,height,[[0,"#071020"],[1,"#150d29"]]);ctx.fillRect(0,0,width,height);
  const a=width*.10,b=width*.88,y=height*.485;
  ctx.strokeStyle="#283858";ctx.lineWidth=2;for(let i=0;i<12;i++){const x=a+(b-a)*i/11;ctx.beginPath();ctx.moveTo(x,height*.32);ctx.lineTo(x,height*.63);ctx.stroke();}
  for(let i=0;i<9;i++){const k=height*(.32+i*.03875);ctx.beginPath();ctx.moveTo(a,k);ctx.lineTo(b,k);ctx.stroke();}
  for(let j=0;j<3;j++){
    ctx.strokeStyle=["#69f1ea","#9b9ef8","#ed95d6"][j];ctx.lineWidth=j===0?width*.009:width*.003;ctx.beginPath();
    for(let x=0;x<=200;x++){const r=x/200, omega=(j+1)*Math.PI*2;const f=Math.sin(r*omega-t*5+${phase})*height*.042;const k=y+f*(j===0?1.6:1);
       if(x===0)ctx.moveTo(a+(b-a)*r,k);else ctx.lineTo(a+(b-a)*r,k);}
    ctx.stroke();
  }
  ctx.fillStyle="#fff";ctx.beginPath();ctx.arc(h.mix(a,b,h.ease(p)),y,width*.012,0,Math.PI*2);ctx.fill();h.vignette(.36);
`)

const malik = (title, subtitle, phase) => canvas(title, subtitle, `
  ctx.fillStyle=h.gradient(0,0,width,height,[[0,"#050505"],[.6,"#202020"],[1,"#080808"]]);ctx.fillRect(0,0,width,height);
  const c=width*.45, y=height*.46, u=width*(.20+h.ease(p)*.026);
  ctx.save();ctx.translate(c,y);ctx.rotate(${phase}*.2+p*.23);
  for(let i=0;i<10;i++){
    ctx.lineWidth=2+(i%3);ctx.strokeStyle=i%2?"#545454":"#adadad";ctx.beginPath();
    const radius=u*(1.05+i*.16);ctx.ellipse(0,0,radius,radius*.73,i*.27,t*.42+i*.52,t*.42+i*.52+1.2);ctx.stroke();
  }
  ctx.fillStyle="#fff";ctx.shadowColor="#fff";ctx.shadowBlur=12;
  for(const dx of [-.51,.09]){ctx.beginPath();ctx.moveTo((dx-.18)*u,.37*u);ctx.lineTo((dx+.46)*u,-.43*u);ctx.lineTo((dx+.46)*u,.37*u);ctx.closePath();ctx.fill();}
  ctx.restore();h.grain(22,.25);h.vignette(.52);
`)

export const cases = [
  { id: "ton-618", title: "TON 618", prompt: "Сделай видео 9:16 про TON 618 и покажи чёрную дыру в 3D, 4 секунды.", aspect: "9:16", seconds: 4, engine: "three", codes: [hole("TON 618", 1), hole("Горизонт событий", 3)] },
  { id: "rome", title: "Древний Рим", prompt: "Собери ролик про Древний Рим, 16:9, 4 секунды.", aspect: "16:9", seconds: 4, codes: [rome("Древний Рим","Солнце над Колизеем", 0), rome("Колизей","Амфитеатр империи", 1), rome("Рим","Город после заката", 2)] },
  { id: "football", title: "Футбольная анимация", prompt: "Сделай футбольную анимацию с комбинацией и ударом, 1:1, 4 секунды.", aspect: "1:1", seconds: 4, codes: [football("Футбольная анимация","Передача в центр", 0), football("Удар","Рывок вперёд", 1)] },
  { id: "car", title: "Реклама автомобиля", prompt: "Создай видеоролик — реклама автомобиля Aster, 16:9, 4 секунды.", aspect: "16:9", seconds: 4, codes: [automobile("ASTER","Свет, скорость, силуэт", 0), automobile("ASTER GT","Движение после полуночи", 1)] },
  { id: "science", title: "Научная визуализация", prompt: "Сгенерируй научную визуализацию волн в MP4, 1:1, 4 секунды.", aspect: "1:1", seconds: 4, codes: [wave("Научная визуализация","Гармонические колебания", 0), wave("Интерференция","Фаза и амплитуда", 1)] },
  { id: "malik-ai", title: "Реклама Malik AI", prompt: "Создай видео для рекламы Malik AI 9:16 на 15 сек.", aspect: "9:16", seconds: 15, codes: [malik("Malik AI","От идеи к действию", 0), malik("Malik AI","Текст, код, анимация", 1), malik("Malik AI","Начните с одного сообщения", 2)] },
].map(item => {
  const totalFrames = item.seconds * 30
  const scenes = item.codes.map((_, i) => {
    const startFrame = Math.floor(i * totalFrames / item.codes.length)
    const endFrame = Math.floor((i + 1) * totalFrames / item.codes.length)
    return { id: `s${i + 1}`, title: `${item.title} ${i + 1}`, direction: item.prompt,
      engine: item.engine ?? "canvas", startFrame, endFrame, previewFrame: Math.floor((startFrame + endFrame) / 2) }
  })
  return { ...item, plan: { title: item.title, aspect: item.aspect, fps: 30, totalFrames, scenes },
    code: Object.fromEntries(scenes.map((scene, i) => [scene.id, item.codes[i]])) }
})
