// Real map (Leaflet + Mapbox raster tiles, or another provider from settings). Layers: national wind grid (arrows coloured by gust),
// tours coloured by cancel risk for the scrubbed hour, and cameras that have a position.
// Falls back to the built-in SVG outline (views.js) when Leaflet is unavailable or the map is switched off.
let LMAP=null,LLAYERS=null,LTILE_ERR=false;const ISL_BOUNDS=[[63.25,-24.6],[66.6,-13.4]];
const gustColor=g=>g>=27?"var(--cancel)":g>=20?"var(--change)":"var(--faint)";

// weather layer shown on the map (chosen in the quick-pick row): gust, wind, temp, precip, cloud
let WXL="over";try{WXL=localStorage.getItem("vv-wxl")||"over"}catch(e){}
const WXLAYERS={
  over:{n:"Staðaspá",unit:"",leg:[["#c8102e","Hiti yfir 0 °C"],["#1f5fbf","Frost"],["#55606b","↗ 5 = vindur m/s"]]},
  gust:{n:"Hviður",unit:"m/s",leg:[["var(--faint)","< 20 m/s"],["var(--change)","20–27"],["var(--cancel)","> 27"]]},
  wind:{n:"Meðalvindur",unit:"m/s",leg:[["var(--faint)","< 10 m/s"],["var(--change)","10–18"],["var(--cancel)","> 18"]]},
  temp:{n:"Hiti",unit:"°C",leg:[["#2f6fb3","< −5 °C"],["#6fa8dc","−5–0"],["#8a9a5b","0–5"],["#d08a2c","> 5"]]},
  precip:{n:"Úrkoma",unit:"mm/klst",leg:[["#9cc3e6","0,1–1 mm"],["#3d85c6","1–3"],["#1c4587","> 3"]]},
  cloud:{n:"Skýjahula",unit:"%",leg:[["#d9dde2","< 30 %"],["#9aa3ad","30–70"],["#5f6872","> 70 %"]]},
  aurora:{n:"Norðurljós",unit:"%",leg:[["rgba(46,160,67,.25)","OVATION 10–30 %"],["rgba(46,160,67,.5)","30–50 %"],["rgba(46,160,67,.8)","> 50 %"],["#5f6872","tala = skýjahula %"]]}};
const wxColor={over:()=>"#55606b",aurora:v=>v>70?"#5f6872":v>=30?"#9aa3ad":"#d9dde2",gust:v=>v>=27?"var(--cancel)":v>=20?"var(--change)":"var(--faint)",wind:v=>v>=18?"var(--cancel)":v>=10?"var(--change)":"var(--faint)",
  temp:v=>v<-5?"#2f6fb3":v<0?"#6fa8dc":v<5?"#8a9a5b":"#d08a2c",precip:v=>v>3?"#1c4587":v>=1?"#3d85c6":"#9cc3e6",cloud:v=>v>70?"#5f6872":v>=30?"#9aa3ad":"#d9dde2"};
const fmt1=v=>String(Math.round(v*10)/10).replace(".",",").replace("-","−");
function wxLabelIcon(kind,v){const txt=kind==="temp"?`${Math.round(v).toString().replace("-","−")}°`:kind==="precip"?fmt1(v):`${Math.round(v)}%`;
  const dark=kind==="cloud"?v>70:kind==="precip"?v>=1:true;
  return L.divIcon({className:"wxlabel",iconSize:[36,20],iconAnchor:[18,10],html:`<span style="background:${wxColor[kind](v)};color:${dark?"#fff":"#1b1f24"}">${txt}</span>`})}
let LLEGEND=null;
// ---- named places (GRID.places): real towns and sites, more of them as you zoom in
const tempCol=t=>t>0.4?"#c8102e":"#1f5fbf";
function gridIdx(){return GRID&&GRID.start?Math.round((START.getTime()-Date.parse(GRID.start))/3600e3)+hour:hour}
function placeWx(pl,h){   // weather at a named place for hour h (live arrays, else interpolated from the regions)
  const i=GRID&&GRID.start?Math.round((START.getTime()-Date.parse(GRID.start))/3600e3)+h:h;
  if(pl.t&&pl.t[i]!=null)return {t:pl.t[i],w:pl.w[i],g:pl.g[i],dir:pl.dir[i],p:pl.p?pl.p[i]:0,c:pl.c?pl.c[i]:0,wc:pl.wc?pl.wc[i]:null,cl:pl.cl?pl.cl[i]:null,cm:pl.cm?pl.cm[i]:null,ch:pl.ch?pl.ch[i]:null};
  return {...idw(pl.lon,pl.lat,h),wc:null}}
