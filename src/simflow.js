// Phone flow ("Símaferlið") for the simulation: a realistic phone on the left goes through what one guest
// actually sees (lock-screen SMS, the message thread, the REAL guest page at /g/hermun, the confirmation SMS),
// and a flow diagram on the right shows where every step goes: Veðurvaki, SMS/email provider, the guest,
// staff, Bókun, webhooks, the model. Each box says whether that link is connected today (from /api/flow).
// Nothing is stored or sent: the guest page runs in simulation mode on the server.
let FLOW=null;

const FLOWTXT={
  is:{
    title:"Símaferlið · einn gestur, skref fyrir skref",sub:"Vinstra megin er það sem gesturinn sér. Hægra megin hvert hvert skref fer í kerfunum.",
    lanes:["Veðurvaki","Gestur · sími","Starfsfólk · Bókun"],
    prev:"Til baka",next:"Áfram",close:"Loka símaferlinu",auto:"Velja fyrir gestinn",tryit:"Prófaðu sjálf(ur): veldu á gestasíðunni í símanum.",
    st:{connected:"Tengt",missing:"Ekki tengt",dry:"Dry-run: ekki sent",live:"Sent í alvöru",manual:"Handvirkt",mock:"Gervi-Bókun",bokun:"Bókun tengt",test:"Bókun prófun",none:"Ekki tengt",hooks:n=>n?`${n} áskrifandi`:"Engin áskrift",auto:"Sjálfvirkt",db:"Vistað í gagnagrunni",files:"Vistað í skrám"},
    steps:[
      ["Vaktstjóri aflýsir",0,"Ákvörðunin er skráð með spánni, hver ákvað og hvenær."],
      ["SMS og tölvupóstur fara út",0,"Twilio sendir SMS, Resend sendir tölvupóst, á tungumáli gestsins."],
      ["Síminn titrar",1,"Tilkynning á lásskjá: stutt SMS með einkahlekk."],
      ["Gestur opnar skilaboðin",1,"Í skilaboðunum er hlekkur sem gildir aðeins fyrir þessa bókun."],
      ["Gestasíðan opnast",1,"Engin innskráning. Ástæðan á mannamáli og valmöguleikar með lausum sætum og veðri."],
      ["Gestur velur",1,"Ný dagsetning, önnur ferð, inneign eða endurgreiðsla."],
      ["Beiðni berst Veðurvaka",0,"Birtist undir „Guest requests“ með nákvæmu verkefni. Sætin eru tekin frá."],
      ["Staðfesting: móttekið",1,"Gesturinn fær strax SMS um að valið sé móttekið."],
      ["Starfsmaður samþykkir og breytir í Bókun",2,"Fylgir verkefninu og smellir á „Mark done“. Bókun er ekki uppfærð sjálfkrafa."],
      ["Staðfesting: frágengið",1,"Gesturinn fær lokastaðfestingu, og inneignarkóða ef það var valið."],
      ["Útkoman skráð",0,"Webhook til annarra kerfa og útkoman fer í næturþjálfun líkansins."],
    ],
    lock:"Ýttu til að opna",today:"Í dag",now:"núna",msgs:"SMS",placeholder:"Textaskilaboð",
    todo:"Verkefni í „Guest requests“",admin:"Stjórnun · Guest requests",approve:"Samþykkja",done:"Mark done",bokun:"Bókun",
    email:"Tölvupóstur",nochoice:"Gesturinn hefur ekki valið ennþá.",
  },
  en:{
    title:"The phone flow · one guest, step by step",sub:"Left: what the guest sees. Right: where each step goes in your systems.",
    lanes:["Veðurvaki","Guest · phone","Staff · Bókun"],
    prev:"Back",next:"Next",close:"Close the phone flow",auto:"Choose for the guest",tryit:"Try it yourself: choose on the guest page in the phone.",
    st:{connected:"Connected",missing:"Not connected",dry:"Dry run: not sent",live:"Really sent",manual:"Manual",mock:"Test bookings",bokun:"Bókun connected",test:"Bókun test",none:"Not connected",hooks:n=>n?`${n} subscriber${n>1?"s":""}`:"No subscription",auto:"Automatic",db:"Stored in database",files:"Stored in files"},
    steps:[
      ["The duty manager cancels",0,"The decision is recorded with the forecast, who decided and when."],
      ["SMS and email go out",0,"Twilio sends the SMS, Resend the email, in the guest's language."],
      ["The phone buzzes",1,"Lock-screen notification: a short SMS with a private link."],
      ["The guest opens the message",1,"The message holds a link that only works for this booking."],
      ["The guest page opens",1,"No login. The reason in plain words, and options with free seats and weather."],
      ["The guest chooses",1,"A new date, another tour, a voucher or a refund."],
      ["The request reaches Veðurvaki",0,"Shown under Guest requests with an exact to-do. The seats are held."],
      ["Confirmation: received",1,"The guest gets an SMS right away that the choice was received."],
      ["Staff approve and change Bókun",2,"They follow the to-do and click Mark done. Bókun is not updated automatically."],
      ["Confirmation: done",1,"The guest gets the final confirmation, and a voucher code if chosen."],
      ["Outcome recorded",0,"Webhook to other systems, and the outcome goes into nightly model training."],
    ],
    lock:"Tap to open",today:"Today",now:"now",msgs:"SMS",placeholder:"Text Message",
    todo:"To-do in Guest requests",admin:"Admin · Guest requests",approve:"Approve",done:"Mark done",bokun:"Bókun",
    email:"Email",nochoice:"The guest has not chosen yet.",
  },
};

