// Formatting helpers and the (synthetic) weather and risk model.
const hDate=h=>new Date(START.getTime()+h*3600e3);
const hhmm=h=>String(((h%24)+24)%24).padStart(2,"0")+":00";
const dayLbl=h=>{const d=hDate(h);return `${WD[d.getUTCDay()]} ${d.getUTCDate()}. ${MON[d.getUTCMonth()]}`};
const fmtISK=n=>Math.round(n).toLocaleString("de-DE")+" kr.";
const fmtM=n=>(n/1e6).toLocaleString("de-DE",{minimumFractionDigits:1,maximumFractionDigits:1})+" m.kr.";
const pct=x=>Math.round(x*100)+"%";
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const gauss=(h,c,w)=>Math.exp(-(((h-c)/w)**2));

// Forecast for region r at hour h. Uses live/demo-fixture data from the API when loaded (see live.js),
// otherwise the built-in synthetic model so index.html still works when opened as a plain file.
function wx(r,h){
  let x;
  if(LIVE&&LIVE[r]){const a=LIVE[r],y=a[clamp(h,0,a.length-1)];x={w:y.w,g:y.g,p:y.p,c:y.c,s:y.s||0,t:y.t,dir:y.dir,sp:y.sp||0};}
  else x=wxSynthetic(r,h);
  const n=nowcast(r,h);if(n){x.g=Math.max(x.g||0,(x.g||0)+n.dg);x.w=Math.max(x.w||0,(x.w||0)+n.dw);x.nc=n}
  const k=kpAt(h);if(k!=null)x.kp=k;
  return x;}

// Nowcast: when the nearest station (Veðurstofan / Vegagerðin) measures MORE wind or gust right now than the
// forecast says for this hour, the difference is added to the forecast for the next NC_HOURS hours, fading out
// linearly, and weighted down with distance to the station. Measurements below the forecast never lower the risk
// (one calm reading is not proof the storm will miss), so the correction is conservative by design.
const NC_HOURS=6,NC_MAX_AGE_H=2;
function nowcastBias(r){
  if(typeof FC_META!=="undefined"&&FC_META&&FC_META.mode==="demo")return null;   // never mix live readings into demo data
  const o=typeof OBS!=="undefined"&&OBS&&OBS[r];if(!o||(o.g==null&&o.w==null)||typeof START==="undefined"||!START)return null;
  const at=o.time?Date.parse(o.time):NaN,ageH=Number.isFinite(at)?(Date.now()-at)/3600e3:0;
  if(Number.isFinite(at)&&ageH>NC_MAX_AGE_H)return null;
  const hNow=Number.isFinite(at)?Math.round((at-START.getTime())/3600e3):NOW;
  let base;if(LIVE&&LIVE[r]){const a=LIVE[r];base=a[clamp(hNow,0,a.length-1)]}else base=wxSynthetic(r,hNow);
  const km=o.km==null?0:o.km,wDist=km<=10?1:km>=40?0.3:1-(km-10)/30*0.7;
  const dg=o.g!=null&&base.g!=null?o.g-base.g:0,dw=o.w!=null&&base.w!=null?o.w-base.w:0;
  if(dg<=0.5&&dw<=0.5)return null;
  return {dg:Math.max(0,dg)*wDist,dw:Math.max(0,dw)*wDist,hNow,station:o.name||o.station||"",km:o.km,obsG:o.g,obsW:o.w,fcG:base.g,fcW:base.w}}
function nowcast(r,h){const b=nowcastBias(r);if(!b)return null;const lag=h-b.hNow;if(lag<0||lag>=NC_HOURS)return null;
  const f=1-lag/NC_HOURS;return {dg:+(b.dg*f).toFixed(1),dw:+(b.dw*f).toFixed(1),station:b.station,km:b.km,obsG:b.obsG,fcG:b.fcG}}
// NOAA Kp at hour h (3-hourly series, nearest value within 3 h). Same value everywhere in Iceland.
function kpAt(h){if(typeof FC_META!=="undefined"&&FC_META&&FC_META.mode==="demo")return null;if(typeof KP==="undefined"||!KP||!KP.length||typeof START==="undefined"||!START)return null;
  const at=START.getTime()+h*3600e3;let best=null,bd=1e15;for(const x of KP){const d=Math.abs(Date.parse(x.t)-at);if(d<bd){bd=d;best=x}}
  return best&&bd<=3*3600e3?best.kp:null}
function wxSynthetic(r,h){const R=REG[r];const s=gauss(h,R.c,R.w);const diurnal=Math.sin((h%24-9)/24*2*Math.PI);
  const w=R.b+R.a*s+1.2*diurnal;const g=w*1.55+1.5*s;
  const p=Math.max(0,R.p*gauss(h,R.c-2,R.w*.8)+.2+.3*Math.sin(h*.7+R.b));
  const c=clamp(35+60*gauss(h,R.c,R.w*1.4)+15*Math.sin(h*.35+R.b),5,100);
  const sw=R.s?R.s+2.6*gauss(h,R.c+4,R.w*1.3):0;
  const t=R.t+1.5*s+2*diurnal;
  const dir=(140+90*clamp((h-R.c)/R.w,-1,1.4)+360)%360;
  return {w:+w.toFixed(1),g:+g.toFixed(1),p:+p.toFixed(1),c:Math.round(c),s:+sw.toFixed(1),t:+t.toFixed(1),dir};}

