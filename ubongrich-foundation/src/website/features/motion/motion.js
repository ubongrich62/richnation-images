// ================= Motion pack, floating shapes, news ticker and hero video =================
(function(){const R=document.documentElement;if(!R.dataset.shape)R.dataset.shape='round';if(!R.dataset.motion)R.dataset.motion='lively'})();
// background video that fills its box: a direct .mp4 plays muted on a loop; YouTube and Vimeo play muted without controls
function bgVideo(url,o){o=o||{};const e=embed(url);if(!e)return null;if(e.t!=='i'){const v=document.createElement('video');v.src=e.s;v.autoplay=true;v.muted=true;v.loop=true;v.playsInline=true;v.setAttribute('playsinline','');v.setAttribute('muted','');v.preload='auto';if(o.poster)v.poster=o.poster;v.className=o.cls||'';const p=v.play&&v.play();if(p&&p.catch)p.catch(()=>{});return v}
let s=e.s;const y=ytId(url);if(y)s='https://www.youtube-nocookie.com/embed/'+y+'?autoplay=1&mute=1&loop=1&playlist='+y+'&controls=0&rel=0&modestbranding=1&playsinline=1&disablekb=1';else if(/vimeo/.test(s))s+=(s.includes('?')?'&':'?')+'background=1&autoplay=1&muted=1&loop=1';
const f=document.createElement('iframe');f.src=s;f.title=o.title||'Background video';f.setAttribute('allow','autoplay; encrypted-media; picture-in-picture');f.setAttribute('tabindex','-1');f.setAttribute('aria-hidden','true');f.className=o.cls||'';return f}
function muteBtn(v){if(!v||v.tagName!=='VIDEO')return null;const b=mk('button','vidmute','');b.innerHTML=ubIc('soundoff')+' Tap for sound';b.type='button';b.onclick=ev=>{ev.stopPropagation();v.muted=!v.muted;if(!v.muted){v.volume=1;v.play().catch(()=>{})}b.innerHTML=v.muted?ubIc('soundoff')+' Tap for sound':ubIc('soundon')+' Sound on'};return b}
// ---- hero video (Admin: Website > News ticker and hero video)
function renderHeroVideo(){const hero=document.querySelector('section.hero');if(!hero)return;hero.querySelectorAll(':scope>.hvwrap').forEach(e=>e.remove());const mark=hero.querySelector('.mark');if(mark){mark.querySelectorAll('.hvside,.vidmute').forEach(e=>e.remove());mark.classList.remove('hvhide')}hero.classList.remove('hvbg');
const h=S.hero||{};if(!h.video||h.active===false)return;
if(h.mode==='picture'&&mark){const v=bgVideo(h.video,{cls:'hvside',title:'Foundation video'});if(v){mark.append(v);if(h.sound){const b=muteBtn(v);if(b)mark.append(b)}}return}
const w=mk('div','hvwrap');const v=bgVideo(h.video,{title:'Foundation video'});if(!v)return;w.append(v);hero.prepend(w);hero.classList.add('hvbg');hero.style.setProperty('--hvo',String(Math.min(.9,Math.max(0,(h.dark==null?60:Number(h.dark))/100))));if(h.hidePicture!==false&&mark)mark.classList.add('hvhide');if(h.sound){const b=muteBtn(v);if(b){b.style.position='absolute';hero.append(b)}}}
// ---- news ticker (Admin: Website > News ticker and hero video)
function renderTicker(){document.querySelectorAll('.tick').forEach(e=>e.remove());document.body.classList.remove('hastick');const t=S.ticker||{};if(!t.active)return;const d=new Date().toISOString().slice(0,10);if((t.start&&d<t.start)||(t.end&&d>t.end))return;
const items=lns(t.items).map(l=>{const[a,u]=l.split('|').map(x=>x.trim()),h=hrefOf(u);return a?(h?'<span><a href="'+dE(h)+'"'+extA(h)+'>'+dE(a)+'</a></span>':'<span>'+dE(a)+'</span>'):''}).filter(Boolean);if(!items.length)return;
const make=fixed=>{const b=mk('div','tick tick-'+(['orange','red','white','blue'].includes(t.style)?t.style:'orange')+(fixed?' fixed':''));b.setAttribute('role','marquee');b.setAttribute('aria-label',t.label||'News');
const inner=items.join('');let rep=inner;while(rep.length<1400)rep+=inner;b.innerHTML='<div class="tl">'+(t.live!==false?'<b aria-hidden="true"></b>':'')+dE(t.label||'News')+'</div><div class="tv"><div class="tt">'+rep+rep+'</div></div>';
const sp=Math.min(10,Math.max(1,Number(t.speed)||5));requestAnimationFrame(()=>{const w=b.querySelector('.tt').scrollWidth/2;b.style.setProperty('--tdur',Math.max(8,w/(20+sp*14))+'s')});return b};
const pos=t.position||'bottom';if(pos==='bottom'||pos==='both'){document.body.append(make(true));document.body.classList.add('hastick')}
if(pos==='hero'||pos==='both'){const hero=document.querySelector('section.hero');if(hero)hero.after(make(false))}}
// ---- floating shapes in the top banner and the coloured sections
function renderDeco(){document.querySelectorAll('.deco').forEach(e=>e.remove());const st=S.style||{};if(st.deco===false||R0().dataset.motion==='off')return;
document.querySelectorAll('section.hero, main>[id^=v-]>section.dark, main>[id^=v-]>section.grey').forEach((s,i)=>{if(s.classList.contains('hvbg')&&i>3)return;const d=mk('div','deco');d.setAttribute('aria-hidden','true');const n=s.classList.contains('hero')?5:(i%2?3:2);for(let k=1;k<=n;k++){const e=document.createElement('i');e.className='d'+(s.classList.contains('hero')?k:((k+i)%5)+1);d.append(e)}if(!s.classList.contains('hero')&&i%2)d.style.transform='scaleX(-1)';s.prepend(d)})}
function R0(){return document.documentElement}
// ---- reveal effects: every heading, picture, card and paragraph enters with its own movement
let MO_IO=null;
function motionScan(){const R=R0();if(R.dataset.motion!=='lively'||!('IntersectionObserver' in window)||matchMedia('(prefers-reduced-motion:reduce)').matches){document.querySelectorAll('[data-mo]').forEach(e=>e.classList.add('in'));return}
if(!MO_IO)MO_IO=new IntersectionObserver(es=>es.forEach(x=>{if(x.isIntersecting){x.target.classList.add('in');MO_IO.unobserve(x.target)}}),{threshold:.12,rootMargin:'0px 0px -6% 0px'});
const pick=(e,v)=>{if(e.dataset.mo||e.closest('form,.dfm,#ucp,.popup,.tick,header,footer,.hero h1,[data-noedit] .ln,#trkr'))return;e.dataset.mo=v;const sib=e.parentElement?[...e.parentElement.children].filter(x=>x.dataset&&x.dataset.mo):[];e.style.setProperty('--d',Math.min(6,Math.max(0,sib.length-1))*0.09+'s');MO_IO.observe(e)};
document.querySelectorAll('main>[id^=v-] section:not(.hero)').forEach(sec=>{
 sec.querySelectorAll('h1,h2').forEach(e=>pick(e,'focus'));
 sec.querySelectorAll('.eyebrow').forEach(e=>pick(e,'pop'));
 sec.querySelectorAll('.vcard,.gk>div,.lcard,.ph>div,.dcard,.st article,.val,.ways a').forEach((e,i)=>pick(e,i%3===1?'flip':'pop'));
 sec.querySelectorAll('figure,.vstage,.gal img,.ban>img').forEach(e=>pick(e,'wipe'));
 sec.querySelectorAll('main img').forEach(e=>{if(!e.closest('figure,.vstage,.lcard,.gal,.mark,.ban'))pick(e,'wipe')});
 const two=sec.querySelector('.two');if(two)[...two.children].forEach((c,i)=>{if(!c.matches('[data-mo]')&&!c.querySelector('[data-mo=wipe]'))pick(c,i?'right':'left')});
 sec.querySelectorAll('p,blockquote,li,.cta,.line').forEach(e=>{if(!e.closest('[data-mo]'))pick(e,'rise')})});
// existing slide-in elements join the same system
document.querySelectorAll('.rv').forEach(e=>{if(!e.dataset.mo&&!e.closest('form,.hero')){e.dataset.mo=/^H[12]$/.test(e.tagName)?'focus':'rise';if(e.classList.contains('in'))e.classList.add('in');else MO_IO.observe(e)}})}
// small 3D tilt on cards as the pointer moves over them
(function(){if(matchMedia('(hover:none)').matches)return;let cur=null;addEventListener('pointermove',e=>{if(R0().dataset.motion!=='lively')return;const c=e.target.closest&&e.target.closest('.vcard,.lcard,.gk>div,.ph>div');if(cur&&cur!==c){cur.style.transform='';cur=null}if(!c||!c.classList.contains('in'))return;cur=c;const r=c.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;c.style.transform='perspective(700px) rotateY('+(x*8)+'deg) rotateX('+(-y*8)+'deg) translateY(-6px)'},{passive:true})})();
// slow drift of the floating shapes while scrolling
(function(){let raf=0;addEventListener('scroll',()=>{if(raf)return;raf=requestAnimationFrame(()=>{raf=0;if(R0().dataset.motion!=='lively')return;document.querySelectorAll('.deco').forEach(d=>{const r=d.parentElement.getBoundingClientRect();if(r.bottom<0||r.top>innerHeight)return;d.style.translate='0 '+(r.top*-.08).toFixed(1)+'px'})})},{passive:true})})();
function moShowVisible(){const h=innerHeight;document.querySelectorAll('[data-mo]:not(.in)').forEach(e=>{const r=e.getBoundingClientRect();if((r.width||r.height)&&r.top<h&&r.bottom>0)e.classList.add('in')})}
(function(){let t=0;addEventListener('scroll',()=>{if(t)return;t=setTimeout(()=>{t=0;moShowVisible()},250)},{passive:true});addEventListener('hashchange',()=>setTimeout(moShowVisible,700));setInterval(moShowVisible,1500)})();
function applyMotion(){renderHeroVideo();renderTicker();renderDeco();motionScan();try{applyEffects()}catch(e){console.error(e)}}
// shapes and movement also start when the website content has not loaded yet
if(document.readyState==='complete')setTimeout(()=>{try{renderDeco();motionScan();if(!FXS)applyEffects()}catch(_){}},300);else addEventListener('load',()=>setTimeout(()=>{try{if(!document.querySelector('.deco'))renderDeco();motionScan();if(!FXS)applyEffects()}catch(_){}},300));
// pause CSS animations in parts of the page that are off screen (the photo slider keeps its own timing)
(function(){if(!window.IntersectionObserver)return;const io=new IntersectionObserver(es=>es.forEach(e=>e.target.classList.toggle('ub-offs',!e.isIntersecting)),{rootMargin:'200px 0px'});
const watch=()=>document.querySelectorAll('main section:not(#hopes),footer').forEach(s=>{if(!s.dataset.ubo){s.dataset.ubo=1;io.observe(s)}});watch();addEventListener('hashchange',()=>setTimeout(watch,400));setTimeout(watch,3000)})();