const fesc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const linkify=t=>fesc(t).replace(/(https?:\/\/\S+|\/g\/hermun\S*)/g,m=>`<a href="#" class="smslink">${m.startsWith("/")?location.host+m.replace(/\?.*/,"/…"):m.replace(/\?.*/,"…")}</a>`);

function flowQuery(d,L){
  const p=d.w.R.parts&&d.w.R.parts[0],f=(d.w.t.f||{})[p&&p.k];
  const q={t:d.w.t.id,d:hDate(d.w.h).toISOString(),k:"cancelled",lang:L,pax:2};
  if(p&&p.k==="g")Object.assign(q,{r:"wind",gust:Math.round(p.v),limit:f?f[1]:Math.round(p.hi||p.v)});
  else if(p&&p.k==="p")Object.assign(q,{r:"rain",precip:p.v});
  else if(p&&p.k==="c")q.r="cloud";
  return new URLSearchParams(q).toString();
}

async function flowOpen(){
  if(FLOW)return;
  const L=SIM?SIM.lang:(/[?&]simi=en\b/.test(location.search)?"en":"is"),d=simFacts();if(!d)return;
  const q=flowQuery(d,L);
  FLOW={i:0,L,d,q,status:null,msgs:null,choice:null,clock:hDate(d.w.h-0).getTime()};
  const ov=document.createElement("div");ov.id="simflow";ov.setAttribute("role","dialog");ov.setAttribute("aria-modal","true");ov.setAttribute("aria-label",FLOWTXT[L].title);
  document.body.appendChild(ov);document.body.classList.add("flowon");
  window.addEventListener("message",flowMsg);document.addEventListener("keydown",flowKeys,true);
  const [st,ms]=await Promise.all([fetch("/api/flow").then(r=>r.ok?r.json():null).catch(()=>null),fetch(`/api/guest/hermun/messages?${q}`).then(r=>r.ok?r.json():null).catch(()=>null)]);
  if(!FLOW)return;FLOW.status=st;FLOW.msgs=ms;
  // decision time: shortly after "now" in the simulation, before the deadline
  FLOW.clock=Date.now();
  flowDraw();
}
function flowClose(){
  if(!FLOW)return;window.removeEventListener("message",flowMsg);document.removeEventListener("keydown",flowKeys,true);
  const e=document.getElementById("simflow");if(e)e.remove();document.body.classList.remove("flowon");FLOW=null;
  const b=document.getElementById("simFlowBtn");if(b)b.focus();
}
function flowKeys(e){if(!FLOW)return;if(e.key==="Escape"){e.stopPropagation();flowClose()}
  else if(e.target.tagName!=="IFRAME"&&e.key==="ArrowRight"){e.stopPropagation();flowGo(FLOW.i+1)}
  else if(e.target.tagName!=="IFRAME"&&e.key==="ArrowLeft"){e.stopPropagation();flowGo(FLOW.i-1)}}