function wxAt(lon,lat,h){const P=(GRID&&GRID.places)||[];let best=null,bd=1e9;
  for(const pl of P){const d=Math.hypot((pl.lon-lon)*.45,pl.lat-lat);if(d<bd){bd=d;best=pl}}
  return best&&bd<.12?placeWx(best,h):idw(lon,lat,h)}
function skyKind(v,lat,lon,h){
  const ms=START.getTime()+h*3600e3,s=sunTimes(lat,lon,ms),night=s.polar==="night"||(s.rise!=null&&(ms<s.rise||ms>s.set));
  const wc=v.wc;let k;
  if(wc!=null){k=wc>=95?"thunder":(wc>=71&&wc<=77)||wc===85||wc===86?"snow":wc>=51?(v.t<=0.5&&wc<=67?"sleet":"rain"):wc>=45?"fog":wc===3?"cloud":wc===2?"partly":wc===1?"partly":"clear"}
  else k=v.p>=0.2?(v.t<=0.5?"snow":"rain"):v.c>=75?"cloud":v.c>=30?"partly":"clear";
  return {k,night}}
const SKY={
  sun:'<circle cx="11" cy="9" r="5" fill="#f4b400"/>',
  moon:'<path d="M14 3a6 6 0 1 0 4 10 5 5 0 0 1-4-10z" fill="#8a94a6"/>',
  cloud:(x=0,y=0,c="#b3bac2")=>`<path transform="translate(${x} ${y})" d="M8 20h15a5 5 0 0 0 0-10 7 7 0 0 0-13-1 5 5 0 0 0-2 11z" fill="${c}"/>`,
};
function skySvg({k,night}){
  const back=night?SKY.moon:SKY.sun,cl=SKY.cloud;
  const drops=(col)=>`<path d="M11 22l-1.5 3M16 22l-1.5 3M21 22l-1.5 3" stroke="${col}" stroke-width="1.6" stroke-linecap="round"/>`;
  const flakes='<g fill="#5b8fd6"><circle cx="10" cy="24" r="1.3"/><circle cx="15.5" cy="25" r="1.3"/><circle cx="21" cy="24" r="1.3"/></g>';
  const body={clear:night?'<path d="M17 4a8 8 0 1 0 6 13 7 7 0 0 1-6-13z" fill="#8a94a6"/>':'<g stroke="#f4b400" stroke-width="1.6" stroke-linecap="round"><path d="M15 2v3M15 23v3M3 14h3M24 14h3M6.5 5.5l2 2M21.5 20.5l2 2M6.5 22.5l2-2M21.5 7.5l2-2"/></g><circle cx="15" cy="14" r="5.5" fill="#f4b400"/>',
    partly:back+cl(3,3),cloud:cl(-1,-2,"#c7cdd3")+cl(3,2),rain:cl(1,-3)+drops("#3d85c6"),sleet:cl(1,-3)+'<path d="M11 22l-1.5 3" stroke="#3d85c6" stroke-width="1.6" stroke-linecap="round"/><circle cx="16" cy="24" r="1.3" fill="#5b8fd6"/><path d="M21 22l-1.5 3" stroke="#3d85c6" stroke-width="1.6" stroke-linecap="round"/>',
    snow:cl(1,-3)+flakes,fog:'<g stroke="#9aa3ad" stroke-width="2" stroke-linecap="round"><path d="M5 10h20M3 15h22M6 20h18"/></g>',
    thunder:cl(1,-3)+'<path d="M15 19l-3 5h3l-2 4 5-6h-3l2-3z" fill="#f4b400"/>'}[k];
  return `<svg viewBox="0 0 30 28" width="34" height="30" aria-hidden="true">${body}</svg>`}