// A tour is forecast at its own meeting point when the server provides it ("tour:<id>"), else at its region.
const siteOf=t=>LIVE&&LIVE["tour:"+t.id]?"tour:"+t.id:t.r;
// Risk factors for a tour, in priority order: learned from decisions (t.f) > manual limits from
// config/tours.json (t.f0) > the tour type's defaults.
const tourF=t=>t.f||t.f0||TYPES[t.type].f;
const capOf=d=>d.cap||d.t.cap;

function risk(t,h,dur){dur=dur||t.dur;const f=tourF(t);const parts=[];
  // Each factor takes the highest value during the trip. A factor with lo > hi is inverted (lower is worse, e.g. Kp
  // for aurora tours), so the highest value is then the BEST hour, which is what matters for seeing the aurora.
  // A factor with no data (e.g. Kp feed down) is left out rather than counted as worst case.
  let nc=null;
  for(const k in f){const [lo,hi]=f[k];let v=-1e9;for(let i=0;i<=dur;i++){const W=wx(siteOf(t),h+i),x=W[k];if(W.nc&&(!nc||W.nc.dg>nc.dg))nc=W.nc;if(x!=null&&x>v)v=x}
    if(v===-1e9)continue;
    parts.push({k,v:+v.toFixed(1),lo,hi,r:clamp((v-lo)/(hi-lo),0,1)});}
  let surv=1;parts.forEach(p=>surv*=1-p.r*.93);let cancel=clamp(1-surv,.02,.97);
  // lead-time uncertainty pulls toward middle
  // plus model disagreement: wider when the forecast sources differ on gusts
  let sp=0;for(let i=0;i<=dur;i++)sp=Math.max(sp,wx(siteOf(t),h+i).sp||0);
  const lead=Math.max(0,h-NOW);const unc=clamp(.04+lead*.0045+sp*.012,.04,.35);
  cancel=cancel*(1-unc*.35)+.5*unc*.35;
  let change=cancel<.2?cancel*1.2+.03:cancel<.55?.32:cancel<.75?.2:.1;
  let go=Math.max(.01,1-cancel-change);const s=go+change+cancel;
  const out={go:go/s,change:change/s,cancel:cancel/s,unc,parts:parts.sort((a,b)=>b.r-a.r),...(nc?{nowcast:nc}:{})};
  // A closed/impassable access road (Vegagerðin) overrides the weather for the next 24 h.
  const rb=ROADS&&ROADS.blocked&&ROADS.blocked[t.id];
  if(rb&&h<NOW+24){out.road=rb;out.cancel=Math.max(out.cancel,.9);out.go=Math.min(out.go,.05);out.change=Math.min(out.change,.05)}
  // An official warning (Veðurstofa, CAP) covering the meeting point during the trip: red acts like a closed road,
  // orange lifts the cancel chance to at least 60 %. Yellow is shown but does not change the numbers.
  const wl=WARN&&WARN.byTour&&WARN.byTour[t.id];
  if(wl&&wl.length){const a=hDate(h).getTime(),b=hDate(h+dur).getTime();
    const hit=wl.filter(w=>(!w.onset||Date.parse(w.onset)<b)&&(!w.expires||Date.parse(w.expires)>a)).sort((x,y)=>WRANK[y.colour]-WRANK[x.colour])[0];
    if(hit){out.warning=hit;
      if(hit.colour==="red"){out.cancel=Math.max(out.cancel,.9);out.go=Math.min(out.go,.05);out.change=1-out.cancel-out.go}
      else if(hit.colour==="orange"&&out.cancel<.6){out.cancel=.6;out.go=Math.min(out.go,.25);out.change=1-out.cancel-out.go}}}
  out.status=out.cancel>=.5?"cancel":(out.cancel>=.2||out.change>=.3?"change":"go");return out;}

const WRANK={yellow:1,orange:2,red:3};
const STAT={go:"Fer fram",change:"Breyting líkleg",cancel:"Aflýsing líkleg"};
const COL={go:"var(--go)",change:"var(--change)",cancel:"var(--cancel)"};
// Decision 6 h before departure, or 18:00 the evening before for morning departures
const deadline=h=>h-((h%24)>=12?6:(h%24)+6);

const D=()=>DEPS.map(x=>({...x,R:risk(x.t,x.h)}));

// Inverse-distance weighted wind field between the regional forecasts
function idw(lon,lat,h){let sw=0,acc={w:0,g:0,t:0,p:0,c:0,dir_x:0,dir_y:0};for(const r in REG){const [x,y]=REG[r].ll;const d=Math.hypot((lon-x)*.45,lat-y)+.05;const wgt=1/(d*d);const W=wx(r,h);
  sw+=wgt;acc.w+=W.w*wgt;acc.g+=W.g*wgt;acc.t+=(W.t||0)*wgt;acc.p+=(W.p||0)*wgt;acc.c+=(W.c||0)*wgt;acc.dir_x+=Math.cos(W.dir*Math.PI/180)*wgt;acc.dir_y+=Math.sin(W.dir*Math.PI/180)*wgt}
  return {w:acc.w/sw,g:acc.g/sw,t:acc.t/sw,p:acc.p/sw,c:acc.c/sw,dir:Math.atan2(acc.dir_y,acc.dir_x)*180/Math.PI}}