async function flowMsg(e){
  if(!FLOW||e.origin!==location.origin||!e.data||e.data.vv!=="guest")return;
  if(e.data.step==="choose"&&FLOW.pendingPick&&e.source)e.source.postMessage({vv:"autopick"},location.origin);
  if(e.data.step==="chosen"&&e.data.choice){FLOW.choice=e.data.choice;FLOW.pendingPick=false;
    const r=await fetch(`/api/guest/hermun/messages?${FLOW.q}&choice=${encodeURIComponent(JSON.stringify(e.data.choice))}`).catch(()=>null);
    if(FLOW&&r&&r.ok)FLOW.msgs=await r.json();
    if(FLOW&&FLOW.i<=5)setTimeout(()=>FLOW&&flowGo(6),900)}
}
function flowGo(i){if(!FLOW)return;const n=FLOWTXT[FLOW.L].steps.length;
  if(i>=6&&!FLOW.choice){flowAutoPick();return}
  FLOW.i=Math.max(0,Math.min(n-1,i));flowDraw()}
// Choose the first offered option inside the guest page, as a guest would (the page does the real request).
function flowAutoPick(){
  FLOW.pendingPick=true;
  if(FLOW.i<4||FLOW.i>5){FLOW.i=5;flowDraw();return}             // the page asks for the pick once it has loaded
  if(FLOW.i===4){FLOW.i=5;flowDraw()}
  const fr=document.querySelector("#simflow iframe");if(fr&&fr.contentWindow)fr.contentWindow.postMessage({vv:"autopick"},location.origin);
}

function badge(kind,text){return `<span class="fb ${kind}">${fesc(text)}</span>`}
function stepBadges(k){
  const S=FLOW.status,T=FLOWTXT[FLOW.L].st;if(!S)return "";
  const dry=S.messaging!=="live";
  switch(k){
    case 0:return badge("ok",T[S.storage==="database"?"db":"files"]);
    case 1:return badge(S.sms==="connected"?"ok":"off",`SMS: ${T[S.sms]}`)+badge(S.email==="connected"?"ok":"off",`Email: ${T[S.email]}`)+badge(dry?"warn":"ok",dry?T.dry:T.live);
    case 2:case 7:case 9:return badge(dry||S.sms!=="connected"?"warn":"ok",dry||S.sms!=="connected"?T.dry:T.live);
    case 4:case 5:return badge("ok",T.connected);
    case 6:return badge("ok",T.connected)+badge(S.webhooks?"ok":"off",`Webhook: ${T.hooks(S.webhooks)}`);
    case 8:return badge("warn",T.manual)+badge(S.bookings==="bokun"?"ok":S.bookings==="none"?"off":"warn",{bokun:T.bokun,"bokun-test":T.test,mock:T.mock,none:`Bókun: ${T.none}`}[S.bookings]||"Bókun");
    case 10:return badge(S.webhooks?"ok":"off",`Webhook: ${T.hooks(S.webhooks)}`)+badge("ok",T.auto);
    default:return "";
  }
}

function flowDiagram(){
  const T=FLOWTXT[FLOW.L];
  const rows=T.steps.map(([h,lane,txt],k)=>{
    const state=k<FLOW.i?"done":k===FLOW.i?"cur":"";
    return `<li class="fr ${state}" style="--lane:${lane}"><button class="fc lane${lane}" data-k="${k}" aria-current="${k===FLOW.i?"step":"false"}">
      <span class="fn">${k<FLOW.i?"✓":k+1}</span><span class="ft"><b>${fesc(h)}</b>${k===FLOW.i?`<span>${fesc(txt)}</span>`:""}<span class="fbs">${stepBadges(k)}</span></span></button></li>`}).join("");
  return `<div class="flane-h">${T.lanes.map((l,i)=>`<span class="lane${i}">${fesc(l)}</span>`).join("")}</div><ol class="flow">${rows}</ol>`;
}