const SKYNAME={clear:"heiðskírt",partly:"léttskýjað",cloud:"skýjað",rain:"rigning",sleet:"slydda",snow:"snjókoma",fog:"þoka",thunder:"þrumuveður"};
function placeCard(pl,v){
  const sk=skyKind(v,pl.lat,pl.lon,hour),ang=Math.round(((v.dir||0)+180)%360),t=Math.round(v.t);
  return L.divIcon({className:"wxcard",iconSize:[86,66],iconAnchor:[43,58],html:
    `<div class="wc"><div class="wcv"><b style="color:${tempCol(v.t)}">${String(t).replace("-","−")}°</b><span><i style="transform:rotate(${ang}deg)">↑</i>${Math.round(v.w)}${v.g>=20?`<em> (${Math.round(v.g)})</em>`:""}</span></div>${skySvg(sk)}</div><div class="wcn">${esc(pl.name)}</div>`})}
function visiblePlaces(){
  const P=(GRID&&GRID.places)||[];if(!LMAP)return [];const z=LMAP.getZoom(),max=z>=9?3:z>=7?2:1,b=LMAP.getBounds().pad(.15);
  const cand=P.filter(pl=>pl.tier<=max&&b.contains([pl.lat,pl.lon])).sort((a,b)=>a.tier-b.tier),keep=[],pts=[];
  // collision culling in screen space: a card is ~76×50 px, so skip any place whose card would overlap one already shown
  for(const pl of cand){const q=LMAP.latLngToContainerPoint([pl.lat,pl.lon]);
    if(pts.some(o=>Math.abs(o.x-q.x)<80&&Math.abs(o.y-q.y)<62))continue;pts.push(q);keep.push(pl)}
  return keep}
function drawLegend(){if(!LLEGEND)return;const L_=WXLAYERS[WXL];LLEGEND.innerHTML=`<b>${L_.n}</b>`+L_.leg.map(([c,t])=>`<span><i style="background:${c}"></i>${t}</span>`).join("")}

function mapEnabled(){return !!(window.L&&MAPCFG&&MAPCFG.tilesUrl&&!MAPCFG.disabled)}

function ensureLeaflet(){
  if(LMAP)return LMAP;
  const el=document.getElementById("lmap");
  LMAP=L.map(el,{zoomControl:true,attributionControl:true,minZoom:5,maxZoom:MAPCFG.maxZoom||12,maxBounds:[[61.5,-30],[68.5,-8]]});
  el.hidden=false;LMAP.invalidateSize();LMAP.fitBounds(ISL_BOUNDS);   // fit only once the container has a size
  const tl=L.tileLayer(MAPCFG.tilesUrl,{attribution:MAPCFG.attribution||"",maxZoom:MAPCFG.maxZoom||12,crossOrigin:true,...(MAPCFG.tileSize?{tileSize:MAPCFG.tileSize,zoomOffset:MAPCFG.zoomOffset||0}:{})});
  tl.on("tileerror",()=>{if(!LTILE_ERR){LTILE_ERR=true;const n=document.getElementById("maptiles");if(n)n.textContent="Kortaflísar hlaðast ekki (net eða flísaveita). Gögnin á kortinu eru samt rétt.";}});
  tl.addTo(LMAP);
  LMAP.on("click",e=>{try{wxPopup(e.latlng)}catch(err){console.error(err)}});
  LMAP.on("zoomend moveend",()=>{clearTimeout(LMAP._wxT);LMAP._wxT=setTimeout(()=>{try{drawLeafletMap()}catch(e){console.error(e)}},120)});
  LLAYERS={wind:L.layerGroup().addTo(LMAP),tours:L.layerGroup().addTo(LMAP),cams:L.layerGroup().addTo(LMAP)};
  L.control.layers(null,{"Veður":LLAYERS.wind,"Ferðir":LLAYERS.tours,"Myndavélar":LLAYERS.cams},{collapsed:true,position:"topright"}).addTo(LMAP);
  const leg=L.control({position:"bottomleft"});
  leg.onAdd=()=>{LLEGEND=L.DomUtil.create("div","maplegend");drawLegend();return LLEGEND};
  leg.addTo(LMAP);
  return LMAP;
}

