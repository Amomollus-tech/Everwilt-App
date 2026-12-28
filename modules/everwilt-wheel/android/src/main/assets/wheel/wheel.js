/* The Attunement Wheel home page. Runs inside the app in a WebView with no network; see WheelView.kt and src/home/wheelState.ts. */
{

/* The names below belong to the wheel itself. Everything about the character, Aspects and rituals arrives from the app. */
const PRIN=[['Resonance','#8a2fd0','Harmonic alignment, rhythm and sympathetic interaction.'],['Flux','#5f7fc0','Change, adaptation, dormancy and renewal.'],['Inscription','#120a0c','Establishment, retention and the binding of influence.'],['Convergence','#5d8a4e','Union, integration and the meeting of distinct currents.'],['Imbuement','#eda01c','Endowment, infusion and the imposition of meaning.']];
const DYN=['Invocation','Manifestation','Reverberation','Imprinting','Dormancy','Renewal','Dissolution'];
let ASPECTS=[],RITUALS=[],ord=[],G=null;const NINE=[0,1,2,3,4,5,6,7,8];
const E=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const post=m=>{try{EverwiltHost.post(JSON.stringify(m))}catch{}};
// turn the Invocation symbol to a stone and press the opal
const DEST=[{id:'wiltglass',name:'The Wiltglass',go:'the Wiltglass'},{id:'calendar',name:'Rings of Time',go:'the Calendar'},{id:'library',name:'The Hidden Network',go:'the Library'},{id:'rituals',name:'The Bound Heart',go:'your Rituals'},{id:'settings',name:'The Hidden Blossom',go:'Settings'}];
// the drawings strewn on the page: art, its note page, drip points (fractions of the art), placement
const SPEC=[
{k:3,img:'home',note:'m-heart.webp',drip:[[.64,.86],[.46,.945]],css:'--w:116px;--x:-6px;--y:-2px;--t:-9deg'},
{k:0,img:'wiltglass',note:'m-folio.webp',drip:[[.14,.52],[.42,.40]],css:'--w:124px;--r:-4px;--y:-22px;--t:8deg'},
{k:1,img:'calendar',note:'m-rings.webp',drip:[[.1,.45],[.1,.68]],css:'--w:168px;--t:-7deg;--m:2px 0 12px -4px'},
{k:4,img:'settings',note:'m-blossom.webp',drip:[[.395,.795],[.485,.728]],css:'--w:172px;--t:6deg;--m:26px 0 0 auto'},
{k:2,img:'library',note:'m-network.webp',drip:[[.625,.735],[.775,.885]],css:'--w:156px;--t:-4deg;--m:-34px 0 90px 7%'}];
const HUE=['purple','blue-violet','black','green','amber'];
/* ---------- helpers ---------- */
const $=i=>document.getElementById(i),CX=624,CY=622,rad=d=>d*Math.PI/180,wait=ms=>new Promise(r=>setTimeout(r,ms));
const P=(r,a)=>[CX+r*Math.sin(rad(a)),CY-r*Math.cos(rad(a))],pt=(r,a)=>P(r,a).map(n=>n.toFixed(1)).join(' ');
const roman=n=>[[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']].reduce((s,[v,t])=>{while(n>=v){s+=t;n-=v}return s},'');
const amt=n=>(n/100).toLocaleString('en-US',{maximumFractionDigits:2});
const calm=matchMedia('(prefers-reduced-motion:reduce)').matches;
/* ---------- sound: small struck-metal parts, no musical notes ---------- */
let P0={sound:true,buzz:true,nectar:true};
let ac,out;const BUF={};
// a hit = contact noise + a few quickly dying metal modes [Hz, seconds, level], at time t
const HITS={
fine:[[0,.0009,.5,[[4100,.0035,.3],[2750,.005,.25]]]],
stop:[[0,.0016,.6,[[2350,.010,.4],[1480,.016,.42],[430,.018,.35]]]],
down:[[0,.0022,.55,[[142,.045,.9],[268,.030,.55],[1120,.013,.4],[2140,.009,.25]]]],
up:[[0,.0014,.4,[[210,.022,.4],[1630,.010,.35],[2900,.007,.25]]]],
gem:[[0,.0018,.5,[[1250,.012,.4],[2300,.009,.3]]],[.034,.0026,.65,[[156,.050,.95],[295,.034,.6],[1010,.018,.4],[3350,.022,.07]]]],
lock:[[0,.0016,.5,[[1900,.010,.4]]],[.030,.0035,.8,[[118,.065,1],[232,.045,.7],[760,.024,.45],[1710,.015,.35]]]],
bolt:[[0,.003,.7,[[170,.05,.8],[690,.02,.4],[1600,.012,.3]]],[.235,.005,.9,[[84,.10,1.1],[166,.07,.8],[515,.035,.5],[1240,.018,.3]]]],
dull:[[0,.004,.5,[[96,.07,1],[205,.04,.5]]]]
};
const bake=n=>{const sr=ac.sampleRate,H=HITS[n],len=Math.ceil(sr*(H.at(-1)[0]+.42)),b=ac.createBuffer(1,len,sr),d=b.getChannelData(0);
for(const[t,nz,nl,modes]of H){const s=Math.floor(t*sr);let lp=0;for(let i=0;i+s<len;i++){const x=i/sr;let v=0;if(x<nz*9){const w=Math.random()*2-1;lp+=.55*(w-lp);v+=(w-lp*.6)*nl*Math.exp(-x/nz)}for(const[f,dc,l]of modes)v+=l*.5*Math.sin(6.2832*f*x*(1+.012*Math.exp(-x/.004)))*Math.exp(-x/dc)*Math.min(1,x/.00025);d[i+s]+=v}}
if(n==='bolt'){let a=0,c=0;for(let i=Math.floor(.05*sr);i<.232*sr;i++){const x=i/sr,w=Math.random()*2-1;a+=.30*(w-a);c+=.05*(a-c);d[i]+=(a-c)*.34*Math.sin(Math.PI*(x-.05)/.182)*(.72+.28*Math.sin(x*820))}}
let m=0;for(const v of d)m=Math.max(m,Math.abs(v));for(let i=0;i<len;i++)d[i]=d[i]/m*.95*(i>len-400?(len-i)/400:1);return b};
const wakeAudio=()=>{try{if(!ac){ac=new(window.AudioContext||webkitAudioContext)();out=ac.createDynamicsCompressor();out.threshold.value=-12;out.connect(ac.destination);for(const n in HITS)BUF[n]=bake(n)}if(ac.state==='suspended')ac.resume()}catch{}return ac};
const hit=(n,vol=.5,rate=1,at=0)=>{if(!P0.sound||!wakeAudio()||!BUF[n])return;const s=ac.createBufferSource(),g=ac.createGain();s.buffer=BUF[n];s.playbackRate.value=rate*(.985+Math.random()*.03);g.gain.value=vol*(.9+Math.random()*.15);s.connect(g).connect(out);s.start(at||ac.currentTime)};
let bz=0;const buzz=p=>{if(!P0.buzz)return;const k=Array.isArray(p)||p>=30?2:p>=10?1:0,n=performance.now();if(k===0&&n-bz<30)return;bz=n;try{EverwiltHost.haptic(k)}catch{}};
const PITCH=[1,1.09,.88,.95,1.16];
const tick=()=>{hit('stop',.42);buzz(5)},clunk=()=>{hit('lock',.8);buzz(28)},press=()=>{hit('down',.75);buzz(16)},unpress=()=>hit('up',.4),gemClick=k=>{hit('gem',.8,PITCH[k]);buzz(18);const d=$('d'+k);d.style.transition='none';d.style.opacity=.62;setTimeout(()=>{d.style.transition='';gems()},130)};
let grit=0,gritT=0;const ratchet=d=>{grit+=Math.abs(d);if(grit>=3.43){grit%=3.43;const n=performance.now();if(n-gritT>13){gritT=n;hit('fine',.16)}}};
/* ---------- draw the wheel overlay ---------- */
const STONE=[0.4,74.3,142.5,216.5,285.3],GEM=[[628,77,37,43],[1147,475,47,41],[962,1063,43,46],[297,1064,47,47],[99,478,47,39]];
const NUM=[[624,448],[807,521],[907,697],[848,892],[683,986],[568,986],[392,898],[349,693],[447,527]];
const wedge=(i,r0=162,r1=392)=>{const a=i*40-20,b=a+40;return`M${pt(r0,a)}L${pt(r1,a)}A${r1} ${r1} 0 0 1 ${pt(r1,b)}L${pt(r0,b)}A${r0} ${r0} 0 0 0 ${pt(r0,a)}Z`};
const RP=p=>66+p/100*280,ring=p=>`<circle cx="${CX}" cy="${CY}" r="${RP(p)}" fill="none" stroke="#e8b45c" stroke-width="2" stroke-dasharray="7 5" opacity=".75"/>`;
const swirl=(dir,off)=>[0,1,2,3,4,5].map(n=>{const a=n*60+off;return`<path d="M${pt(56,a)}C${pt(140,a+14*dir)} ${pt(230,a+66*dir)} ${pt(338,a+58*dir)}"/>`}).join('');
$('svg').innerHTML=`<defs><radialGradient id="vg"><stop offset="0" stop-color="#3d0418" stop-opacity=".2"/><stop offset=".4" stop-color="#4c0520" stop-opacity=".86"/><stop offset="1" stop-color="#3a0318" stop-opacity=".8"/></radialGradient>
<radialGradient id="hg"><stop offset="0" stop-color="#fff"/><stop offset=".3" stop-color="#fff1c9" stop-opacity=".8"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></radialGradient>
${PRIN.map((p,k)=>`<radialGradient id="g${k}"><stop offset="0" stop-color="#fff"/><stop offset=".22" stop-color="#fff" stop-opacity=".75"/><stop offset=".5" stop-color="${k===2?'#c9a6e8':p[1]}" stop-opacity=".8"/><stop offset="1" stop-color="${k===2?'#8a5cb0':p[1]}" stop-opacity="0"/></radialGradient>`).join('')}</defs>
<g id="map"><circle id="veil" cx="${CX}" cy="${CY}" r="367" fill="url(#vg)"/>
<g stroke="#e8b45c" stroke-width="2" opacity=".55">${NINE.map(i=>`<path d="M${pt(66,i*40+20)}L${pt(346,i*40+20)}"/>`).join('')}</g>${[20,40,60,80,100].map(ring).join('')}
<g class="cur o" fill="none" stroke="#fff6ee" stroke-width="9" stroke-linecap="round" opacity=".6">${swirl(1,0)}</g><g class="cur i" fill="none" stroke="#c0568f" stroke-width="9" stroke-linecap="round">${swirl(-1,30)}</g></g>
${NINE.map(i=>`<path class="wedge" id="w${i}" d="${wedge(i)}" tabindex="0" role="button"/>`).join('')}
<g pointer-events="none">${NUM.map(([x,y],i)=>`<text class="num" id="n${i}" x="${x}" y="${y}"/>`).join('')}</g>
<g class="stars" id="stars"></g>
${GEM.map(([x,y,a,b],k)=>`<g role="button" tabindex="0" id="s${k}" aria-label="${PRIN[k][0]}: open ${DEST[k].go}" style="cursor:pointer;touch-action:pan-y"><ellipse class="gem" id="d${k}" cx="${x}" cy="${y}" rx="${a}" ry="${b}" fill="#16040c" opacity=".28"/><circle class="glow" id="l${k}" cx="${x}" cy="${y}" r="78" fill="url(#g${k})"/></g>`).join('')}
<path id="ring" fill="transparent" fill-rule="evenodd" tabindex="0" role="slider" aria-label="Cipher ring. Use the arrow keys to turn." aria-valuemin="0" aria-valuemax="34" aria-valuenow="0" d="M${CX-497} ${CY}a497 497 0 1 0 994 0a497 497 0 1 0-994 0ZM${CX-393} ${CY}a393 393 0 1 0 786 0a393 393 0 1 0-786 0Z"/>`;
const paintStars=()=>{ord=RITUALS.map((r,i)=>i).filter(i=>RITUALS[i].angle!==null).sort((a,b)=>RITUALS[a].angle-RITUALS[b].angle);const at=i=>P(RP(RITUALS[i].att),RITUALS[i].angle);
$('stars').innerHTML=`${ord.length>1?`<path class="link" pointer-events="none" d="M${ord.map(i=>at(i).map(n=>n.toFixed(1)).join(' ')).join('L')}Z"/>`:''}
<g font-family="Num,serif" font-size="25" fill="#ffe6b0" text-anchor="middle" pointer-events="none">${[20,40,60,80,100].map(p=>{const[x,y]=P(RP(p)-4,20);return`<text x="${x}" y="${y+8}" stroke="#3a0318" stroke-width="6" paint-order="stroke">${p}%</text>`}).join('')}</g>
${ord.map(i=>{const r=RITUALS[i],[x,y]=at(i);return`<g class="pt" id="p${i}" data-i="${i}" role="button" tabindex="${awake?0:-1}" aria-label="${E(r.name)}, ${r.att}% attuned"><circle cx="${x}" cy="${y}" r="42" fill="transparent"/><circle class="halo" cx="${x}" cy="${y}" r="34" fill="url(#hg)"/><circle cx="${x}" cy="${y}" r="9" fill="#fffdf2"/></g>`}).join('')}`};
/* ---------- levels and nectar ---------- */
let awake=false;const fill=NINE.map(()=>0),shown=NINE.map(()=>0);
const paintNectar=()=>{let s='conic-gradient(from -20deg at 49.76% 49.6%';fill.forEach((f,i)=>{const a=i*40,m=a+1.5+37*Math.max(0,Math.min(1,f));s+=`,#000 ${a}deg ${f>0?m:a}deg,transparent ${f>0?Math.min(m+.6,a+40):a}deg ${a+40}deg`});s+=')';$('nectar').style.webkitMaskImage=s;$('nectar').style.maskImage=s};
const num=(i,lv)=>{shown[i]=lv;$('n'+i).textContent=lv?roman(lv):'';$('w'+i).setAttribute('aria-label',ASPECTS[i]?`${aname(i)}, level ${lv}`:'Empty')};
const aname=i=>ASPECTS[i]?.name??'';
const tween=(from,to,ms,fn)=>new Promise(r=>{if(ms<1){fn(to);return r()}const t0=performance.now();const f=t=>{const u=Math.min(1,Math.max(0,(t-t0)/ms)),e=u<.5?2*u*u:1-(2-2*u)**2/2;fn(from+(to-from)*e);u<1?requestAnimationFrame(f):r()};requestAnimationFrame(f)});
const pour=(i,to)=>tween(fill[i],to,700,v=>{fill[i]=v;paintNectar()});
let grow=Promise.resolve();
const settleAspect=(i,first)=>{const a=ASPECTS[i],to=a?Math.min(1,a.into/a.need):0,lv=a?a.level:0;grow=grow.then(async()=>{
if(!first&&lv>shown[i]&&lv-shown[i]<4)for(let q=shown[i]+1;q<=lv;q++){await pour(i,1);$('w'+i).classList.add('flash');hit('lock',.7);buzz([20,60,40]);await wait(350);num(i,q);say(`${aname(i)} advances to level ${roman(q)}.`);await wait(650);$('w'+i).classList.remove('flash');fill[i]=0;paintNectar()}
num(i,lv);if(first){fill[i]=to;paintNectar()}else if(Math.abs(fill[i]-to)>.0005)await pour(i,to)})};
/* ---------- words ---------- */
const say=t=>{$('line').textContent=t};
const paintStat=()=>{$('nm').textContent=G?G.name:'';$('who').textContent=G?G.who:'';$('xpb').style.width=G?G.into/G.need*100+'%':'0';$('xpt').textContent=G?G.xpLine:'';$('xbar').hidden=!G;
$('stat').innerHTML=G?G.stats.map(([k,v])=>`<div><dt>${E(k)}</dt><dd>${E(v)}</dd></div>`).join(''):'';$('stat').hidden=!G};
let view=null;
const show=(h,v=null)=>{view=v;document.querySelectorAll('.wedge.sel,.pt.sel').forEach(e=>e.classList.remove('sel'));if(v?.a!=null)$('w'+v.a).classList.add('sel');if(v?.r!=null)$('p'+v.r)?.classList.add('sel');$('voice').innerHTML=`<div class="in">${h}</div>`};
const back='<div class="btns"><button class="act" data-do="home">Close</button></div>';
const greet=()=>show(!ready1?'':!G?`<h2>You return at last…</h2><p>${problem?E(problem):'The book is blank. Load your game file to write your character, Aspects and rituals into it.'}</p><div class="btns"><button class="act" data-do="load">Open the game page</button></div>`:`<h2>You return at last…<br>What shall we tend today?</h2><p>Will you <span style="white-space:nowrap"><button class="way" data-do="cult">continue your rituals</button>,</span> <span style="white-space:nowrap"><button class="way" data-do="map">review your records</button>,</span> or <span style="white-space:nowrap"><button class="way" data-do="insight">seek new insight</button>?</span></p><p>Choose with intent… and do try to be more deliberate this time.</p>`);
const rlist=f=>RITUALS.map((r,i)=>f(r)?`<li><span>${E(r.name)}</span><button class="act" data-do="perform" data-r="${i}"${r.locked?' disabled':''} aria-label="Perform ${E(r.name)}">${r.locked?'Locked':'Perform'}</button></li>`:'').join('');
const aspectRec=i=>{const a=ASPECTS[i],p=a.into/a.need,l=rlist(r=>r.shares.some(x=>x[0]===i));return`<article class="rec"><h2>${E(a.name)}</h2><p style="text-align:center">${E(a.epithet)}</p><dl><dt>Aspect level</dt><dd>${roman(a.level)}</dd><dt>Aspect XP this level</dt><dd>${amt(a.into)}</dd><dt>To next level</dt><dd>${amt(a.need-a.into)}</dd><dt>Progress</dt><dd>${Math.floor(p*100)}%</dd></dl><div class="bar"><b style="width:${p*100}%"></b></div><h3>Contributing rituals</h3>${l?`<ul>${l}</ul>`:'<p style="margin:0">None have been decided yet.</p>'}${back}</article>`};
const ritRec=i=>{const r=RITUALS[i];return`<article class="rec"><h2>${E(r.name)}</h2><dl><dt>Aspects</dt><dd>${r.shares.map(([a,p])=>`${E(aname(a))} ${p}%`).join('<br>')}</dd>${r.att===null?'':`<dt>Attunement</dt><dd>${r.att}%</dd><dt>To full</dt><dd>${100-r.att}%</dd>`}<dt>How often</dt><dd>${E(r.every)}</dd><dt>Reward</dt><dd>${E(r.reward)}</dd><dt>Times done</dt><dd>${r.times}</dd></dl><div class="btns"><button class="act" data-do="perform" data-r="${i}"${r.locked?' disabled':''}>${r.locked?'Locked':'Perform'}</button><button class="act" data-do="home">Close</button></div></article>`};
const rituals=()=>show(`<article class="rec"><h2>Rituals</h2><ul>${rlist(()=>true)}</ul>${back}</article>`,{all:1});
const insight=()=>show(`<h2>How the wheel opens the book</h2><p>Each stone wakes one of the drawings on this page, and an awake drawing opens its chapter. Touch a stone and the wheel turns to it by itself. Or drag the burgundy ring until the arrow, Invocation, sits under a stone, then press the opal. Hold the opal to put everything back to sleep.</p><p>${DEST.map((d,k)=>`<button class="way" data-do="stone" data-k="${k}">${PRIN[k][0]}: ${d.go}</button>`).join('<br>')}</p>${back}`);
$('voice').addEventListener('click',e=>{const b=e.target.closest('[data-do]');if(!b)return;const d=b.dataset.do;
if(d==='home')greet();if(d==='insight')insight();if(d==='map'){if(!awake)wake();scrollWheel()}
if(d==='cult')rituals();
if(d==='stone')spinTo(+b.dataset.k);
if(d==='load')post({type:'open',to:'rituals'});
if(d==='perform'){clunk();post({type:'perform',id:RITUALS[+b.dataset.r].id})}});
const scrollWheel=()=>$('wheel').scrollIntoView({behavior:calm?'auto':'smooth',block:'center'});
const tap=(el,fn)=>{el.addEventListener('click',fn);el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fn()}})};
NINE.forEach(i=>tap($('w'+i),()=>{if(!ASPECTS[i])return;view?.a===i?greet():show(aspectRec(i),{a:i})}));
const star=(i,e)=>{if(e.clientX){const q=$('wheel').getBoundingClientRect(),k=1254/q.width,X=(e.clientX-q.left)*k,Y=(e.clientY-q.top)*k;i=ord.reduce((m,j)=>{const[x,y]=P(RP(RITUALS[j].att),RITUALS[j].angle),d=Math.hypot(x-X,y-Y);return d<m[1]?[j,d]:m},[i,1e9])[0]}show(ritRec(i),{r:i});$('voice').scrollIntoView({behavior:calm?'auto':'smooth',block:'nearest'})};
$('stars').addEventListener('click',e=>{const p=e.target.closest('.pt');if(p)star(+p.dataset.i,e)});$('stars').addEventListener('keydown',e=>{const p=e.target.closest('.pt');if(p&&(e.key==='Enter'||e.key===' ')){e.preventDefault();star(+p.dataset.i,e)}});
PRIN.forEach((p,k)=>tap($('s'+k),()=>spinTo(k)));
/* ---------- the calibration disc ---------- */
let run=0;
const wake=async()=>{if(awake)return;awake=true;const me=++run,w=$('wheel');w.classList.add('awake','swirl');$('opal').classList.add('lit');hit('stop',.3);say('The Dual Currents wake.');await wait(900);if(me!==run)return;w.classList.remove('swirl');$('stars').classList.add('on');ord.forEach(i=>$('p'+i).setAttribute('tabindex','0'));say(!ord.length?'No rituals to chart yet.':'Each light is a Ritual. The farther from the opal, the stronger its attunement. Touch one to read it.')};
const sleep=(t='The wheel is dormant.')=>{if(!awake)return;awake=false;run++;$('wheel').classList.remove('awake','swirl');$('stars').classList.remove('on');$('opal').classList.remove('lit');ord.forEach(i=>$('p'+i).setAttribute('tabindex','-1'));if(view?.r!=null)greet();if(t)say(t)};
/* ---------- the cipher ring: 7 symbols x 5 stones = 35 stops ---------- */
const mod=a=>((a%360)+360)%360,STOPS=[];
STONE.forEach((s,k)=>DYN.forEach((_,j)=>STOPS.push({a:mod(s-j*360/7),k,j})));STOPS.sort((x,y)=>x.a-y.a);
const near=t=>{let best=null;for(const s of STOPS){let d=mod(t-s.a+180)-180;if(!best||Math.abs(d)<Math.abs(best.d))best={s,d}}return{s:best.s,abs:t-best.d}};
let raw=0,dir=0,ext=0,cur=near(0),ready=null,moved=false,dwell=0,entered=[],busy=false;
const has=k=>entered.some(e=>e[0]===k);
const drawDial=()=>{const n=near(raw),d=raw-n.abs,h=Math.min(1,Math.abs(d)/3.5);$('dial').style.transform=`rotate(${n.abs+d*h}deg)`};
const gems=()=>PRIN.forEach((_,k)=>{const on=has(k),al=ready&&ready.k===k;$('d'+k).style.opacity=on?0:al?0:.28;$('l'+k).classList.toggle('on',on);$('l'+k).style.opacity=!on&&al?.45:''});
const paintSeq=()=>{$('seq').innerHTML=entered.map(([k,j])=>`<span><i style="background:${PRIN[k][1]}"></i>${PRIN[k][0]} × ${DYN[j]}</span>`).join('')};
const setReady=()=>{const s=cur.s;if(!moved||has(s.k))return;ready=s;gems();say(s.j===0&&!entered.length?`${PRIN[s.k][0]} wakes ${DEST[s.k].go}. Press the opal.`:`${PRIN[s.k][0]} × ${DYN[s.j]}, ready. Reverse to lock it, or press the opal.`)};
const lock=()=>{if(!ready)return;entered.push([ready.k,ready.j]);const r=ready;ready=null;clunk();gemClick(r.k);gems();paintSeq();say(`${PRIN[r.k][0]} × ${DYN[r.j]} is locked.`)};
const turn=d=>{if(!d)return;if(awake)sleep('');raw+=d;ratchet(d);const sg=Math.sign(d);
if(!dir){if(Math.abs(raw-ext)>2){dir=Math.sign(raw-ext);ext=raw}}
else if((raw-ext)*dir>0)ext=raw;
const n=near(raw),chg=n.s!==cur.s;
if(dir&&(raw-ext)*dir<0&&((ext-raw)*dir>2.6||(chg&&sg===-dir))){lock();dir=-dir;ext=raw}
if(chg){cur=n;moved=true;if(ready){ready=null;gems()}tick();$('ring').setAttribute('aria-valuenow',STOPS.indexOf(n.s));$('ring').setAttribute('aria-valuetext',`${PRIN[n.s.k][0]}, ${DYN[n.s.j]}`);say(`${PRIN[n.s.k][0]} × ${DYN[n.s.j]}${has(n.s.k)?', already engaged':''}`);clearTimeout(dwell);dwell=setTimeout(setReady,260)}
cur.abs=n.abs;drawDial()};
const settle=()=>{const t=near(raw).abs;const from=raw;tween(from,t,140,v=>{raw=v;drawDial()}).then(()=>{if(dir&&(raw-ext)*dir>0)ext=raw})};
const zero=async()=>{clearTimeout(dwell);ready=null;const z=Math.round(raw/360)*360,f=raw;gems();await tween(f,z,Math.min(900,200+Math.abs(z-f)*5),v=>{raw=v;$('dial').style.transform=`rotate(${v}deg)`});raw=0;ext=0;dir=0;moved=false;cur=near(0);drawDial()};
const angAt=e=>{const b=$('wheel').getBoundingClientRect(),s=b.width/1254;return Math.atan2(e.clientX-b.left-CX*s,-(e.clientY-b.top-CY*s))*180/Math.PI};
let drag=null;const rg=$('ring');
for(const t of['touchstart','touchmove'])rg.addEventListener(t,e=>e.preventDefault(),{passive:false}); // phones ignore touch-action on SVG shapes and would scroll the page instead
rg.addEventListener('pointerdown',e=>{if(busy||drag!==null)return;e.preventDefault();rg.setPointerCapture(e.pointerId);drag={id:e.pointerId,a:angAt(e)};rg.style.cursor='grabbing'});
rg.addEventListener('pointermove',e=>{if(!drag||e.pointerId!==drag.id||busy)return;const a=angAt(e),d=mod(a-drag.a+180)-180;drag.a=a;const n=Math.ceil(Math.abs(d)/2)||1;for(let i=0;i<n;i++)turn(d/n)});
const up=e=>{if(!drag||e.pointerId!==drag.id)return;drag=null;rg.style.cursor='';if(!busy)settle()};rg.addEventListener('pointerup',up);rg.addEventListener('pointercancel',up);
const stepTo=d=>{const i=STOPS.indexOf(near(raw).s),t=STOPS[(i+d+35)%35],diff=mod((t.a-mod(raw))*d)*d;const n=Math.ceil(Math.abs(diff));for(let q=0;q<n;q++)turn(diff/n)};
rg.addEventListener('keydown',e=>{const d={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1}[e.key];if(d&&!busy){e.preventDefault();stepTo(d)}});
/* ---------- the opal ---------- */
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x[0]===b[i][0]&&x[1]===b[i][1]);
const tapOpal=async()=>{if(busy)return;
if(entered.length||ready){busy=true;const full=ready?[...entered,[ready.k,ready.j]]:entered;const one=full.length===1&&full[0][1]===0?full[0]:entered.length===1&&entered[0][1]===0?entered[0]:null;
if(ready&&full!==entered&&!(one&&one===entered[0]))lock();
await wait(450);if(one)await release(one[0]);else await fail();entered=[];ready=null;gems();paintSeq();await zero();busy=false;return}
awake?sleep():wake()};
const fail=async()=>{say('No chapter answers to that yet. The influence disperses.');hit('dull',.6);buzz([10,40,10]);for(const[k]of[...entered]){smoke(k);entered.shift();gems();await wait(230)}};
const smoke=k=>{if(calm)return;const[x,y]=GEM[k],g=document.createElementNS('http://www.w3.org/2000/svg','g');g.setAttribute('pointer-events','none');g.innerHTML=[0,1,2].map(i=>`<path d="M${x+i*16-16} ${y}q-26-46 4-84t-6-86" fill="none" stroke="#a786a0" stroke-width="${12-i*3}" stroke-linecap="round" opacity=".55"/>`).join('');$('svg').append(g);g.animate([{opacity:0,transform:'translateY(10px)'},{opacity:.9,offset:.3},{opacity:0,transform:'translateY(-60px)'}],{duration:1300,easing:'ease-out'}).onfinish=()=>g.remove()};
const release=async k=>{say(`${PRIN[k][0]} unlocks ${DEST[k].go}. Touch its drawing to go in.`);hit('bolt',.95);buzz([14,190,40]);$('opal').classList.add('lit');await wait(650);if(!awake)$('opal').classList.remove('lit');rouse(k)};
const reset=async()=>{busy=true;say('The currents withdraw.');hit('dull',.5);$('wheel').classList.add('swirl');await wait(350);sleep('');lull();await wait(300);while(entered.length){entered.shift();gems();paintSeq();hit('stop',.4);await wait(220)}clunk();await zero();say('Everything sleeps. Your progress is untouched.');busy=false};
const op=$('opal');let hold=0,held=false;
op.addEventListener('pointerdown',e=>{if(busy)return;op.setPointerCapture(e.pointerId);op.classList.add('down');press();held=false;hold=setTimeout(()=>{held=true;buzz(40);reset()},800)});
const rel=()=>{clearTimeout(hold);if(op.classList.contains('down'))unpress();op.classList.remove('down')};op.addEventListener('pointerup',rel);op.addEventListener('pointercancel',()=>{rel();held=true});
op.addEventListener('click',()=>{if(held){held=false;return}tapOpal()});op.addEventListener('contextmenu',e=>e.preventDefault());
/* ---------- a stone turns the ring by itself ---------- */
const spinTo=async k=>{if(busy)return;busy=true;wakeAudio();gemClick(k);scrollWheel();while(entered.length)entered.shift();gems();paintSeq();sleep('');await wait(250);if(raw)await zero();
const s=STOPS.find(s=>s.k===k&&s.j===0);let go=mod(s.a);if(go<12)go=360+STONE[0]-.5;let done=0;await tween(0,go,600+go*3.2,v=>{const dv=v-done,n=Math.ceil(Math.abs(dv)/2)||1;for(let i=0;i<n;i++)turn(dv/n);done=v});await wait(520);
op.classList.add('down');press();await wait(150);unpress();op.classList.remove('down');busy=false;tapOpal()};
/* ---------- chapters ---------- */
/* ---------- drawings on the page: asleep until their stone calls them ---------- */
const up1=new Set,el=k=>$('sp'+k),flows={};
SPEC.forEach(s=>{const b=el(s.k);b.style.cssText=s.css;b.setAttribute('aria-label',`${DEST[s.k].name}: note page`);b.innerHTML=`<span class="pic"><img src="n-${s.img}.webp" alt="" draggable="false"></span>`;
b.addEventListener('click',()=>up1.has(s.k)?(hit('stop',.3),post({type:'open',to:DEST[s.k].id})):openNotes(s.k))});
const rouse=k=>{const b=el(k),again=up1.has(k);up1.add(k);b.classList.remove('wake');void b.offsetWidth;b.classList.add('on','wake');b.setAttribute('aria-label',`Open ${DEST[k].go}`);b.scrollIntoView({behavior:calm?'auto':'smooth',block:'center'});if(!again&&P0.nectar)setTimeout(()=>up1.has(k)&&startFlow(k),1100)};
const lull=()=>{[...up1].forEach(k=>{el(k).classList.remove('on','wake');el(k).setAttribute('aria-label',`${DEST[k].name}: note page`);stopFlow(k)});up1.clear()};