// ---------- the phone ----------
const ICONS={
  signal:'<svg viewBox="0 0 18 12" width="17" height="11"><rect x="0" y="8" width="3" height="4" rx=".8"/><rect x="5" y="5.5" width="3" height="6.5" rx=".8"/><rect x="10" y="3" width="3" height="9" rx=".8"/><rect x="15" y="0" width="3" height="12" rx=".8"/></svg>',
  wifi:'<svg viewBox="0 0 16 12" width="15" height="11"><path d="M8 11.5 5.6 9a3.4 3.4 0 0 1 4.8 0Zm-4.3-4.3a6 6 0 0 1 8.6 0l1.4-1.4a8 8 0 0 0-11.4 0ZM.9 4.4a10 10 0 0 1 14.2 0l1.4-1.4a12 12 0 0 0-17 0Z"/></svg>',
  batt:'<svg viewBox="0 0 27 12" width="25" height="11"><rect x=".5" y=".5" width="22" height="11" rx="3" fill="none" stroke="currentColor" opacity=".45"/><rect x="2" y="2" width="16" height="8" rx="1.6"/><path d="M24 4v4c.9-.3 1.5-1.1 1.5-2S24.9 4.3 24 4Z" opacity=".45"/></svg>',
  back:'<svg viewBox="0 0 12 20" width="11" height="18"><path d="M10 2 2 10l8 8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  lock:'<svg viewBox="0 0 12 14" width="10" height="12"><path d="M3 6V4a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="1" y="6" width="10" height="7.5" rx="1.6"/></svg>',
  msg:'<svg viewBox="0 0 24 24" width="22" height="22"><rect width="24" height="24" rx="6" fill="#34c759"/><path d="M12 5.5c-4.1 0-7.3 2.6-7.3 5.9 0 1.9 1.1 3.6 2.8 4.7-.1.9-.6 2-1.4 2.7 1.7-.1 3.1-.8 4-1.6.6.1 1.2.2 1.9.2 4.1 0 7.3-2.6 7.3-6S16.1 5.5 12 5.5Z" fill="#fff"/></svg>',
};
function pclock(){const t=new Date(FLOW.clock+FLOW.i*4*60e3);return `${String(t.getHours()).padStart(2,"0")}:${String(t.getMinutes()).padStart(2,"0")}`}
function statusBar(dark){return `<div class="psb${dark?" dk":""}"><span class="pt">${pclock()}</span><span class="pi">${ICONS.signal}${ICONS.wifi}${ICONS.batt}</span></div>`}
function screen(){
  const T=FLOWTXT[FLOW.L],M=FLOW.msgs||{},i=FLOW.i,from=M.from||"Arctic Adventures";
  const dt=new Date(FLOW.clock),longDate=FLOW.L==="is"
    ?`${["sunnudagur","mánudagur","þriðjudagur","miðvikudagur","fimmtudagur","föstudagur","laugardagur"][dt.getDay()]} ${dt.getDate()}. ${["janúar","febrúar","mars","apríl","maí","júní","júlí","ágúst","september","október","nóvember","desember"][dt.getMonth()]}`
    :new Intl.DateTimeFormat("en-GB",{weekday:"long",day:"numeric",month:"long"}).format(dt);
  if(i<=2){
    const notif=i>=1&&M.first?`<button class="pn${i===2?" pop":""}" data-go="3"><span class="pnh">${ICONS.msg}<b>${T.msgs.toUpperCase()}</b><em>${T.now}</em></span><b class="pns">${fesc(from)}</b><span class="pnt">${fesc(M.first.sms)}</span></button>`:"";
    return `<div class="pscr lockscr">${statusBar(true)}<div class="plk">${ICONS.lock}</div><div class="pdate">${fesc(longDate.charAt(0).toUpperCase()+longDate.slice(1))}</div><div class="pbig">${pclock()}</div>${notif}<div class="phint">${i>=1?T.lock:""}</div></div>`;
  }
  if(i===3||i>=7){
    const b=[];const stamp=t=>`<div class="pstamp">${T.today} ${t}</div>`;
    if(M.first)b.push(stamp(pclock()),`<div class="pbub">${linkify(M.first.sms)}</div>`);
    if(i>=7&&M.confirm)b.push(stamp(pclock()),`<div class="pbub">${linkify(M.confirm.sms)}</div>`);
    if(i>=9&&M.approved)b.push(`<div class="pbub">${linkify(M.approved.sms)}</div>`);
    return `<div class="pscr msgscr">${statusBar()}<div class="pmh"><span class="pbk">${ICONS.back}</span><div class="pav">${fesc(from.split(/\s+/).map(w=>w[0]).join("").slice(0,2))}</div><b>${fesc(from)}</b><span class="psm">${T.msgs} · ${fesc(M.phone?"+354 …":"")}</span></div>
      <div class="pms">${b.join("")}</div><div class="pin"><span>${T.placeholder}</span></div></div>`;
  }
  // guest page in a phone browser
  return `<div class="pscr webscr">${statusBar()}<div class="purl">${ICONS.lock}<span>${fesc(location.host)}</span></div>
    <div class="pweb"><iframe title="Gestasíða" src="/g/hermun?${FLOW.q}" loading="eager"></iframe></div></div>`;
}
function sidePanel(){
  const T=FLOWTXT[FLOW.L],i=FLOW.i,M=FLOW.msgs||{};
  if(i===6||i===8){
    const who=M.name||"Gestur";
    return `<div class="fadmin"><div class="fah">${fesc(T.admin)}</div>
      <div class="farow"><b>${fesc(who)}</b><span>HERMUN-1 · 2 pax</span></div>
      <p class="fatodo"><b>${fesc(T.todo)}:</b> ${fesc(M.todo||T.nochoice)}</p>
      <div class="fabtn"><span class="${i===8?"on":""}">${T.approve}</span><span class="${i===8?"on":""}">${T.done}</span><span class="bk">→ ${T.bokun}</span></div></div>`;
  }
  if((i===1||i===2)&&M.first)return `<div class="fadmin"><div class="fah">${fesc(T.email)}: ${fesc(M.first.subject)}</div><pre class="fmail">${fesc(M.first.email)}</pre></div>`;
  if(i===4||i===5)return `<p class="note">${T.tryit}</p>`;
  return "";
}
function flowDraw(){
  const ov=document.getElementById("simflow");if(!ov||!FLOW)return;
  const T=FLOWTXT[FLOW.L],n=T.steps.length,i=FLOW.i,keepFrame=ov.querySelector("iframe")&&i>=4&&i<=6&&ov.dataset.screen==="web";
  const [h,,txt]=T.steps[i];
  if(keepFrame){ // keep the guest page alive while moving between "opens" and "chooses"
    ov.querySelector(".fdiag").innerHTML=flowDiagram();ov.querySelector(".fstep").innerHTML=`<span class="k">${i+1}/${n}</span><h3>${fesc(h)}</h3><p>${fesc(txt)}</p>${sidePanel()}`;
    ov.querySelector(".psb .pt").textContent=pclock();bindFlow(ov);return}
  ov.dataset.screen=i>=4&&i<=6?"web":"other";
  ov.innerHTML=`<div class="fwrap">
    <div class="fhead"><div><h2>${fesc(T.title)}</h2><p>${fesc(T.sub)}</p></div><button class="x" id="flowX" aria-label="${fesc(T.close)}">×</button></div>
    <div class="fbody">
      <div class="fphonecol"><div class="iphone"><div class="island"></div>${screen()}<div class="homebar"></div></div></div>
      <div class="fright">
        <div class="fstep"><span class="k">${i+1}/${n}</span><h3>${fesc(h)}</h3><p>${fesc(txt)}</p>${sidePanel()}</div>
        <div class="fdiag">${flowDiagram()}</div>
      </div>
    </div>
    <div class="fnav"><button class="btn" id="flowPrev"${i?"":" disabled"}>${T.prev}</button>
      ${i===4||i===5?`<button class="btn" id="flowAuto">${T.auto}</button>`:""}
      <button class="btn primary" id="flowNext">${i===n-1?T.close:T.next}</button></div></div>`;
  bindFlow(ov);
  const pm=ov.querySelector(".pms");if(pm)pm.scrollTop=pm.scrollHeight;
  const f=ov.querySelector("#flowNext");if(f&&!ov.contains(document.activeElement))f.focus({preventScroll:true});
}
function bindFlow(ov){
  const q=s=>ov.querySelector(s);
  const cur=ov.querySelector(".fr.cur");if(cur&&innerWidth>900)cur.scrollIntoView({block:"nearest"});
  q("#flowX").onclick=flowClose;q("#flowPrev").onclick=()=>flowGo(FLOW.i-1);
  q("#flowNext").onclick=()=>FLOW.i===FLOWTXT[FLOW.L].steps.length-1?flowClose():flowGo(FLOW.i+1);
  const a=q("#flowAuto");if(a)a.onclick=flowAutoPick;
  ov.querySelectorAll("[data-k]").forEach(b=>b.onclick=()=>flowGo(+b.dataset.k));
  ov.querySelectorAll("[data-go]").forEach(b=>b.onclick=()=>flowGo(+b.dataset.go));
  ov.querySelectorAll(".smslink").forEach(a=>a.onclick=e=>{e.preventDefault();flowGo(4)});
}
