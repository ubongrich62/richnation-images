// ---- Greeting kit: social media logos, greeting themes, dates and the greeting card. The SAME file is in
// src/website/features/greetings/greet-kit.js and src/admin/website/greet-kit.js (worker/test.mjs checks they match).
const GK_SOC={facebook:['Facebook','M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.6-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H8v3h2.5V21z'],
instagram:['Instagram','M12 7.3a4.7 4.7 0 1 0 0 9.4 4.7 4.7 0 0 0 0-9.4zm0 7.7a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm4.9-8.9a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2zM12 4.6c2.4 0 2.7 0 3.6.1 2.4.1 3.6 1.3 3.7 3.7.1.9.1 1.2.1 3.6s0 2.7-.1 3.6c-.1 2.4-1.3 3.6-3.7 3.7-.9.1-1.2.1-3.6.1s-2.7 0-3.6-.1c-2.4-.1-3.6-1.3-3.7-3.7-.1-.9-.1-1.2-.1-3.6s0-2.7.1-3.6c.1-2.4 1.3-3.6 3.7-3.7.9-.1 1.2-.1 3.6-.1zM12 3c-2.4 0-2.8 0-3.7.1-3.3.1-5.1 2-5.2 5.2C3 9.2 3 9.6 3 12s0 2.8.1 3.7c.1 3.3 2 5.1 5.2 5.2.9.1 1.3.1 3.7.1s2.8 0 3.7-.1c3.3-.1 5.1-2 5.2-5.2.1-.9.1-1.3.1-3.7s0-2.8-.1-3.7c-.1-3.3-2-5.1-5.2-5.2C14.8 3 14.4 3 12 3z'],
x:['X','M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.4L5.3 21H2.2l7.2-8.3L2 3h6.3l4.4 5.9zm-1.1 16.2h1.7L7.4 4.7H5.6z'],
youtube:['YouTube','M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2C2 8.8 2 12 2 12s0 3.2.4 4.8a2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8c.4-1.6.4-4.8.4-4.8s0-3.2-.4-4.8zM10 15V9l5.2 3z'],
tiktok:['TikTok','M16.6 5.8A4.3 4.3 0 0 1 15.5 3h-3.1v12.4a2.6 2.6 0 1 1-2.6-2.6c.3 0 .5 0 .8.1V9.7a5.7 5.7 0 1 0 4.9 5.7V9.1a7.3 7.3 0 0 0 4.3 1.4V7.4a4.3 4.3 0 0 1-3.2-1.6z'],
whatsapp:['WhatsApp','M12 2.5a9.4 9.4 0 0 0-8.1 14.2L2.5 21.5l4.9-1.3A9.4 9.4 0 1 0 12 2.5zm0 17.2c-1.5 0-2.9-.4-4.1-1.1l-.3-.2-2.9.8.8-2.8-.2-.3A7.8 7.8 0 1 1 12 19.7zm4.3-5.8c-.2-.1-1.4-.7-1.6-.8-.2-.1-.4-.1-.5.1l-.7.9c-.1.2-.3.2-.5.1a6.4 6.4 0 0 1-3.2-2.8c-.2-.4.2-.4.7-1.3.1-.1 0-.3 0-.4l-.7-1.7c-.2-.4-.4-.4-.5-.4h-.5c-.2 0-.4.1-.6.3-.2.2-.8.8-.8 2s.8 2.3.9 2.5c.1.2 1.6 2.5 4 3.5 1.5.6 2 .7 2.8.6.4-.1 1.4-.6 1.6-1.1.2-.5.2-1 .1-1.1-.1-.2-.3-.2-.5-.4z'],
linkedin:['LinkedIn','M5 3.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM3 9h4v12H3zm7 0h3.8v1.7h.1c.5-1 1.8-2 3.8-2 4 0 4.8 2.6 4.8 6V21h-4v-5.6c0-1.3 0-3-1.9-3s-2.1 1.5-2.1 2.9V21h-4z'],
telegram:['Telegram','M21.9 4.3 18.7 19.4c-.2 1-.9 1.3-1.7.8l-4.8-3.6-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 8.9-8c.4-.3-.1-.5-.6-.2L6.5 13.1 1.8 11.6c-1-.3-1-1 .2-1.5L20.5 3c.9-.3 1.6.2 1.4 1.3z'],
threads:['Threads','M12.2 21.5h-.1c-2.8 0-5-1-6.5-2.8C4.3 17.1 3.6 15 3.6 12.3v-.1c0-2.7.7-4.8 2-6.4C7.1 4 9.3 3 12.1 3h.1c2.2 0 4 .6 5.4 1.7 1.3 1 2.2 2.5 2.7 4.3l-1.6.5c-.8-3-3-4.8-6.5-4.8-2.3 0-4.1.8-5.2 2.2-1.1 1.4-1.6 3.3-1.6 5.6s.5 4.2 1.6 5.6c1.1 1.4 2.9 2.2 5.2 2.2 2.1 0 3.5-.5 4.6-1.6 1.3-1.3 1.3-2.8.9-3.8-.2-.6-.7-1.1-1.4-1.5-.2 1.2-.5 2.2-1.1 2.9-.8 1-1.9 1.5-3.3 1.6-1.1.1-2.1-.2-2.9-.7-.9-.6-1.5-1.6-1.5-2.7-.1-2.1 1.6-3.7 4.3-3.8.9 0 1.8 0 2.6.2-.1-.7-.3-1.2-.7-1.6-.5-.5-1.2-.8-2.1-.8-.9 0-2 .3-2.6 1.2l-1.4-.9c.8-1.2 2.2-1.9 4-1.9h.1c2.9 0 4.4 1.8 4.6 4.8.6.2 1.1.6 1.5 1 .6.6 1 1.3 1.3 2.1.6 1.6.5 3.9-1.3 5.7-1.4 1.4-3.2 2.1-5.8 2.1zm.6-8.3h-.4c-1.8.1-2.6.9-2.5 1.8 0 .8.9 1.3 2 1.2 1.3-.1 2.4-.8 2.6-3-.5-.1-1.1-.1-1.7 0z'],
web:['Website','M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm6.9 8h-3a14 14 0 0 0-1.3-5.5A7 7 0 0 1 18.9 11zM12 5.1c.8 1 1.8 3.1 2 5.9h-4c.2-2.8 1.2-4.9 2-5.9zM9.4 5.5A14 14 0 0 0 8.1 11h-3a7 7 0 0 1 4.3-5.5zM5.1 13h3a14 14 0 0 0 1.3 5.5A7 7 0 0 1 5.1 13zm6.9 5.9c-.8-1-1.8-3.1-2-5.9h4c-.2 2.8-1.2 4.9-2 5.9zm2.6-.4a14 14 0 0 0 1.3-5.5h3a7 7 0 0 1-4.3 5.5z']};
const GK_SOC_IDS=Object.keys(GK_SOC);
const gkEsc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const gkHref=u=>{u=String(u||'').trim();return/^(https:\/\/|mailto:|tel:)[^\s"'<>]+$/.test(u)||/^#[a-z0-9-]+$/.test(u)?u:''};
const gkImg=v=>{v=String(v||'');return v.startsWith('media:')&&/^media:[A-Za-z0-9_-]{1,40}$/.test(v)?'/api/media/'+v.slice(6)+'?w=640':/^https:\/\/[^\s"'<>]+$/.test(v)?v:''};
// One social link as a round icon: a built-in logo, or the logo the team uploaded.
function gkSocIcon(l,sz){sz=sz||20;const n=GK_SOC[l.net]||GK_SOC.web,lg=gkImg(l.logo);return lg?'<img src="'+gkEsc(lg)+'" alt="" width="'+sz+'" height="'+sz+'" loading="lazy">':'<svg width="'+sz+'" height="'+sz+'" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="'+n[1]+'"/></svg>'}
function gkSocLinks(list){return(Array.isArray(list)?list:[]).filter(l=>l&&/^https:\/\/[^\s"'<>]+$/.test(l.url||'')&&l.on!==false)}
function gkSocLis(list,sz){return gkSocLinks(list).map(l=>{const nm=l.label||(GK_SOC[l.net]||GK_SOC.web)[0];return'<li><a href="'+gkEsc(l.url)+'" target="_blank" rel="noopener" aria-label="'+gkEsc(nm)+'" title="'+gkEsc(nm)+'">'+gkSocIcon(l,sz)+'</a></li>'}).join('')}
function gkSocRow(list,cls){const h=gkSocLis(list);return h?'<ul class="'+(cls||'gk-soc')+'">'+h+'</ul>':''}
// Drawn line icons for the greeting designs (no emoji: they look the same on every phone).
const GK_IC={tree:'M12 2l3 4h-2l4 5h-2.5l4 5H5.5l4-5H7l4-5H9zM12 16v5M9 21h6',star:'M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3l-5.9 3.2 1.2-6.5-4.8-4.6 6.6-.9z',
burst:'M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8',cross:'M10 2h4v6h6v4h-6v10h-4V12H4V8h6z',
sunrise:'M3 18h18M6 21h12M12 3v4M4.2 9.2l2.1 2.1M19.8 9.2l-2.1 2.1M7 18a5 5 0 0 1 10 0',flag:'M5 21V3M5 4h15v10H5M10 4v10M15 4v10',
heart:'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',flower:'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM12 9.5a3 3 0 1 1 0-6 3 3 0 0 1 0 6zM12 14.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM9.5 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20.5 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
tie:'M9.5 3h5l-1.3 3.5 2.3 9-3.5 5-3.5-5 2.3-9z',balloon:'M12 2.5a5.5 6.5 0 0 1 5.5 6.5c0 3.8-2.7 6.5-5.5 6.5S6.5 12.8 6.5 9A5.5 6.5 0 0 1 12 2.5zM11 17.5h2l-1-2zM12 17.5c-1 1.5 1 2.5 0 4',
moon:'M15 3.5a8.5 8.5 0 1 0 5.5 14.5A7.5 7.5 0 0 1 15 3.5zM19 4l.6 1.4L21 6l-1.4.6L19 8l-.6-1.4L17 6l1.4-.6z',cake:'M4 21h16M5 21v-7h14v7M5 16.5c2.3 1.5 4.6 1.5 7 0 2.4 1.5 4.7 1.5 7 0M12 14v-3M12 8.5a1.5 1.5 0 0 0 1.5-1.5c0-1-1.5-3-1.5-3s-1.5 2-1.5 3A1.5 1.5 0 0 0 12 8.5z',
gift:'M3 8.5h18v4H3zM5 12.5V21h14v-8.5M12 8.5V21M12 8.5C10 4.5 6.5 4.5 6.5 6.5S9 8.5 12 8.5zM12 8.5c2-4 5.5-4 5.5-2S15 8.5 12 8.5z',cal:'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4M9 15h6',
book:'M4 5h5a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H4zM20 5h-5a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h6z',hands:'M7 11V6.5a1.5 1.5 0 0 1 3 0V11M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V12M7 11a1.5 1.5 0 0 0-3 0v2c0 4.4 3.6 8 8 8s7-3 7-7V9.5a1.5 1.5 0 0 0-3 0V12',
dove:'M3 14c4 0 6-2 8-5 1-1.5 2.5-3 5-3 1.6 0 2.7.8 3.4 2L22 9l-2.3.8c-.4 4.8-4.3 8.2-9.2 8.2H5zM9 18l-2 3'};
function gkIcon(k,sz){sz=sz||48;return'<svg width="'+sz+'" height="'+sz+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+(GK_IC[k]||GK_IC.star)+'"/></svg>'}
// Designs: label, icon, moving decoration (fx) and accent colour. All sit on the brand black, white and orange.
const GK_TH={season:['Season\'s greetings','star','stars','#ff7a00'],christmas:['Christmas','tree','snow','#f5b942'],newyear:['New Year','burst','confetti','#ff7a00'],
easter:['Easter','sunrise','rays','#ffc35a'],goodfriday:['Good Friday','cross','none','#e0631c'],independence:['Independence Day','flag','flag','#ff7a00'],democracy:['Democracy Day','dove','flag','#ff7a00'],
valentine:['Valentine\'s Day','heart','hearts','#ff6a3d'],mothers:['Mother\'s Day','flower','hearts','#ff9a4d'],fathers:['Father\'s Day','tie','stars','#ff7a00'],children:['Children\'s Day','balloon','confetti','#ffb020'],
eid:['Eid / Sallah','moon','stars','#f5b942'],birthday:['Birthday','cake','confetti','#ff7a00'],anniversary:['Anniversary','gift','confetti','#f5b942'],thanks:['Thank you','hands','hearts','#ff7a00'],
newweek:['New week','sunrise','rays','#ff8a1f'],newmonth:['New month','cal','stars','#ff7a00'],book:['World Book Day','book','stars','#ff7a00'],workers:['Workers\' Day','hands','none','#ff7a00']};
const GK_TH_IDS=Object.keys(GK_TH);
// Easter Sunday for a year (Gregorian calendar), as local midnight.
function gkEaster(Y){const a=Y%19,b=Math.floor(Y/100),c=Y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),mo=Math.floor((h+l-7*m+114)/31),dd=((h+l-7*m+114)%31)+1;return new Date(Y,mo-1,dd).getTime()}
const gkYmd=s=>{const m=/^(\d{4})-(\d\d)-(\d\d)$/.exec(s||'');return m?[+m[1],+m[2]-1,+m[3]]:null};
const gkDay=(y,m,d)=>new Date(y,m,d).getTime();
// The [start, end) time of the showing that covers "now" (or the next one), in the visitor's own time.
// repeat: once | yearly | monthly | weekly. Easter and Good Friday that repeat yearly move with the Easter date.
function gkRange(g,now){const D=new Date(now),Y=D.getFullYear(),r=g.repeat||'once',f=gkYmd(g.from),t=gkYmd(g.to)||f;
if(r==='yearly'&&(g.theme==='easter'||g.theme==='goodfriday')){const at=y=>{const e=gkEaster(y),s=g.theme==='easter'?e-864e5:e-2*864e5,n=g.theme==='easter'?3:1;return[s,gkDay(new Date(s).getFullYear(),new Date(s).getMonth(),new Date(s).getDate()+n)]};const a=at(Y);return now<a[1]?a:at(Y+1)}
if(!f)return null;const len=Math.max(1,Math.min(31,Math.round((gkDay(t[0],t[1],t[2])-gkDay(f[0],f[1],f[2]))/864e5)+1));
if(r==='once')return[gkDay(f[0],f[1],f[2]),gkDay(t[0],t[1],t[2]+1)];
if(r==='yearly'){const at=y=>{const s=gkDay(y,f[1],f[2]);let e=gkDay(y,t[1],t[2]+1);if(e<=s)e=gkDay(y+1,t[1],t[2]+1);return[s,e]};const p=at(Y-1);if(now<p[1])return p;const a=at(Y);return now<a[1]?a:at(Y+1)}
if(r==='monthly'){const at=(y,m)=>{const s=gkDay(y,m,f[2]);return[s,gkDay(y,m,f[2]+len)]};const p=at(Y,D.getMonth()-1);if(now<p[1]&&now>=p[0])return p;const a=at(Y,D.getMonth());return now<a[1]?a:at(Y,D.getMonth()+1)}
if(r==='weekly'){const wd=new Date(f[0],f[1],f[2]).getDay(),back=(D.getDay()-wd+7)%7,s=gkDay(Y,D.getMonth(),D.getDate()-back),e=gkDay(Y,D.getMonth(),D.getDate()-back+Math.min(len,7));return now<e?[s,e]:[s+7*864e5,e+7*864e5]}
return null}
function gkLive(g,now){if(!g||g.active===false||!g.title)return false;const r=gkRange(g,now);return!!r&&now>=r[0]&&now<r[1]}
// When several greetings are live, a one-off wins over yearly, yearly over monthly, monthly over weekly.
const GK_RANK={once:0,yearly:1,monthly:2,weekly:3};
function gkPick(items,now){return Object.entries(items||{}).map(([id,g])=>({id,...g})).filter(g=>gkLive(g,now)).sort((a,b)=>(GK_RANK[a.repeat||'once']-GK_RANK[b.repeat||'once'])||((a.order||0)-(b.order||0)))[0]||null}
function gkFx(kind,acc){if(kind==='none'||!kind)return'';const n=kind==='rays'?1:kind==='flag'||kind==='confetti'?26:18;let h='';const cols=kind==='flag'?['#1f9d55','#ffffff','#1f9d55']:[acc,'#ffffff','#ff7a00'];
for(let i=0;i<n;i++){const l=(i*37+11)%100,dl=-((i*0.73)%7).toFixed(2),du=(6+(i*1.3)%6).toFixed(2),sz=(kind==='snow'?3+(i%4):kind==='hearts'?9+(i%3)*3:kind==='stars'?5+(i%3)*2:6+(i%3)*2);h+='<i style="left:'+l+'%;--t:'+((i*53+7)%88)+'%;animation-delay:'+dl+'s;animation-duration:'+du+'s;--s:'+sz+'px;--c:'+cols[i%3]+'"></i>'}
return'<div class="gk-fx gk-fx-'+kind+'" aria-hidden="true">'+h+'</div>'}
const gkParas=t=>String(t||'').split(/\n{2,}/).map(x=>x.trim()).filter(Boolean).map(x=>'<p>'+gkEsc(x).replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>').replace(/\n/g,'<br>')+'</p>').join('');
// The card itself. o: {soc: social links, share: true to show the share button, cls: extra class}
function gkCard(g,o){o=o||{};const th=GK_TH[g.theme]||GK_TH.season,acc=/^#[0-9a-f]{6}$/i.test(g.accent||'')?g.accent:th[3],img=gkImg(g.image),bt=gkEsc(g.btnText||''),bh=gkHref(g.btnUrl);
return'<div class="ubgk gk-t-'+gkEsc(g.theme||'season')+(img?' gk-hasimg':'')+(o.cls?' '+o.cls:'')+'" style="--gk:'+acc+'">'+gkFx(th[2],acc)
+'<div class="gk-in">'+(img?'<img class="gk-img" src="'+gkEsc(img)+'" alt="">':'<div class="gk-ic">'+gkIcon(th[1],56)+'</div>')
+'<p class="gk-occ">'+gkEsc(g.eyebrow||th[0])+'</p><h3 class="gk-t">'+gkEsc(g.title)+'</h3><div class="gk-m">'+gkParas(g.msg)+'</div>'
+(g.sign!==false?'<p class="gk-s">'+gkEsc(g.signName||'With love, UbongRich Foundation')+'</p>':'')
+((bt&&bh)||o.share||o.extra?'<div class="gk-act">'+(o.extra||'')+(bt&&bh?'<a class="gk-btn" href="'+gkEsc(bh)+'"'+(/^https:/.test(bh)?' target="_blank" rel="noopener"':'')+'>'+bt+'</a>':'')+(o.share?'<button type="button" class="gk-btn gk-ghost" data-gkshare>Share this greeting</button>':'')+'</div>':'')
+(o.soc?gkSocRow(o.soc):'')+'</div></div>'}
