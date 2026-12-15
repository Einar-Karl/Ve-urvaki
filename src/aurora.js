// "Norðurljós núna · fyrir leiðsögumenn": live solar wind at L1 (Bz, speed, density), Kp past + forecast,
// OVATION probability at each aurora site, and a "tonight" table that combines darkness, the cloud forecast
// at the site and expected activity. Data: /api/aurora/now (NOAA SWPC) + the dashboard's own forecast.

const AUR_LEVEL={strong:["Mikil virkni","var(--go)","▲▲"],good:["Góð virkni","var(--go)","▲"],some:["Einhver virkni","var(--change)","●"],quiet:["Róleg","var(--muted)","○"]};
const n1=v=>v==null?"–":String(Math.round(v*10)/10).replace(".",",").replace("-","−");

// Small single-series line chart (one per measure, never a dual axis), with a hover crosshair + tooltip.
// zero: draw a zero line and tint the area below it (southward Bz = good for aurora).
function swChart(id,rows,key,{label,unit,zero=false,good=null,goodLabel=""}){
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
  return `<div class="swc"><div class="swh"><b>${label}</b><span class="swv">${n1(last[key])} <small>${unit}</small></span></div>
    <svg class="swsvg" id="${id}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${label}, síðustu klukkustundir. Nýjasta gildi ${n1(last[key])} ${unit}">
      ${ticks}${zero?`<line x1="${P.l}" x2="${W-P.r}" y1="${y(0)}" y2="${y(0)}" class="zero"/>`:""}${under}${gl}<path d="${path}" class="ln"/>${hrs.join("")}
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
  body.innerHTML=`<div class="nlnu">${tiles}
    <div class="swgrid">${swChart("swbz",rows,"bz",{label:"Bz",unit:"nT",zero:true,good:AURN.limits.bzGood,goodLabel:"−5: gott"})}${swChart("swsp",rows,"speed",{label:"Hraði sólvinds",unit:"km/s",good:AURN.limits.speedHigh,goodLabel:"500"})}${swChart("swde",rows,"density",{label:"Þéttleiki",unit:"p/cm³",good:AURN.limits.densityHigh,goodLabel:"10"})}</div>
    <div class="nlnu2"><div><h3>Kp · síðasti sólarhringur og spá</h3>${kpBars(AURN.kp||KP)}</div>
      <div><h3>Næstu klukkustundir á norðurljósastöðum</h3>${auroraTonight()||'<p class="note">Engin norðurljósaferð með staðsetningu.</p>'}</div></div>
    <p class="note"><b>Hvernig á að lesa þetta:</b> Bz er stefna segulsviðs sólvindsins. Þegar Bz er <b>neikvætt (suðlægt)</b> í 20–30 mínútur eða lengur opnast segulhvolfið og norðurljós verða líklegri; −5 nT er gott, −10 nT mjög gott. Hraður (yfir 500 km/s) og þéttur sólvindur eykur áhrifin. Mælingarnar eru gerðar um 1,5 milljón km frá jörðu, svo það sem sést hér kemur fram á himninum 30–60 mínútum síðar. Ský ráða samt mestu: engin norðurljós sjást í gegnum þykk ský.${errs.length?` <span class="warnv">Vantar: ${esc(errs.join("; "))}</span>`:""}</p></div>`;
  [["swbz","bz","nT"],["swsp","speed","km/s"],["swde","density","p/cm³"]].forEach(([id,k,u])=>{const el=document.getElementById(id);if(el)bindSwHover(el.parentElement,rows,k,u)});
}
