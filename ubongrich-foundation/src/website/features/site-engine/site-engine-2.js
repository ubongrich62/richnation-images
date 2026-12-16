// ================= ENGINE 2: place anything anywhere, scripture slideshows, motion colour effects =================
// Every original section is tagged so the admin can place things "after section N" (home: after a named section).
(function(){document.querySelectorAll('main>div[id^="v-"]').forEach(v=>{let i=0;[...v.children].forEach(e=>{if(e.tagName!=='SECTION')return;i++;e.dataset.osec=e.dataset.sec||String(i)})})})();
function placeIn(pg,pos,el){const v=document.getElementById('v-'+pg);if(!v)return false;el.classList.add('xplace');pos=String(pos||'bottom');
const after=a=>{let n=a;while(n.nextElementSibling&&n.nextElementSibling.classList.contains('xplace'))n=n.nextElementSibling;n.after(el)};
if(pos==='top'){const t=v.querySelector(':scope>.pgtop');if(t)after(t);else{const f=v.firstElementChild;if(f&&f.classList.contains('xplace'))after(f);else v.prepend(el)}return true}
const m=/^(after|before):(.+)$/.exec(pos);if(m){const a=v.querySelector(':scope>[data-osec="'+m[2].replace(/["\\]/g,'')+'"]');if(a){if(m[1]==='before')a.before(el);else after(a);return true}}
v.append(el);return true}
const ALLPG=()=>PAGE_IDS.filter(p=>p!=='thanks');
const xio=('IntersectionObserver' in window)?new IntersectionObserver(es=>es.forEach(x=>{if(x.isIntersecting){x.target.classList.add('xin');xio.unobserve(x.target)}}),{threshold:.12}):null;
const reveal2=el=>{if(!xio||matchMedia('(prefers-reduced-motion:reduce)').matches)el.classList.add('xin');else xio.observe(el)};
// ---- fonts (loaded from Google Fonts only when chosen)
const FONTS={serif:['DM Serif Display',1],manrope:['Manrope',0],playfair:['Playfair Display',0],cormorant:['Cormorant Garamond',0],cinzel:['Cinzel',0],lora:['Lora',0],merriweather:['Merriweather',0],montserrat:['Montserrat',0],poppins:['Poppins',0],raleway:['Raleway',0],oswald:['Oswald',0],bebas:['Bebas Neue',1],abril:['Abril Fatface',1],righteous:['Righteous',1],orbitron:['Orbitron',0],greatvibes:['Great Vibes',1],dancing:['Dancing Script',0],pacifico:['Pacifico',1],lobster:['Lobster',1],satisfy:['Satisfy',1],caveat:['Caveat',0],marker:['Permanent Marker',1]};
const fontsDone=new Set();
function fontStack(k){const f=FONTS[k];if(!f)return'';if(!fontsDone.has(k)&&k!=='manrope'&&k!=='serif'){fontsDone.add(k);const l=document.createElement('link');l.rel='stylesheet';l.href='https://fonts.googleapis.com/css2?family='+f[0].replace(/ /g,'+')+(f[1]?'':':wght@400;700')+'&display=swap';document.head.append(l)}return"'"+f[0]+"',"+(/Vibes|Dancing|Pacifico|Lobster|Satisfy|Caveat|Marker/.test(f[0])?'cursive':/Serif|Playfair|Cormorant|Cinzel|Lora|Merriweather|Abril/.test(f[0])?'Georgia,serif':'sans-serif')}
// ---- video showroom: any page, any position, entrance animation, motion colour effects, creative title fonts
function renderShowroom(){document.querySelectorAll('.showroom-sec').forEach(e=>e.remove());document.querySelectorAll('.vidbox').forEach(e=>e.remove());const sr=S.showroom||{},by={};
if(sr.hide)return;
Object.entries(S.videos||{}).map(([id,v])=>({id,...v})).sort((a,b)=>(a.order||0)-(b.order||0)).forEach(v=>{if(!embed(v.url)||v.hide)return;const pages=v.page==='all'?ALLPG():[v.page||'home'],pos=v.pos||sr.pos||'top';pages.forEach(pg=>{const k=pg+'|'+(pg==='home'&&(pos==='top'||pos==='beforescr')?'beforescr':pos);(by[k]=by[k]||[]).push(v)})});
Object.entries(by).forEach(([k,list])=>{const i=k.indexOf('|'),ps=k.slice(i+1),el=srSection(list,sr);if(ps==='beforescr'){el.dataset.bscr='1';placeIn(k.slice(0,i),'after:intro',el)}else placeIn(k.slice(0,i),ps,el)});srBeforeScr()}
function srBeforeScr(){const v=document.getElementById('v-home');if(!v)return;const sh=v.querySelector(':scope>.showroom-sec[data-bscr]'),sc=v.querySelector(':scope>.scr-sec');if(sh&&sc&&sh.nextElementSibling!==sc)sc.before(sh)}
function srSection(list,sr,title){const bg=sr.bg||'none',sec=mk('section','showroom-sec blk'+(bg==='dark'?' dark':bg==='grey'?' grey':'')),wr=mk('div','wrap');sec.append(wr);
sec.dataset.anim=sr.anim||'rise';sec.dataset.fx=sr.fx||'none';sec.dataset.tfx=sr.titleFx||'none';const fsp=Number(sr.fxSpeed);if(fsp>0){sec.dataset.speed='normal';sec.style.setProperty('--fxs',String(Math.max(.2,Math.min(3,fsp/10))))}else sec.dataset.speed=sr.fxSpeed||'normal';
if(sr.titleFont)sec.style.setProperty('--srf',fontStack(sr.titleFont));if(/^#[0-9a-f]{6}$/i.test(sr.titleColor||''))sec.style.setProperty('--srt',sr.titleColor);if(/^#[0-9a-f]{6}$/i.test(sr.fxColor||''))sec.style.setProperty('--fxc',sr.fxColor);
if(sr.align==='left')sec.classList.add('srl');
showroomInto(wr,list,{title:title!==undefined?title:(sr.title===undefined?'Showroom':sr.title),subtitle:sr.subtitle,size:sr.size,layout:sr.layout||'coverflow',autoplay:!!sr.autoplay,loop:!!sr.loop,play:sr.playStyle,cardFx:sr.cardFx,cardSize:sr.cardSize,radius:sr.radius,autoSlide:sr.autoSlide==null?6:sr.autoSlide,speed:sr.reelSpeed,titles:sr.showTitles!==false});
const t=wr.querySelector('h2.t');if(t){t.style.setProperty('--n',t.textContent.length);t.innerHTML='<span>'+dE(t.textContent)+'</span>'}
reveal2(sec);return sec}
