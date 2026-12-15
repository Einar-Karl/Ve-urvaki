// Real map (Leaflet + Mapbox raster tiles, or another provider from settings). Layers: national wind grid (arrows coloured by gust),
// tours coloured by cancel risk for the scrubbed hour, and cameras that have a position.
// Falls back to the built-in SVG outline (views.js) when Leaflet is unavailable or the map is switched off.
let LMAP=null,LLAYERS=null,LTILE_ERR=false;const ISL_BOUNDS=[[63.25,-24.6],[66.6,-13.4]];
const gustColor=g=>g>=27?"var(--cancel)":g>=20?"var(--change)":"var(--faint)";

// weather layer shown on the map (chosen in the quick-pick row): gust, wind, temp, precip, cloud
let WXL="gust";try{WXL=localStorage.getItem("vv-wxl")||"gust"}catch(e){}
const WXLAYERS={
  gust:{n:"Hviður",unit:"m/s",leg:[["var(--faint)","< 20 m/s"],["var(--change)","20–27"],["var(--cancel)","> 27"]]},
  wind:{n:"Meðalvindur",unit:"m/s",leg:[["var(--faint)","< 10 m/s"],["var(--change)","10–18"],["var(--cancel)","> 18"]]},
  temp:{n:"Hiti",unit:"°C",leg:[["#2f6fb3","< −5 °C"],["#6fa8dc","−5–0"],["#8a9a5b","0–5"],["#d08a2c","> 5"]]},
  precip:{n:"Úrkoma",unit:"mm/klst",leg:[["#9cc3e6","0,1–1 mm"],["#3d85c6","1–3"],["#1c4587","> 3"]]},
  cloud:{n:"Skýjahula",unit:"%",leg:[["#d9dde2","< 30 %"],["#9aa3ad","30–70"],["#5f6872","> 70 %"]]}};
const wxColor={gust:v=>v>=27?"var(--cancel)":v>=20?"var(--change)":"var(--faint)",wind:v=>v>=18?"var(--cancel)":v>=10?"var(--change)":"var(--faint)",
  temp:v=>v<-5?"#2f6fb3":v<0?"#6fa8dc":v<5?"#8a9a5b":"#d08a2c",precip:v=>v>3?"#1c4587":v>=1?"#3d85c6":"#9cc3e6",cloud:v=>v>70?"#5f6872":v>=30?"#9aa3ad":"#d9dde2"};
const fmt1=v=>String(Math.round(v*10)/10).replace(".",",").replace("-","−");
function wxLabelIcon(kind,v){const txt=kind==="temp"?`${Math.round(v).toString().replace("-","−")}°`:kind==="precip"?fmt1(v):`${Math.round(v)}%`;
  const dark=kind==="cloud"?v>70:kind==="precip"?v>=1:true;
  return L.divIcon({className:"wxlabel",iconSize:[36,20],iconAnchor:[18,10],html:`<span style="background:${wxColor[kind](v)};color:${dark?"#fff":"#1b1f24"}">${txt}</span>`})}
let LLEGEND=null;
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
  const gridHas=k=>GRID&&GRID.points&&GRID.points.length&&(k==="gust"||k==="wind"||(GRID.points[0][{temp:"t",precip:"p",cloud:"c"}[k]]||[]).length);
  if(gridHas(WXL)){
    const off=Math.round((START.getTime()-Date.parse(GRID.start))/3600e3),i=hour+off;
    GRID.points.forEach(pt=>put(pt.lat,pt.lon,{g:pt.g[i],w:pt.w[i],dir:pt.dir[i],t:pt.t&&pt.t[i],p:pt.p&&pt.p[i],c:pt.c&&pt.c[i]}));
  }else{
    for(let lon=-24.3;lon<=-13.6;lon+=1.05)for(let lat=63.45;lat<=66.5;lat+=.42)put(lat,lon,idw(lon,lat,hour));
  }
  drawLegend();const hint=document.getElementById("maphintx");if(hint)hint.textContent=WXL==="gust"||WXL==="wind"?`örvar = vindátt, litur = ${WXLAYERS[WXL].n.toLowerCase()}`:`tölur = ${WXLAYERS[WXL].n.toLowerCase()} (${WXLAYERS[WXL].unit})`;
  // tours: next departure at/after the scrubbed hour
  TOURS.forEach(t=>{const nx=DEPS.filter(d=>d.t.id===t.id&&d.h+t.dur>=hour).sort((a,b)=>a.h-b.h)[0];if(!nx)return;const R=risk(t,nx.h);
    const sel=selKey&&selKey.startsWith(t.id+"-");
    const icon=L.divIcon({className:"tourpin"+(sel?" sel":""),iconSize:[30,30],iconAnchor:[15,15],html:`<span style="background:${COL[R.status]}">${Math.round(R.cancel*100)}</span>`});
    const m=L.marker([t.ll[1],t.ll[0]],{icon,title:`${t.name}: ${STAT[R.status]}, ${pct(R.cancel)} líkur á aflýsingu`,keyboard:true,riseOnHover:true}).addTo(LLAYERS.tours);
    const W=idw(t.ll[0],t.ll[1],nx.h);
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