function arrowIcon(dirDeg,gust,speed){
  const len=12+Math.min(18,(speed||0)*0.9),ang=((dirDeg||0)+180)%360,col=WXL==="wind"?wxColor.wind(speed||0):gustColor(gust||0);
  return L.divIcon({className:"windarrow",iconSize:[34,34],iconAnchor:[17,17],
    html:`<svg viewBox="-17 -17 34 34" width="34" height="34" style="transform:rotate(${ang.toFixed(0)}deg)"><line y1="${len/2}" y2="${-len/2}" stroke="${col}" stroke-width="2"/><path d="M-4,${-len/2+5}L0,${-len/2}L4,${-len/2+5}" fill="none" stroke="${col}" stroke-width="2"/></svg>`});
}

function drawLeafletMap(){
  ensureLeaflet();
  const el=document.getElementById("lmap");if(el.hidden){el.hidden=false;LMAP.invalidateSize();LMAP.fitBounds(ISL_BOUNDS)}document.getElementById("map").style.display="none";
  LLAYERS.wind.clearLayers();LLAYERS.tours.clearLayers();LLAYERS.cams.clearLayers();
  // wind: real national grid when available, otherwise interpolated from the per-site forecasts (idw in views.js)
  // weather layer: arrows for wind/gust, value labels for temperature, precipitation and cloud
  const put=(lat,lon,v)=>{
    if(WXL==="gust"||WXL==="wind"){if(v.g==null)return;L.marker([lat,lon],{icon:arrowIcon(v.dir,v.g,v.w),interactive:false,keyboard:false}).addTo(LLAYERS.wind);return}
    const x=v[{temp:"t",precip:"p",cloud:"c"}[WXL]];if(x==null||(WXL==="precip"&&x<0.1))return;
    L.marker([lat,lon],{icon:wxLabelIcon(WXL,x),interactive:false,keyboard:false}).addTo(LLAYERS.wind)};
  const z=LMAP.getZoom(),usePlaces=WXL==="over"||z>=7;
  if(WXL==="aurora"){
    // OVATION probability (NOAA, ~30–90 min ahead) as 1° cells, with cloud cover at named places on top
    const g=AURN&&AURN.ovation&&AURN.ovation.grid;
    if(g)g.forEach(([la,lo,p])=>{if(p==null||p<10)return;const a=p>=50?.55:p>=30?.38:.2;
      L.rectangle([[la-.5,lo-.5],[la+.5,lo+.5]],{stroke:false,fillColor:"#2ea043",fillOpacity:a,interactive:false,className:"ovcell"}).addTo(LLAYERS.wind)});
    visiblePlaces().forEach(pl=>{const v=placeWx(pl,hour);if(v.c==null)return;L.marker([pl.lat,pl.lon],{icon:wxLabelIcon("cloud",v.c),interactive:false,keyboard:false}).addTo(LLAYERS.wind)});
  }else if(WXL==="over"){
    visiblePlaces().forEach(pl=>{const v=placeWx(pl,hour);if(v.t==null)return;const sk=skyKind(v,pl.lat,pl.lon,hour);
      L.marker([pl.lat,pl.lon],{icon:placeCard(pl,v),keyboard:false,zIndexOffset:-100}).on("click",()=>wxPopup(L.latLng(pl.lat,pl.lon))).bindTooltip(`<b>${esc(pl.name)}</b><br>${String(Math.round(v.t*10)/10).replace(".",",").replace("-","−")} °C · ${SKYNAME[sk.k]}<br>Vindur ${Math.round(v.w)} m/s, hviður ${Math.round(v.g)} m/s<br>Úrkoma ${String(Math.round((v.p||0)*10)/10).replace(".",",")} mm · ský ${Math.round(v.c||0)}%`,{direction:"top",offset:[0,-50]}).addTo(LLAYERS.wind)});
  }else if(usePlaces&&GRID&&GRID.places&&GRID.places.length){
    visiblePlaces().forEach(pl=>put(pl.lat,pl.lon,placeWx(pl,hour)));
  }else{
    const gridHas=k=>GRID&&GRID.points&&GRID.points.length&&(k==="gust"||k==="wind"||(GRID.points[0][{temp:"t",precip:"p",cloud:"c"}[k]]||[]).length);
    if(gridHas(WXL)){const i=gridIdx();
      GRID.points.forEach(pt=>put(pt.lat,pt.lon,{g:pt.g[i],w:pt.w[i],dir:pt.dir[i],t:pt.t&&pt.t[i],p:pt.p&&pt.p[i],c:pt.c&&pt.c[i]}));
    }else for(let lon=-24.3;lon<=-13.6;lon+=1.05)for(let lat=63.45;lat<=66.5;lat+=.42)put(lat,lon,idw(lon,lat,hour));
  }
  drawLegend();const hint=document.getElementById("maphintx");if(hint)hint.textContent=WXL==="aurora"?`Grænt = líkur á norðurljósum skv. OVATION (NOAA) næsta klukkutímann${AURN&&AURN.ovation?"":" (gögn ekki tiltæk)"}; tölur = skýjahula % á stöðum á valinni klukkustund`:WXL==="over"?"Hitastig, vindur (m/s, hviður í sviga yfir 20) og veður á stöðum. Fleiri staðir birtast þegar þú stækkar":WXL==="gust"||WXL==="wind"?`örvar = vindátt, litur = ${WXLAYERS[WXL].n.toLowerCase()}`:`tölur = ${WXLAYERS[WXL].n.toLowerCase()} (${WXLAYERS[WXL].unit})`;
  // tours: next departure at/after the scrubbed hour
  TOURS.forEach(t=>{const nx=DEPS.filter(d=>d.t.id===t.id&&d.h+t.dur>=hour).sort((a,b)=>a.h-b.h)[0];if(!nx)return;const R=risk(t,nx.h);
    const sel=selKey&&selKey.startsWith(t.id+"-");
    const icon=L.divIcon({className:"tourpin"+(sel?" sel":""),iconSize:[30,30],iconAnchor:[15,15],html:`<span style="background:${COL[R.status]}">${Math.round(R.cancel*100)}</span>`});
    const m=L.marker([t.ll[1],t.ll[0]],{icon,title:`${t.name}: ${STAT[R.status]}, ${pct(R.cancel)} líkur á aflýsingu`,keyboard:true,riseOnHover:true,zIndexOffset:1000}).addTo(LLAYERS.tours);
    const W=wxAt(t.ll[0],t.ll[1],nx.h);
    m.bindTooltip(`<b>${esc(t.name)}</b><br>${dayLbl(nx.h)} ${hhmm(nx.h)} · ${STAT[R.status]} · ${pct(R.cancel)}${R.road?"<br>Vegur lokaður":""}<br><span class="wxline">${Math.round(W.t).toString().replace("-","−")}° · vindur ${Math.round(W.w)} m/s · hviður ${Math.round(W.g)} · úrkoma ${fmt1(W.p)} mm · ský ${Math.round(W.c)}%</span>`,{direction:"top",offset:[0,-12]});
    m.on("click",()=>{selKey=nx.key;hour=clamp(nx.h,0,71);document.getElementById("hour").value=hour;render(true)});
  });
  // cameras with a position
  CAMERAS.filter(c=>Number.isFinite(c.lat)).forEach(c=>{
    const m=L.marker([c.lat,c.lon],{icon:L.divIcon({className:"campin",iconSize:[22,22],iconAnchor:[11,11],html:"◉"}),title:c.name}).addTo(LLAYERS.cams);
    if(c.type==="page")m.bindPopup(`<b>${esc(c.name)}</b><br><a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">Opna myndavél ↗</a>`);
    else m.bindPopup(()=>{const d=document.createElement("div");d.innerHTML=`<b>${esc(c.name)}</b><div class="campop">Sæki mynd…</div>`;
      fetch(`/api/cameras/${encodeURIComponent(c.id)}/snapshot`).then(r=>r.ok?r.blob():Promise.reject()).then(b=>{const img=new Image();img.src=URL.createObjectURL(b);img.alt=c.name;d.querySelector(".campop").replaceChildren(img)}).catch(()=>{d.querySelector(".campop").textContent="Myndavél ekki tiltæk"});return d},{maxWidth:320});
  });
}

