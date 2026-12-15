// "Norðurljós núna · fyrir leiðsögumenn": live solar wind at L1 (Bz, speed, density), Kp past + forecast,
// OVATION probability at each aurora site, and a "tonight" table that combines darkness, the cloud forecast
// at the site and expected activity. Data: /api/aurora/now (NOAA SWPC) + the dashboard's own forecast.

const AUR_LEVEL={strong:["Mikil virkni","var(--go)","▲▲"],good:["Góð virkni","var(--go)","▲"],some:["Einhver virkni","var(--change)","●"],quiet:["Róleg","var(--muted)","○"]};
const n1=v=>v==null?"–":String(Math.round(v*10)/10).replace(".",",").replace("-","−");

// Small single-series line chart (one per measure, never a dual axis), with a hover crosshair + tooltip.
// zero: draw a zero line and tint the area below it (southward Bz = good for aurora).
function swChart(id,rows,key,{label,unit,zero=false,good=null,goodLabel="",delayMin=null}){
  const pts=rows.filter(r=>r[key]!=null);if(pts.length<2)return `<div class="swc"><div class="swh"><b>${label}</b><span class="note">Engin gögn</span></div></div>`;
  const W=600,H=120,P={l:38,r:8,t:8,b:18};
  const t0=Date.parse(pts[0].t),t1=Date.parse(pts[pts.length-1].t);
  let lo=Math.min(...pts.map(r=>r[key])),hi=Math.max(...pts.map(r=>r[key]));
  if(zero){const m=Math.max(Math.abs(lo),Math.abs(hi),5);lo=-m;hi=m}else{lo=Math.min(lo,good??lo);hi=Math.max(hi,good??hi);const pad=(hi-lo)*.1||1;lo=Math.max(0,lo-pad);hi+=pad}
  const x=t=>P.l+(Date.parse(t)-t0)/(t1-t0||1)*(W-P.l-P.r),y=v=>P.t+(hi-v)/(hi-lo||1)*(H-P.t-P.b);
  const path=pts.map((r,i)=>`${i?"L":"M"}${x(r.t).toFixed(1)},${y(r[key]).toFixed(1)}`).join("");
  const ticks=[lo,zero?0:(lo+hi)/2,hi].map(v=>`<text x="${P.l-5}" y="${y(v)+3.5}" text-anchor="end">${n1(v)}</text><line x1="${P.l}" x2="${W-P.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/>`).join("");
  const hrs=[];for(let ms=Math.ceil(t0/3600e3)*3600e3;ms<=t1;ms+=3600e3){const d=new Date(ms);if(rows.length>100&&d.getUTCHours()%3)continue;hrs.push(`<text x="${x(d.toISOString())}" y="${H-4}" text-anchor="middle">${String(d.getUTCHours()).padStart(2,"0")}</text>`)}
  const under=zero?`<clipPath id="${id}-c"><rect x="${P.l}" y="${y(0)}" width="${W-P.l-P.r}" height="${H-P.b-y(0)}"/></clipPath><path d="${path}L${x(pts[pts.length-1].t)},${y(0)}L${x(pts[0].t)},${y(0)}Z" class="under" clip-path="url(#${id}-c)"/>`:"";
  const gl=good!=null?`<line x1="${P.l}" x2="${W-P.r}" y1="${y(good)}" y2="${y(good)}" class="goodline"/><text x="${W-P.r-2}" y="${y(good)-3}" text-anchor="end" class="goodtxt">${goodLabel}</text>`:"";
  const last=pts[pts.length-1];
  // Measured ~1.5 million km upstream: what was measured delayMin ago reaches Earth now; later readings are on their way.
  let arr="";if(delayMin!=null&&delayMin>0){const ta=t1-delayMin*60e3;if(ta>t0){const xa=x(new Date(ta).toISOString());
    arr=`<rect x="${xa}" y="${P.t}" width="${W-P.r-xa}" height="${H-P.t-P.b}" class="onway"/><line x1="${xa}" x2="${xa}" y1="${P.t}" y2="${H-P.b}" class="arrline"/><text x="${xa-3}" y="${P.t+9}" text-anchor="end" class="arrtxt">nær jörðu núna</text><text x="${xa+3}" y="${P.t+9}" class="arrtxt">á leiðinni</text>`}}
  return `<div class="swc"><div class="swh"><b>${label}</b><span class="swv">${n1(last[key])} <small>${unit}</small></span></div>
    <svg class="swsvg" id="${id}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${label}, síðustu klukkustundir. Nýjasta gildi ${n1(last[key])} ${unit}">
      ${arr}${ticks}${zero?`<line x1="${P.l}" x2="${W-P.r}" y1="${y(0)}" y2="${y(0)}" class="zero"/>`:""}${under}${gl}<path d="${path}" class="ln"/>${hrs.join("")}
      <line class="xh" y1="${P.t}" y2="${H-P.b}" x1="-10" x2="-10"/><circle class="xd" r="4" cx="-10" cy="-10"/>
    </svg><div class="swtip" hidden></div></div>`;
}
function bindSwHover(root,rows,key,unit){
  const svg=root.querySelector("svg"),tip=root.querySelector(".swtip");if(!svg)return;
  const pts=rows.filter(r=>r[key]!=null);if(pts.length<2)return;
  const W=600,P={l:38,r:8},t0=Date.parse(pts[0].t),t1=Date.parse(pts[pts.length-1].t);
  svg.addEventListener("pointermove",e=>{const b=svg.getBoundingClientRect(),fx=(e.clientX-b.left)/b.width*W;
    const tm=t0+(fx-P.l)/(W-P.l-P.r)*(t1-t0);let best=pts[0];for(const r of pts)if(Math.abs(Date.parse(r.t)-tm)<Math.abs(Date.parse(best.t)-tm))best=r;
    const xx=P.l+(Date.parse(best.t)-t0)/(t1-t0)*(W-P.l-P.r),line=svg.querySelector(".xh"),dot=svg.querySelector(".xd"),yv=svg.querySelector(".ln").getPointAtLength?null:null;
    line.setAttribute("x1",xx);line.setAttribute("x2",xx);
    const seg=[...svg.querySelector(".ln").getAttribute("d").matchAll(/[ML]([\d.]+),([\d.]+)/g)].map(m=>[+m[1],+m[2]]);const near=seg.reduce((a,c)=>Math.abs(c[0]-xx)<Math.abs(a[0]-xx)?c:a,seg[0]);
    dot.setAttribute("cx",near[0]);dot.setAttribute("cy",near[1]);
    const d=new Date(best.t);tip.hidden=false;tip.textContent=`${String(d.getUTCHours()).padStart(2,"0")}:${String(d.getUTCMinutes()).padStart(2,"0")} · ${n1(best[key])} ${unit}`;
    tip.style.left=Math.min(b.width-110,Math.max(0,(e.clientX-b.left)+8))+"px"});
  svg.addEventListener("pointerleave",()=>{tip.hidden=true;svg.querySelector(".xh").setAttribute("x1",-10);svg.querySelector(".xh").setAttribute("x2",-10);svg.querySelector(".xd").setAttribute("cx",-10)});
}