/* ---------- nectar: a small simulation of one thick thread per drip ----------
   A bead swells at the drip until it is too heavy to hang, then slides. It loses nectar to the paper as it goes,
   so it slows and sticks. The next bead runs faster down the wet trail, joins it and pushes it on.
   The trail behind thins and gathers into beads. Every pixel is lit from the liquid's own height. */
const Q=2,PAD=28,sm=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)};
const makeThread=(cv,L,seed,size)=>{const n=Math.ceil((L+26)*Q),w=PAD*2*Q;cv.width=w;cv.height=n;cv.style.width=PAD*2+'px';cv.style.height=n/Q+'px';
const cx=cv.getContext('2d'),C=new Float32Array(n),TW=new Float32Array(n),WET=new Float32Array(n),W=new Float32Array(n),LW=new Float32Array(n).fill(-1),FR=new Float32Array(n),BD=new Float32Array(n);
const wob=(y,f,s)=>Math.sin(y/f+s*1.7)+.6*Math.sin(y/f*2.3+s*4.1);
for(let i=0;i<n;i++){const y=i/Q,r=Math.min(1,y/50);C[i]=PAD+r*((wob(y,58,seed)-wob(0,58,seed))*3.4+(wob(y,19,seed+2)-wob(0,19,seed+2))*.7);FR[i]=.62+.38*Math.sin(y/11+seed*3)*Math.sin(y/29+seed);BD[i]=Math.max(0,Math.sin(y/7.6+seed*5+1.5*Math.sin(y/21+seed)))**3}
const drops=[];let hang=1.2,gap=0,made=0,done=false,t=0;const need=()=>size*(made?.74+.12*Math.sin(made*2.4+seed):1),MAX=5;
const step=dt=>{t+=dt;
 if(made<MAX){if(gap>0)gap-=dt;else{hang+=dt*(need()/(made?3.4:2.6));if(hang>=need()){drops.push({y:hang*.75,r:hang,v:4});hang=1.2;made++;gap=1.6+made*1.5}}}
 drops.sort((a,b)=>b.y-a.y);
 for(let q=0;q<drops.length;q++){const d=drops[q],i=Math.min(n-1,Math.floor(d.y*Q)),wet=WET[Math.min(n-1,i+Math.round(d.r*Q))],pull=Math.max(0,d.r-2.3);
  let v=2.15*pull*pull*(1+1.5*wet)*(.35+.65*FR[i])*Math.min(1,Math.max(0,(L-d.y)/26));d.v+=(v-d.v)*Math.min(1,dt*5);if(d.v<.35)d.v=0;const y0=d.y;d.y+=d.v*dt;d.r-=(d.y-y0)*(.0135-.0095*wet)*size/7;
  for(let j=Math.floor(Math.max(0,y0-d.r*.2)*Q);j<=Math.min(n-1,d.y*Q);j++){TW[j]=Math.max(TW[j],d.r*.46);WET[j]=1}
  if(q&&drops[q-1].y-d.y<(drops[q-1].r+d.r)*.95){const a=drops[q-1];for(let j=Math.floor(Math.max(0,d.y)*Q);j<=Math.min(n-1,a.y*Q);j++)TW[j]=Math.max(TW[j],d.r*.44);a.r=Math.min(size*1.16,Math.cbrt(a.r**3+d.r**3));a.v=Math.max(a.v,d.v*.6);drops.splice(q--,1)}}
 const k=Math.exp(-dt/3.2),kw=Math.exp(-dt/16);for(let i=0;i<n;i++)if(TW[i]>0){const m=size*(.13+.24*BD[i]);TW[i]=m+(TW[i]-m)*k;WET[i]*=kw}
 for(let a=0;a<3;a++){let pr=TW[0];for(let i=1;i<n-1;i++){const c0=TW[i];if(c0>0&&TW[i+1]>0&&pr>0)TW[i]=c0+.24*(pr-2*c0+TW[i+1]);pr=c0}} // surface tension levels it
 if(made>=MAX&&drops.every(d=>d.v===0)){done=done||t;}};
const shape=()=>{for(let i=0;i<n;i++){const y=i/Q;let p=TW[i]**4;for(const d of drops){const u=(y-d.y)/d.r;if(u>1.12||u<-9)continue;const f=u>0?Math.sqrt(Math.max(0,1-(u/1.12)**2)):1/(1+Math.abs(u/1.7)**2.3);p+=(d.r*f)**4}
  if(hang>1.25){const u=(y-hang*.55)/hang;if(u<1.1)p+=(hang*(u>0?Math.sqrt(Math.max(0,1-(u/1.1)**2)):1/(1+Math.abs(u/1.2)**2)))**4}
  W[i]=p**.25*(y<6?.3+.7*Math.sin(y/6*1.5708):1)}
 for(let a=0;a<9;a++){let pr=W[0];for(let i=1;i<n-1;i++){const c=W[i];if(c>0)W[i]=(pr+2*c+W[i+1])/4;pr=c}}};
const paint=()=>{shape();const sh=Math.round(2.6*Q);let dirty=0;const done1=[];
 for(let i=0;i<n;i++){let ch=false;for(let j=Math.max(0,i-sh-3);j<=Math.min(n-1,i+1);j++)if(Math.abs(W[j]-LW[j])>.025){ch=true;break}if(!ch)continue;dirty=1;done1.push(i);
  const im=cx.createImageData(w,1),D=im.data,c=C[i]*Q,wi=W[i]*Q,i0=Math.max(0,i-1),i1=Math.min(n-1,i+1),dW=(W[i1]-W[i0])*Q/2,dC=(C[i1]-C[i0])*Q/2,s=Math.max(0,i-sh),ws=W[s]*Q,cs=C[s]*Q+2.1*Q,big=Math.min(1,wi/(4*Q));
  for(let x=0;x<w;x++){const px=x+.5,e=wi-Math.abs(px-c);let r=0,g=0,b=0,a=0;
   if(ws>.4){const es=ws-Math.abs(px-cs);const sa=sm(-2.6*Q,1.2*Q,es)*.36*Math.min(1,ws/(2*Q));r=74;g=30;b=10;a=sa}
   if(wi>.5&&e>-.6){const cov=Math.min(1,Math.max(0,e+.6)),u=Math.min(.985,Math.max(-.985,(px-c)/wi)),z=Math.sqrt(1-u*u),h=.86;
    let nx=h*u/z,ny=-h*dW/z+h*u*dC/z*-1;const len=Math.hypot(nx,ny,1);nx/=len;ny/=len;const nz=1/len;
    const df=Math.max(0,-.46*nx-.55*ny+.70*nz),glow=Math.max(0,.62*nx+.62*ny)*(.55+.45*z)*big;
    const lo=[196,140,76],md=[250,226,178],hi=[255,249,228];const q=sm(.12,.66,df),q2=sm(.62,.98,df);
    let R=lo[0]+(md[0]-lo[0])*q,G=lo[1]+(md[1]-lo[1])*q,B=lo[2]+(md[2]-lo[2])*q;R+=(hi[0]-R)*q2;G+=(hi[1]-G)*q2;B+=(hi[2]-B)*q2;
    R+=(255-R)*glow*.55;G+=(222-G)*glow*.5;B+=(160-B)*glow*.35;
    const sp=Math.pow(Math.max(0,-.30*nx-.37*ny+.88*nz),46)*(.35+.65*big);R+=(255-R)*sp;G+=(255-G)*sp;B+=(250-B)*sp;
    const ed=1-sm(.2,1.05+.75*big,e/Q*1.25);R+=(98-R)*ed*.78;G+=(48-G)*ed*.78;B+=(20-B)*ed*.78;
    const A=cov+a*(1-cov);r=(R*cov+r*a*(1-cov))/A;g=(G*cov+g*a*(1-cov))/A;b=(B*cov+b*a*(1-cov))/A;a=A}
   const o=x*4;D[o]=r;D[o+1]=g;D[o+2]=b;D[o+3]=a*255}
  cx.putImageData(im,0,i)}
 for(const i of done1)LW[i]=W[i];return dirty};
return{step,paint,get done(){return done&&t-done>14}}};
const live=new Set;let last=0;
const loop=now=>{const dt=Math.min(.05,(now-last)/1000);if(dt>=.022){last=now;live.forEach(f=>{if(!f.seen)return;f.th.forEach(x=>{x.step(dt);x.paint()});if(f.th.every(x=>x.done))live.delete(f)})}if(live.size)requestAnimationFrame(loop)};
const watch=new IntersectionObserver(es=>es.forEach(e=>{const f=flows[e.target.id.slice(2)];if(f)f.seen=e.isIntersecting||e.boundingClientRect.top<0&&e.boundingClientRect.bottom>-420}),{rootMargin:'420px 0px 0px 0px'});
const startFlow=k=>{stopFlow(k);const s=SPEC.find(s=>s.k===k),b=el(k),p=b.querySelector('.pic'),w=p.offsetWidth,h=p.offsetHeight,a=parseFloat(getComputedStyle(b).getPropertyValue('--t'))*Math.PI/180;
const room=$('book').getBoundingClientRect().bottom-b.getBoundingClientRect().top;
const th=s.drip.map(([u,v],n)=>{const X=(u-.5)*w,Y=(v-.5)*h,x=w/2+X*Math.cos(a)-Y*Math.sin(a),y=h/2+X*Math.sin(a)+Y*Math.cos(a),c=document.createElement('canvas');c.style.left=x-PAD+'px';c.style.top=y-5+'px';b.append(c);return makeThread(c,Math.max(60,Math.min(n?150:300,room-y-40)),k*1.9+n*2.7+1.3,n?5.2:7.2)});
const f=flows[k]={th,seen:true};live.add(f);watch.observe(b);if(live.size===1){last=performance.now();requestAnimationFrame(loop)}};
const stopFlow=k=>{const f=flows[k];if(!f)return;live.delete(f);delete flows[k];watch.unobserve(el(k));el(k).querySelectorAll('canvas').forEach(c=>c.animate([{opacity:1},{opacity:0}],600).onfinish=()=>c.remove())};