// ---------- quick picks: jump to a region, open a camera, jump in time
const QREGIONS=[["Allt landið",null],["Höfuðborgarsvæði",[[63.85,-22.75],[64.3,-21.3]]],["Suðurland",[[63.35,-21.2],[64.4,-17.8]]],
  ["Snæfellsnes",[[64.7,-24.1],[65.1,-22.4]]],["Hálendi",[[64.2,-20.8],[65.0,-17.5]]],["Norðurland",[[65.3,-19.6],[66.25,-16.3]]],
  ["Austurland",[[64.2,-16.4],[65.7,-13.5]]],["Vestfirðir",[[65.4,-24.6],[66.5,-21.2]]]];
let qRegion=0;
function mapQuickRegion(i){qRegion=i;const b=QREGIONS[i][1];
  if(mapEnabled()){ensureLeaflet();b?LMAP.flyToBounds(b,{duration:.6}):LMAP.flyToBounds(ISL_BOUNDS,{duration:.6})}
  drawMapQuick()}
function mapQuickRisk(){
  const dl=DEPS.filter(d=>d.h+d.t.dur>=NOW).map(d=>({d,R:risk(d.t,d.h)})).sort((a,b)=>b.R.cancel-a.R.cancel||a.d.h-b.d.h)[0];if(!dl)return;
  selKey=dl.d.key;hour=clamp(dl.d.h,0,71);document.getElementById("hour").value=hour;qRegion=-1;
  if(mapEnabled()){ensureLeaflet();LMAP.flyTo([dl.d.t.ll[1],dl.d.t.ll[0]],9,{duration:.6})}
  render(true)}