function kpBars(kp){
  if(!kp||!kp.length)return `<p class="note">Kp ekki tiltækt.</p>`;
  const now=Date.now(),rows=kp.filter(r=>Date.parse(r.t)>now-24*3600e3).slice(0,32);if(!rows.length)return "";
  const W=600,H=110,P={l:26,r:6,t:8,b:18},bw=(W-P.l-P.r)/rows.length,y=v=>P.t+(9-v)/9*(H-P.t-P.b);
  const bars=rows.map((r,i)=>{const fut=Date.parse(r.t)>now||r.observed==="predicted",d=new Date(r.t),v=r.kp;
    return `<g><title>${dayLbl(Math.round((d-START)/3600e3))} ${String(d.getUTCHours()).padStart(2,"0")}:00 · Kp ${n1(v)}${fut?" (spá)":" (mælt)"}</title><rect x="${P.l+i*bw+1}" y="${y(v)}" width="${bw-2}" height="${Math.max(1,H-P.b-y(v))}" rx="2" class="${fut?"kpf":"kpo"}${v>=4?" hi":v>=2?" ok":""}"/>${d.getUTCHours()===0?`<text x="${P.l+i*bw+1}" y="${H-4}">${d.getUTCDate()}.</text>`:""}</g>`}).join("");
  return `<svg class="kpsvg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Kp-gildi, mælt og spáð">${[0,2,4,6,8].map(v=>`<text x="${P.l-5}" y="${y(v)+3.5}" text-anchor="end">${v}</text><line x1="${P.l}" x2="${W-P.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/>`).join("")}<line x1="${P.l}" x2="${W-P.r}" y1="${y(2)}" y2="${y(2)}" class="goodline"/>${bars}</svg>
    <div class="kpleg"><span><i class="kpo"></i>Mælt</span><span><i class="kpf"></i>Spá</span><span>Lína = Kp 2: oft sýnilegt á Íslandi ef heiðskírt</span></div>`;
}

// Tonight per aurora tour: dark hours from now to 06:00, cloud forecast at the site, Kp forecast, OVATION now.
function auroraTonight(){
  const aur=TOURS.filter(t=>t.type==="aurora"&&t.ll);if(!aur.length)return "";
  const start=Math.max(NOW,0),end=Math.min(71,(()=>{for(let h=NOW;h<=71;h++){const d=hDate(h);if(d.getUTCHours()===7&&h>NOW+1)return h}return NOW+14})());
  const hrs=[];for(let h=start;h<end;h++)hrs.push(h);
  const kpw=k=>k==null?.5:k>=4?1:k>=3?.85:k>=2?.65:k>=1?.35:.15;
  const row=t=>{const site=siteOf(t),ov=AURN&&AURN.ovation&&AURN.ovation.tours?AURN.ovation.tours[t.id]:null;
    const cells=hrs.map(h=>{const ms=hDate(h).getTime()+1800e3,s=sunTimes(t.ll[1],t.ll[0],ms),dark=s.dusk!=null&&s.dawn!=null?(ms>s.dusk||ms<s.dawn):s.polar==="night";
      const W=wx(site,h),c=W.c,k=W.kp!=null?W.kp:kpAt(h),clear=c==null?.5:Math.max(0,(100-c)/100);
      let sc=dark?clear*kpw(k):0;if(dark&&h-NOW<2&&ov!=null)sc=Math.max(sc,clear*Math.min(1,ov/40));
      const lvl=!dark?"light":sc>=.55?"s3":sc>=.35?"s2":sc>=.15?"s1":"s0";
      return `<td class="tn ${lvl}" title="${hhmm(h)} · ${dark?"dimmt":"of bjart"} · ský ${c==null?"–":Math.round(c)+"%"} · Kp ${k==null?"–":n1(k)}${W.g!=null?` · hviður ${Math.round(W.g)} m/s`:""}">${dark?(c==null?"–":Math.round(c)):"☀"}${W.g>=20?'<i class="wnd" aria-label="hvasst">≋</i>':""}</td>`}).join("");
    return `<tr><th><b>${esc(t.name)}</b>${ov!=null?`<span class="note">OVATION núna: ${ov}%</span>`:""}</th>${cells}</tr>`};
  return `<div class="tnwrap"><table class="tntab"><tr><th></th>${hrs.map(h=>`<td class="hh">${hhmm(h).slice(0,2)}</td>`).join("")}</tr>${aur.map(row).join("")}</table></div>
   <div class="nlleg"><span><i class="tn s3"></i>Góðar líkur</span><span><i class="tn s2"></i>Ágætar</span><span><i class="tn s1"></i>Litlar</span><span><i class="tn s0"></i>Skýjað / róleg</span><span><i class="tn light"></i>Of bjart</span><span>Tala = skýjahula % · ≋ = hviður yfir 20 m/s</span></div>`;
}

function drawAuroraNow(){
  const body=$("nlnubody"),sub=$("nlnusub"),rg=$("nlnurange");if(!body)return;
  if(FC_META.mode==="embedded"){sub.textContent="";body.innerHTML=`<p class="note" style="padding:14px 18px">Netþjónn þarf að vera í gangi.</p>`;return}
  if(!AURN){sub.textContent="Sæki sólvind…";return}
  rg.replaceChildren(...[3,6,24].map(n=>{const b=document.createElement("button");b.className="btn sm"+(AURN_H===n?" primary":"");b.textContent=n+" klst";b.onclick=()=>{AURN_H=n;drawAuroraNow()};return b}));
  const A=AURN.assessment,errs=Object.values(AURN.errors||{});
  sub.textContent=`${AURN.demo?"Sýnigögn · ":""}Sólvindur við L1 (DSCOVR/ACE), Kp og OVATION frá NOAA SWPC${A&&A.dataAgeMin!=null?` · nýjasta mæling fyrir ${A.dataAgeMin} mín.`:""}`;
  const rows=(AURN.solarWind||[]).filter(r=>Date.parse(r.t)>Date.now()-AURN_H*3600e3);
  const lv=A?AUR_LEVEL[A.level]:null;
  const tiles=A?`<div class="swtiles">
     <div class="swt lead"><span class="l">Staðan núna</span><span class="v" style="color:${lv[1]}">${lv[2]} ${lv[0]}</span><span class="u">${A.delayMin?`Sólvindurinn nær jörðu eftir u.þ.b. ${A.delayMin} mín.`:""}</span></div>
     <div class="swt"><span class="l">Bz (30 mín meðaltal)</span><span class="v">${n1(A.bz)} <small>nT</small></span><span class="u">${A.bz==null?"":A.bz<=AURN.limits.bzGood?"Suðlæg: gott":A.bz<0?"Lítillega suðlæg":"Norðlæg: dregur úr"}${A.southMin>=10?` · suðlæg í ${A.southMin} mín.`:""}</span></div>
     <div class="swt"><span class="l">Hraði</span><span class="v">${n1(A.speed)} <small>km/s</small></span><span class="u">${A.speed>=AURN.limits.speedVeryHigh?"Mjög hraður":A.speed>=AURN.limits.speedHigh?"Hraður":"Venjulegur"}</span></div>
     <div class="swt"><span class="l">Þéttleiki</span><span class="v">${n1(A.density)} <small>p/cm³</small></span><span class="u">${A.density>=AURN.limits.densityHigh?"Mikill":"Venjulegur"}</span></div>
     <div class="swt"><span class="l">Bt (heildarsvið)</span><span class="v">${n1(A.bt)} <small>nT</small></span><span class="u">${A.bt>=10?"Sterkt svið":"Hóflegt"}</span></div>
   </div>`:`<p class="note" style="padding:0 18px">Sólvindsgögn ekki tiltæk${AURN.errors&&AURN.errors.solarWind?": "+esc(AURN.errors.solarWind):""}.</p>`;
  let progHtml="";try{progHtml=prognosisBlock()}catch(e){console.error(e)}
  body.innerHTML=`<div class="nlnu">${progHtml}<h3 class="swhead">Sólvindur núna</h3>${tiles}
    <div class="swgrid">${swChart("swbz",rows,"bz",{label:"Bz",unit:"nT",zero:true,good:AURN.limits.bzGood,goodLabel:"−5: gott",delayMin:AURN.assessment&&AURN.assessment.delayMin})}${swChart("swsp",rows,"speed",{label:"Hraði sólvinds",unit:"km/s",good:AURN.limits.speedHigh,goodLabel:"500"})}${swChart("swde",rows,"density",{label:"Þéttleiki",unit:"p/cm³",good:AURN.limits.densityHigh,goodLabel:"10"})}</div>
    <div class="nlnu2"><div><h3>Kp · síðasti sólarhringur og spá</h3>${kpBars(AURN.kp||KP)}</div>
      <div><h3>Næstu klukkustundir á norðurljósastöðum</h3>${auroraTonight()||'<p class="note">Engin norðurljósaferð með staðsetningu.</p>'}</div></div>
    <p class="note"><b>Hvernig á að lesa þetta:</b> Bz er stefna segulsviðs sólvindsins. Þegar Bz er <b>neikvætt (suðlægt)</b> í 20–30 mínútur eða lengur opnast segulhvolfið og norðurljós verða líklegri; −5 nT er gott, −10 nT mjög gott. Hraður (yfir 500 km/s) og þéttur sólvindur eykur áhrifin. Mælingarnar eru gerðar um 1,5 milljón km frá jörðu, svo það sem sést hér kemur fram á himninum 30–60 mínútum síðar. Ský ráða samt mestu: engin norðurljós sjást í gegnum þykk ský.${errs.length?` <span class="warnv">Vantar: ${esc(errs.join("; "))}</span>`:""}</p></div>`;
  body.querySelectorAll("[data-hub]").forEach(b=>b.onclick=()=>{AUR_HUB=b.dataset.hub;try{localStorage.setItem("vv-hub",AUR_HUB)}catch(e){}drawAuroraNow()});
  try{const pr=prognosis(AUR_HUB);if(pr)bindProg(body,pr)}catch(e){console.error(e)}
  bindImo(body);
  [["swbz","bz","nT"],["swsp","speed","km/s"],["swde","density","p/cm³"]].forEach(([id,k,u])=>{const el=document.getElementById(id);if(el)bindSwHover(el.parentElement,rows,k,u)});
}

// ================= Tonight's decision for guides =================
// For an operating hub: hour by hour from evening to morning, "usable clear sky" (low and mid cloud weigh most,
// high cloud less) at the hub and at the clearest place within driving range, "aurora potential" (Kp forecast,
// Veðurstofan's activity index for the night, and live solar wind for the next two hours), and darkness.
// Scores are 0–100; the decision looks at the window 21:00–01:00.
const HUBS=["Reykjavík","Akureyri","Egilsstaðir","Vík","Ísafjörður","Stykkishólmur","Blönduós","Höfn"];
let AUR_HUB="Reykjavík",AUR_SEL=null;try{AUR_HUB=localStorage.getItem("vv-hub")||AUR_HUB}catch(e){}
const DRIVE_KM=150,WIN=[21,22,23,0];
const kmTo=(a,b)=>{const R=6371,r=x=>x*Math.PI/180,dLa=r(b.lat-a.lat),dLo=r(b.lon-a.lon);return 2*R*Math.asin(Math.sqrt(Math.sin(dLa/2)**2+Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(dLo/2)**2))};
function usableSky(v){
  if(!v)return null;let eff;
  if(v.cl!=null&&v.cm!=null&&v.ch!=null)eff=100*(1-(1-v.cl/100)*(1-.9*v.cm/100)*(1-.4*v.ch/100));else if(v.c!=null)eff=v.c;else return null;
  let u=100-eff;if((v.p||0)>=.3)u*=.5;return Math.max(0,Math.min(100,u))}
const KPS=[[0,5],[1,20],[2,40],[3,60],[4,75],[5,88],[6,95],[9,99]];
const kpScore=k=>{if(k==null)return null;for(let i=1;i<KPS.length;i++)if(k<=KPS[i][0]){const [a,sa]=KPS[i-1],[b,sb]=KPS[i];return sa+(sb-sa)*(k-a)/(b-a)}return 99};
const ACTS=[5,15,30,45,60,75,85,92,96,99];
function nightKey(h){const d=hDate(h-12);return d.toISOString().slice(0,10)}   // the night is named after its evening
function potentialAt(h){
  const kp=(AURN&&AURN.kp&&AURN.kp.length?(()=>{const at=hDate(h).getTime();let b=null,bd=1e15;for(const x of AURN.kp){const d=Math.abs(Date.parse(x.t)+90*60e3-at);if(d<bd){bd=d;b=x}}return b&&bd<=3*3600e3?b.kp:null})():null)??kpAt(h);
  const imo=AURN&&AURN.imo&&AURN.imo.days&&AURN.imo.days[nightKey(h)],act=imo&&imo.act!=null?ACTS[imo.act]:null;
  const ks=kpScore(kp),parts=[ks,act].filter(x=>x!=null);let p=parts.length?parts.reduce((a,b)=>a+b,0)/parts.length:null;
  const A=AURN&&AURN.assessment;
  if(p!=null&&A&&h-NOW<=1)p=Math.max(0,Math.min(100,p+({strong:25,good:15,some:5,quiet:-10}[A.level]||0)));
  return {p:p==null?null:Math.round(p),kp,act:imo?imo.act:null}}
function isDark(lat,lon,h){const ms=hDate(h).getTime()+1800e3,s=sunTimes(lat,lon,ms);return s.dusk!=null&&s.dawn!=null?(ms>s.dusk||ms<s.dawn):s.polar==="night"}
function prognosis(hubName){
  const P=(GRID&&GRID.places)||[],hub=P.find(p=>p.name===hubName);if(!hub)return null;
  const reach=P.filter(p=>p!==hub&&kmTo(hub,p)<=DRIVE_KM);
  // tonight: from 17:00 (or now) to 08:00 next morning
  let h0=NOW;for(let h=NOW;h>=Math.max(0,NOW-12);h--){if(hDate(h).getUTCHours()===17){h0=Math.max(NOW,h);break}}
  if(hDate(NOW).getUTCHours()>=8&&hDate(NOW).getUTCHours()<17){for(let h=NOW;h<=71;h++)if(hDate(h).getUTCHours()===17){h0=h;break}}
  let h1=h0;for(let h=h0+1;h<=71;h++){h1=h;if(hDate(h).getUTCHours()===8)break}
  const rows=[];
  for(let h=h0;h<h1;h++){
    const pv=potentialAt(h),dark=isDark(hub.lat,hub.lon,h),hv=placeWx(hub,h),u=usableSky(hv);
    let best=null;for(const pl of reach){const v=placeWx(pl,h),uu=usableSky(v);if(uu!=null&&(!best||uu>best.u))best={u:uu,pl,km:Math.round(kmTo(hub,pl))}}
    const sc=x=>dark&&pv.p!=null&&x!=null?Math.round(pv.p*x/100):0;
    rows.push({h,hod:hDate(h).getUTCHours(),dark,pot:pv.p,kp:pv.kp,act:pv.act,u:u==null?null:Math.round(u),score:sc(u),best,bestScore:best?sc(best.u):0,g:hv.g});
  }
  const win=rows.filter(r=>WIN.includes(r.hod));
  const avg=a=>a.length?Math.round(a.reduce((s,x)=>s+x,0)/a.length):0;
  const hubWin=avg(win.map(r=>r.score)),reachWin=avg(win.map(r=>r.bestScore));
  // most common best place in the window
  const cnt={};win.forEach(r=>{if(r.best&&r.bestScore>r.score+10){cnt[r.best.pl.name]=(cnt[r.best.pl.name]||0)+1}});
  const goTo=Object.entries(cnt).sort((a,b)=>b[1]-a[1])[0];const goPl=goTo?reach.find(p=>p.name===goTo[0]):null;
  let bw=null;for(let i=0;i+1<rows.length;i++){const s=(Math.max(rows[i].score,rows[i].bestScore)+Math.max(rows[i+1].score,rows[i+1].bestScore))/2;if(!bw||s>bw.s)bw={s,a:rows[i].h,b:rows[i+1].h+1}}
  const top=Math.max(hubWin,reachWin);
  const decision=hubWin>=45?{k:"go",t:"Fara",d:`Góðar líkur frá ${hubName}.`}:reachWin>=45&&goPl?{k:"go",t:`Fara · keyra til ${goPl.name}`,d:`Heiðskírara við ${goPl.name} (${Math.round(kmTo(hub,goPl))} km).`}
    :top>=25?{k:"maybe",t:"Með fyrirvara",d:goPl?`Best líklega við ${goPl.name} (${Math.round(kmTo(hub,goPl))} km). Fylgist með skýjum og Bz.`:"Möguleiki ef rofar til. Fylgist með skýjum og Bz."}
    :{k:"no",t:"Ekki mælt með",d:(()=>{const u=avg(win.map(r=>Math.max(r.u??0,r.best?r.best.u:0))),p=avg(win.map(r=>r.pot||0));return u<p?`Of skýjað (heiðskírt ${u}/100, norðurljósageta ${p}/100).`:`Lítil virkni í spá (norðurljósageta ${p}/100).`})()};
  const margin=Math.abs(top-(top>=45?45:25)),lead=Math.max(0,(win[0]?win[0].h:NOW)-NOW);
  const conf=margin>15&&lead<18?"Mikil":margin>7?"Miðlungs":"Lítil";
  return {hub,reach,rows,hubWin,reachWin,rating:top,decision,bestWin:bw,conf,goPl,winPot:avg(win.map(r=>r.pot||0)),winU:avg(win.map(r=>r.u||0)),winBestU:avg(win.map(r=>r.best?r.best.u:0))}
}

// One 0–100 axis, three named lines (blue = aurora potential, orange = clear sky at hub, aqua = clearest within reach).
const PROG_SERIES=[["pot","Norðurljósageta","#257de0"],["u","Heiðskírt, bækistöð","#f47230"],["bu","Heiðskírt, besti staður","#00b894"]];
function progChart(pr){
  const R=pr.rows;if(R.length<2)return "";
  const W=640,H=170,P={l:30,r:138,t:10,b:20},x=i=>P.l+i/(R.length-1)*(W-P.l-P.r),y=v=>P.t+(100-v)/100*(H-P.t-P.b);
  const val=(r,k)=>k==="bu"?(r.best?r.best.u:null):r[k];
  const lines=PROG_SERIES.map(([k,,col])=>{let d="";R.forEach((r,i)=>{const v=val(r,k);if(v==null)return;d+=`${d?"L":"M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`});return `<path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`}).join("");
  // end labels, nudged apart
  const ends=PROG_SERIES.map(([k,n,col])=>{const r=[...R].reverse().find(r=>val(r,k)!=null);return {n,col,y:r?y(val(r,k)):null}}).filter(e=>e.y!=null).sort((a,b)=>a.y-b.y);
  for(let i=1;i<ends.length;i++)if(ends[i].y-ends[i-1].y<12)ends[i].y=ends[i-1].y+12;
  const win=R.map((r,i)=>WIN.includes(r.hod)?i:-1).filter(i=>i>=0);
  const shade=win.length?`<rect x="${x(win[0])-4}" y="${P.t}" width="${x(win[win.length-1])-x(win[0])+8}" height="${H-P.t-P.b}" class="pwin"/><text x="${x(win[0])}" y="${P.t+10}" class="pwint">Ákvörðunargluggi</text>`:"";
  const dark=R.map((r,i)=>!r.dark?`<rect x="${x(i)-(W-P.l-P.r)/(R.length-1)/2}" y="${H-P.b}" width="${(W-P.l-P.r)/(R.length-1)}" height="4" class="plight"/>`:"").join("");
  return `<div class="pchart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Norðurljósageta og heiðskír himinn yfir nóttina, 0 til 100">
    ${[0,25,50,75,100].map(v=>`<line x1="${P.l}" x2="${W-P.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${P.l-5}" y="${y(v)+3.5}" text-anchor="end">${v}</text>`).join("")}
    ${shade}${dark}${lines}
    ${R.map((r,i)=>i%2===0?`<text x="${x(i)}" y="${H-5}" text-anchor="middle">${String(r.hod).padStart(2,"0")}</text>`:"").join("")}
    ${ends.map(e=>`<text x="${W-P.r+6}" y="${e.y+3.5}" class="pend"><tspan fill="${e.col}">●</tspan> ${e.n}</text>`).join("")}
    <line class="xh" y1="${P.t}" y2="${H-P.b}" x1="-10" x2="-10"/>
    ${R.map((r,i)=>`<rect class="phit" data-i="${i}" x="${x(i)-(W-P.l-P.r)/(R.length-1)/2}" y="${P.t}" width="${(W-P.l-P.r)/(R.length-1)}" height="${H-P.t-P.b}"/>`).join("")}
  </svg><div class="swtip" hidden></div>
  <div class="kpleg"><span><i class="plight"></i>Of bjart</span><span>Skyggður reitur = ákvörðunargluggi 21–01</span></div></div>`;
}
function bindProg(root,pr){
  const svg=root.querySelector(".pchart svg"),tip=root.querySelector(".pchart .swtip");if(!svg)return;
  svg.querySelectorAll(".phit").forEach(el=>{
    el.addEventListener("pointerenter",()=>{const r=pr.rows[+el.dataset.i],b=svg.getBoundingClientRect(),xx=+el.getAttribute("x")+ +el.getAttribute("width")/2;
      const ln=svg.querySelector(".xh");ln.setAttribute("x1",xx);ln.setAttribute("x2",xx);
      tip.hidden=false;tip.innerHTML=`<b>${String(r.hod).padStart(2,"0")}:00</b> · ${r.dark?"dimmt":"of bjart"}<br>Norðurljósageta ${r.pot??"–"}${r.kp!=null?` (Kp ${n1(r.kp)})`:""}<br>Heiðskírt í ${esc(pr.hub.name)}: ${r.u??"–"}<br>${r.best?`Heiðskírast: ${esc(r.best.pl.name)} ${r.best.u} (${r.best.km} km)`:""}<br>Einkunn ${Math.max(r.score,r.bestScore)}`;
      tip.style.left=Math.min(b.width-210,Math.max(0,xx/640*b.width+10))+"px"});
  });
  svg.addEventListener("pointerleave",()=>{tip.hidden=true;const ln=svg.querySelector(".xh");ln.setAttribute("x1",-10);ln.setAttribute("x2",-10)});
}

// Veðurstofan: activity index for the coming nights, sun and moon (Reykjavík), and the cloud-map viewer.
let IMO_LAYER="total",IMO_FRAME=null;
function imoBlock(){
  const I=AURN&&AURN.imo;if(!I)return AURN&&AURN.errors&&AURN.errors.imo?`<p class="note">Veðurstofan: ${esc(AURN.errors.imo)}</p>`:"";
  const days=Object.entries(I.days||{}).sort().slice(0,7);
  const today=days[0]&&days[0][1];
  const strip=days.map(([d,v])=>{const dt=new Date(d+"T12:00:00Z");return `<div class="imod"><span class="l">${WD[dt.getUTCDay()]} ${dt.getUTCDate()}.</span><span class="imoact a${v.act}">${v.act??"–"}</span><span class="u">${esc(v.actLabel||"")}</span></div>`}).join("");
  const mt=today&&today.moon&&today.moon.kind?({t0:"Tungl sést ekki",t1:"Tungl á lofti alla nóttina",t2:`Tungl kemur upp ${today.moon.a}`,t3:`Tungl sest ${today.moon.a}`,t4:`Tungl kemur upp ${today.moon.a}, sest ${today.moon.b}`,t5:`Tungl sest ${today.moon.a}, kemur aftur upp ${today.moon.b}`}[today.moon.kind]):"";
  const sun=today&&today.sun?(today.sun.noDark?`Sólarlag ${today.sun.sunset} · verður ekki dimmt`:`Sólarlag ${today.sun.sunset} · dimmt ${today.sun.darkFrom}–${today.sun.darkTo} · sólarupprás ${today.sun.sunrise}`):"";
  const L=(I.layers||[]),lay=L.find(l=>l.key===IMO_LAYER)||L[0];
  let viewer="";
  if(lay&&lay.frames.length){
    const now=Date.now();let fi=IMO_FRAME;if(fi==null||fi>=lay.frames.length){fi=0;let bd=1e15;lay.frames.forEach((f,i)=>{const d=Math.abs(Date.parse(f.t)-now);if(d<bd){bd=d;fi=i}})}
    const f=lay.frames[fi],ft=new Date(f.t);
    const LN={total:"Lág- og miðský",lower:"Lágský",middle:"Miðský",high:"Háský",composite:"Samsett"};
    viewer=`<div class="imov"><div class="row">${L.map(l=>`<button class="btn sm${l===lay?" primary":""}" data-imol="${esc(l.key)}">${LN[l.key]||esc(l.title)}</button>`).join("")}</div>
      <img src="${esc(f.url)}" alt="Skýjahuluspá Veðurstofunnar, ${LN[lay.key]||esc(lay.title)}, ${dayLbl(Math.round((ft-START)/3600e3))} kl. ${String(ft.getUTCHours()).padStart(2,"0")}" loading="lazy" referrerpolicy="no-referrer">
      <div class="imos"><input type="range" min="0" max="${lay.frames.length-1}" value="${fi}" id="imoslider" aria-label="Tími skýjakorts"><span class="mono">${WD[ft.getUTCDay()]} ${String(ft.getUTCHours()).padStart(2,"0")}:00</span></div>
      <p class="note">Litað = skýjað, hvítt = heiðskírt (kvarði neðst á kortinu). Kort og spá: <a href="https://en.vedur.is/weather/forecasts/aurora/" target="_blank" rel="noopener noreferrer">Veðurstofa Íslands</a>.</p></div>`;
  }
  return `<div class="imob"><h3>Veðurstofan · norðurljósaspá (0–9)</h3><div class="imostrip">${strip}</div><p class="note">${esc(sun)}${mt?` · ${esc(mt)}`:""} (Reykjavík)</p>${viewer}</div>`;
}
function bindImo(root){
  root.querySelectorAll("[data-imol]").forEach(b=>b.onclick=()=>{IMO_LAYER=b.dataset.imol;drawAuroraNow()});
  const sl=root.querySelector("#imoslider");if(sl)sl.oninput=()=>{IMO_FRAME=+sl.value;const lay=(AURN.imo.layers||[]).find(l=>l.key===IMO_LAYER)||AURN.imo.layers[0],f=lay.frames[IMO_FRAME],ft=new Date(f.t);
    const img=root.querySelector(".imov img");img.src=f.url;root.querySelector(".imos .mono").textContent=`${WD[ft.getUTCDay()]} ${String(ft.getUTCHours()).padStart(2,"0")}:00`};
}

function prognosisBlock(){
  const hubs=HUBS.filter(n=>((GRID&&GRID.places)||[]).some(p=>p.name===n));
  if(!hubs.length)return "";
  if(!hubs.includes(AUR_HUB))AUR_HUB=hubs[0];
  const pr=prognosis(AUR_HUB);if(!pr)return "";
  const col={go:"var(--go)",maybe:"var(--change)",no:"var(--cancel)"}[pr.decision.k],ic={go:"✓",maybe:"!",no:"✕"}[pr.decision.k];
  const bw=pr.bestWin?`${hhmm(pr.bestWin.a)}–${hhmm(pr.bestWin.b)}`:"–";
  const reg=pr.reach.map(pl=>{const w=pr.rows.filter(r=>WIN.includes(r.hod)).map(r=>usableSky(placeWx(pl,r.h))??0);return {pl,km:Math.round(kmTo(pr.hub,pl)),u:w.length?Math.round(w.reduce((a,b)=>a+b,0)/w.length):0}}).sort((a,b)=>b.u-a.u).slice(0,6);
  return `<div class="prog">
    <div class="row hubs" role="group" aria-label="Bækistöð">${hubs.map(n=>`<button class="qchip${n===AUR_HUB?" on":""}" data-hub="${esc(n)}">${esc(n)}</button>`).join("")}</div>
    <div class="ptiles">
      <div class="swt lead"><span class="l">Ákvörðun í kvöld · gluggi 21–01</span><span class="v" style="color:${col}">${ic} ${esc(pr.decision.t)}</span><span class="u">${esc(pr.decision.d)}</span></div>
      <div class="swt"><span class="l">Einkunn í kvöld</span><span class="v">${pr.rating}<small>/100</small></span><span class="u">Besti gluggi ${bw}</span></div>
      <div class="swt"><span class="l">Norðurljósageta</span><span class="v">${pr.winPot}<small>/100</small></span><span class="u">Kp-spá${AURN&&AURN.imo?" + Veðurstofan":""}</span></div>
      <div class="swt"><span class="l">Heiðskírt</span><span class="v">${pr.winU}<small>/100</small></span><span class="u">${esc(pr.hub.name)} · best innan aksturs ${pr.winBestU}</span></div>
      <div class="swt"><span class="l">Áreiðanleiki</span><span class="v">${pr.conf}</span><span class="u">Fjarlægð frá mörkum og tími í glugga</span></div>
    </div>
    <div class="pgrid">${progChart(pr)}
      <div><h3>Heiðskírast innan ${DRIVE_KM} km · gluggi 21–01</h3><table class="fx reg">${reg.map(r=>`<tr><td>${esc(r.pl.name)}</td><td class="num">${r.km} km</td><td class="num"><span class="mini"><i style="width:${r.u}%;background:${r.u>=60?"var(--go)":r.u>=30?"var(--change)":"var(--faint)"}"></i></span></td><td class="num">${r.u}</td></tr>`).join("")}</table>
      <p class="note">Heiðskírt 0–100: lágský og miðský vega mest, háský minna, úrkoma helmingar. Einkunn = norðurljósageta × heiðskírt, aðeins þegar dimmt er.</p></div>
    </div>
    ${imoBlock()}
  </div>`;
}