/* ---------- note pages ---------- */
const goHome=()=>{if(!$('page').classList.contains('on'))return;$('page').classList.remove('on');$('page').setAttribute('aria-hidden','true');post({type:'page',open:false})};
const openNotes=k=>{const s=SPEC.find(s=>s.k===k),p=$('page');$('pt').textContent=DEST[k].name;p.classList.remove('big');$('pz').textContent='Zoom in';$('pi').src=s.note;$('pi').alt=`${DEST[k].name}, note page`;$('ps').textContent=`Asleep. The ${HUE[k]} stone wakes it.`;p.scrollTo(0,0);p.classList.add('on');p.setAttribute('aria-hidden','false');post({type:'page',open:true})};
$('pz').onclick=()=>{$('pz').textContent=$('page').classList.toggle('big')?'Zoom out':'Zoom in'};

addEventListener('keydown',e=>{if(e.key==='Escape')goHome()});$('ph').onclick=goHome;
/* ---------- data from the app ---------- */
let ready1=false,problem='',saidN=0,closesN=0;
window.everwilt={set(json){const s=JSON.parse(json),was=P0.nectar,first=!G||!s.game;P0=s.prefs;
if(was!==P0.nectar)up1.forEach(k=>P0.nectar?startFlow(k):stopFlow(k));
const fresh=!ready1&&s.loaded||!!G!==!!s.game||problem!==s.problem;ready1=s.loaded;problem=s.problem;G=s.game;ASPECTS=G?G.aspects:[];RITUALS=G?G.rituals:[];
paintStat();paintStars();NINE.forEach(i=>settleAspect(i,first));
if(fresh)greet();else if(view?.a!=null&&ASPECTS[view.a])show(aspectRec(view.a),view);else if(view?.r!=null&&RITUALS[view.r])show(ritRec(view.r),view);else if(view?.all)rituals();
if(s.said.n>saidN){saidN=s.said.n;say(s.said.text);const m=$('voice').querySelector('.rec');if(m){const n=document.createElement('p');n.textContent=s.said.text;n.style.textAlign='center';m.append(n)}}
if(s.closes>closesN){closesN=s.closes;goHome()}}};
paintNectar();paintStat();paintStars();gems();drawDial();
}