function setHourQuick(h){hour=clamp(h,0,71);document.getElementById("hour").value=hour;setTime();drawMap()}
function nextAt(hh,dayOffset){   // first hour index on (today + dayOffset) at hh:00 (Iceland = UTC)
  for(let h=0;h<=71;h++){const d=new Date(START.getTime()+h*3600e3),n=new Date(START.getTime()+NOW*3600e3);
    const days=Math.round((Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-Date.UTC(n.getUTCFullYear(),n.getUTCMonth(),n.getUTCDate()))/864e5);
    if(days===dayOffset&&d.getUTCHours()===hh)return h}return null}
function chip(label,on,fn,cls=""){const b=document.createElement("button");b.type="button";b.className="qchip"+(cls?" "+cls:"")+(on?" on":"");b.textContent=label;b.setAttribute("aria-pressed",on?"true":"false");b.onclick=fn;return b}
function drawMapQuick(){
  const el=document.getElementById("mapquick");if(!el)return;const parts=[];
  const lbl=t=>Object.assign(document.createElement("span"),{className:"lbl",textContent:t});
  if(mapEnabled()){parts.push(lbl("Veður:"),...Object.entries(WXLAYERS).map(([k,v])=>chip(v.n,WXL===k,()=>{WXL=k;try{localStorage.setItem("vv-wxl",k)}catch(e){}drawMap();drawMapQuick()})),
      Object.assign(document.createElement("span"),{className:"brk"}))}
  if(mapEnabled()){parts.push(lbl("Svæði:"),...QREGIONS.map(([n],i)=>chip(n,qRegion===i,()=>mapQuickRegion(i))))}
  parts.push(chip("⚠ Mesta áhætta",false,mapQuickRisk,"risk"));
  const cams=CAMERAS.filter(c=>c.enabled!==false&&(c.type==="page"||c.type==="image"));
  if(cams.length){parts.push(Object.assign(document.createElement("span"),{className:"sep"}),lbl("Myndavélar:"));
    cams.forEach(c=>{if(c.type==="page"){const a=Object.assign(document.createElement("a"),{className:"qchip cam",href:c.url,target:"_blank",rel:"noopener noreferrer",textContent:c.name.replace(/\s*\(.*\)\s*$/,"")+" ↗",title:c.name+(c.attribution?" · "+c.attribution:"")});parts.push(a)}
      else parts.push(chip(c.name,false,()=>{if(Number.isFinite(c.lat)&&mapEnabled()){ensureLeaflet();LMAP.flyTo([c.lat,c.lon],10,{duration:.6})}else window.open(`/api/cameras/${encodeURIComponent(c.id)}/snapshot`,"_blank","noopener")},"cam"))})}
  el.replaceChildren(...parts);drawTimeQuick()}
