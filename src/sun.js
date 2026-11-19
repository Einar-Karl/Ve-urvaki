// Sunrise, sunset and civil twilight for any point and day (standard sunrise equation, accurate to ~1–2 min
// at Icelandic latitudes). Shared by the dashboard and the server (server/lib/sun.js runs this same file).
// sunTimes(lat, lon, ms) -> { rise, set, dawn, dusk } as epoch ms for the UTC day containing `ms`;
// a value is null when the sun (or twilight) never crosses that line that day, and `polar` says which way.
function sunTimes(lat,lon,ms){
  const rad=Math.PI/180,day=Math.floor(ms/864e5)*864e5,J=day/864e5+2440587.5+.5;
  const n=Math.round(J-2451545+.0008),Js=n-lon/360;
  const M=(357.5291+.98560028*Js)%360,C=1.9148*Math.sin(M*rad)+.02*Math.sin(2*M*rad)+.0003*Math.sin(3*M*rad);
  const L=(M+C+282.9372)%360,Jt=2451545+Js+.0053*Math.sin(M*rad)-.0069*Math.sin(2*L*rad);
  const sd=Math.sin(L*rad)*Math.sin(23.4397*rad),cd=Math.cos(Math.asin(sd));
  const toMs=j=>Math.round((j-2440587.5)*864e5);
  const cross=alt=>{const c=(Math.sin(alt*rad)-Math.sin(lat*rad)*sd)/(Math.cos(lat*rad)*cd);
    if(c>1)return {never:"night"};if(c<-1)return {never:"day"};const w=Math.acos(c)/rad/360;return {a:toMs(Jt-w),b:toMs(Jt+w)}};
  const s=cross(-.833),t=cross(-6);
  return {rise:s.a??null,set:s.b??null,dawn:t.a??null,dusk:t.b??null,noon:toMs(Jt),polar:s.never||null};
}
// How much of a trip [from, to] (epoch ms) is in daylight, civil twilight and darkness, in hours.
function lightDuring(lat,lon,from,to){
  const out={day:0,twilight:0,dark:0};
  for(let x=from;x<to;x+=15*60e3){const s=sunTimes(lat,lon,x),k=s.polar==="day"?"day":s.polar==="night"&&s.dawn==null?"dark"
    :s.rise!=null&&x>=s.rise&&x<s.set?"day":s.dawn!=null&&x>=s.dawn&&x<s.dusk?"twilight":"dark";out[k]+=.25}
  return out;
}