function drawTimeQuick(){
  const el=document.getElementById("tquick");if(!el)return;
  const opts=[["Núna",NOW],["+3 klst",NOW+3],["+6 klst",NOW+6],["Á morgun 09:00",nextAt(9,1)],["Á morgun 15:00",nextAt(15,1)],["Hinn daginn 09:00",nextAt(9,2)]].filter(([,h])=>h!=null&&h>=0&&h<=71);
  el.replaceChildren(Object.assign(document.createElement("span"),{className:"lbl",textContent:"Tími:"}),...opts.map(([n,h])=>chip(n,hour===h,()=>setHourQuick(h))))}

// Click anywhere on the map: weather at that point for the chosen hour, the next 12 hours, nearest place and,
// in the dark, aurora odds (cloud + OVATION).
function wxPopup(ll){
  const lat=ll.lat,lon=ll.lng,v=wxAt(lon,lat,hour),sk=skyKind(v,lat,lon,hour);
  const P=(GRID&&GRID.places)||[];let near=null,bd=1e9;for(const pl of P){const d=Math.hypot((pl.lon-lon)*.45,pl.lat-lat);if(d<bd){bd=d;near=pl}}
  const km=near?Math.round(Math.hypot((near.lon-lon)*Math.cos(lat*Math.PI/180),near.lat-lat)*111):null;
  const f=x=>String(Math.round(x*10)/10).replace(".",",").replace("-","−"),r=x=>String(Math.round(x)).replace("-","−");
  const hrs=[];for(let h=hour;h<Math.min(72,hour+13);h+=2)hrs.push(h);
  const W=hrs.map(h=>[h,wxAt(lon,lat,h)]);
  const ov=AURN&&AURN.ovation&&AURN.ovation.grid?(AURN.ovation.grid.find(g=>g[0]===Math.round(lat)&&g[1]===Math.round(lon))||[])[2]:null;
  const ms=START.getTime()+hour*3600e3+1800e3,st=sunTimes(lat,lon,ms),dark=st.dusk!=null&&st.dawn!=null?(ms>st.dusk||ms<st.dawn):st.polar==="night";
  const html=`<div class="wxpop"><div class="note">${near&&km<=25?esc(near.name)+(km>2?` · ${km} km frá`:""):`${lat.toFixed(2).replace(".",",")}° N, ${(-lon).toFixed(2).replace(".",",")}° V`} · ${dayLbl(hour)} kl. ${hhmm(hour)}</div>
   <div class="top">${skySvg(sk)}<b style="color:${tempCol(v.t)}">${r(v.t)}°</b><span>${SKYNAME[sk.k]}<br>Vindur ${r(v.w)} m/s, hviður <b>${r(v.g)}</b> m/s</span></div>
   <div>Úrkoma ${f(v.p||0)} mm · skýjahula ${r(v.c||0)}%${dark?` · <b>dimmt</b>${ov!=null?` · norðurljós (OVATION) ${ov}%`:""}`:" · bjart"}</div>
   <table><tr><th></th>${W.map(([h])=>`<td>${hhmm(h).slice(0,2)}</td>`).join("")}</tr>
    <tr><th>°C</th>${W.map(([,w])=>`<td style="color:${tempCol(w.t)}">${r(w.t)}</td>`).join("")}</tr>
    <tr><th>Hviður</th>${W.map(([,w])=>`<td${w.g>=20?' style="color:var(--cancel);font-weight:700"':""}>${r(w.g)}</td>`).join("")}</tr>
    <tr><th>Ský %</th>${W.map(([,w])=>`<td>${r(w.c||0)}</td>`).join("")}</tr>
    <tr><th>mm</th>${W.map(([,w])=>`<td>${(w.p||0)>=.1?f(w.p):"·"}</td>`).join("")}</tr></table>
   <div class="note" style="margin-top:4px">${near&&near.t?"Spá fyrir næsta stað (Open-Meteo)":"Nálgað út frá nálægum spástöðum"}</div></div>`;
  L.popup({maxWidth:320}).setLatLng(ll).setContent(html).openOn(LMAP);
}
