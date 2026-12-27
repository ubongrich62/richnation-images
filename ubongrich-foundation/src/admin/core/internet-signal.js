// ---------- internet signal: tells people when they are offline or the connection is slow (not a server problem)
(function(){if(window.netWhy)return;const slowConn=()=>{const c=navigator.connection;return !!(c&&(/(^|-)2g$/.test(c.effectiveType||'')||c.rtt>1500||(c.downlink&&c.downlink<0.3)))};
window.netWhy=()=>!navigator.onLine?'You are offline. Check your internet connection (Wi-Fi or mobile data).':slowConn()?'Your internet connection is slow right now. Please wait a little, or move to a place with a stronger signal.':'Your internet connection may be weak or unstable. Check your Wi-Fi or mobile data.';
const mk=()=>{let b=document.getElementById('netbar');if(!b&&document.body){b=document.createElement('div');b.id='netbar';b.setAttribute('role','status');b.setAttribute('aria-live','polite');document.body.append(b)}return b};let hide,kind='';
const show=(k,msg,auto)=>{const b=mk();if(!b)return;clearTimeout(hide);kind=k;b.className='on '+k;b.innerHTML='<span class="nb-sig" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="nb-t">'+msg+'</span><button type="button" aria-label="Close">&times;</button>';b.querySelector('button').onclick=()=>{b.className='';kind=''};if(auto)hide=setTimeout(()=>{b.className='';kind=''},auto)};
const clear=()=>{const b=document.getElementById('netbar');if(b&&kind){b.className='';kind=''}};
addEventListener('offline',()=>show('off','You are offline. Check your internet connection (Wi-Fi or mobile data).'));
addEventListener('online',()=>show('ok','You are back online.',3500));
let slowOn=false;const chk=()=>{if(!navigator.onLine)return;if(slowConn()){if(!slowOn){slowOn=true;show('slow','Your internet connection is slow. Pages may take longer to load.',9000)}}else if(slowOn){slowOn=false;show('ok','Your connection is better now.',3000)}};
if(navigator.connection&&navigator.connection.addEventListener)navigator.connection.addEventListener('change',chk);
const start=()=>{if(!navigator.onLine)show('off','You are offline. Check your internet connection (Wi-Fi or mobile data).');else chk()};if(document.body)start();else addEventListener('DOMContentLoaded',start);
const of=window.fetch;if(!of)return;let probing=false;
const probe=()=>{if(probing)return;probing=true;const ac=window.AbortController?new AbortController():null,t=setTimeout(()=>ac&&ac.abort(),7000);of.call(window,'/favicon.ico?net='+Date.now(),{cache:'no-store',signal:ac&&ac.signal}).then(()=>{if(kind==='weak')clear()},()=>show('weak','We cannot reach the internet right now. Check your connection, then try again.')).finally(()=>{clearTimeout(t);probing=false})};
window.fetch=function(){const a=arguments,sig=a[1]&&a[1].signal;let slowT=setTimeout(()=>{if(navigator.onLine&&!kind)show('slowreq','Your internet connection seems slow. Still working on it...')},9000);
return of.apply(this,a).then(r=>{clearTimeout(slowT);if(kind==='slowreq'||kind==='weak')clear();return r},e=>{clearTimeout(slowT);if(kind==='slowreq')clear();if(!(sig&&sig.aborted)&&!(e&&e.name==='AbortError')){if(!navigator.onLine)show('off','You are offline. Check your internet connection (Wi-Fi or mobile data).');else probe()}throw e})}})();

async function route(quiet){const k=VIEWS[location.hash.slice(1)]&&allowed(location.hash.slice(1))?location.hash.slice(1):'dashboard';document.querySelectorAll('#side a.nav').forEach(a=>a.classList.toggle('on',a.dataset.k===k));if(!quiet){$('#side').classList.remove('open');const sb=$('#side-bg');if(sb)sb.classList.remove('on')}$('#title').textContent=VIEWS[k][0];const m=$('#main');if(!quiet)m.innerHTML='<p class="mute">Loading...</p>';markSeen(k);const slow=setTimeout(()=>{if(/^Loading/.test(m.textContent.trim()))m.innerHTML='<div class="card slowbox"><h2>'+(navigator.onLine?'Still loading...':'You are offline')+'</h2><p>'+esc(window.netWhy?netWhy():'Check your internet connection.')+'</p><p class="mute">Your work is safe. This page tries again by itself when your connection comes back.</p><div class="row"><button class="btn" id="rtry">Try again now</button></div></div>',$('#rtry').onclick=()=>route();const back=()=>{removeEventListener('online',back);if($('#rtry'))route()};addEventListener('online',back)},20000);try{await VIEWS[k][1]()}catch(e){m.innerHTML='<div class="card"><h2>Something went wrong</h2><p>'+esc(e.code==='permission-denied'?'You do not have permission to see this. Ask the owner to check your role.':e.message)+'</p><div class="row"><button class="btn" onclick="location.reload()">Try again</button></div></div>'}finally{clearTimeout(slow)}}
addEventListener('hashchange',()=>{if(U)route()});
/* Background refresh: the open page is brought up to date only while the admin is NOT using it (no tap, typing,
   scrolling or reading for 2 minutes, nothing open or half-filled), and without the "Loading..." screen, so it never
   jumps under their fingers. The Refresh button still updates at once. */
let RFT=Date.now(),UIT=Date.now();['pointerdown','keydown','wheel','touchstart','input','scroll'].forEach(ev=>addEventListener(ev,()=>{UIT=Date.now()},{capture:true,passive:true}));
function busy(){const a=document.activeElement,m=$('#main');if(document.hidden||document.querySelector('.mdl,dialog[open],#upc,#side.open'))return true;
if(a&&a!==document.body&&(/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)||a.isContentEditable))return true;const sel=getSelection&&getSelection();if(sel&&String(sel).trim())return true;
if(!m||m.querySelector('details[open]'))return true;return [...m.querySelectorAll('input,textarea,select')].some(e=>e.type==='checkbox'||e.type==='radio'?e.checked!==e.defaultChecked:e.tagName==='SELECT'?[...e.options].some(o=>o.selected!==o.defaultSelected):e.value!==e.defaultValue)}
async function refreshView(auto){if(!U)return;if(auto&&busy())return;RFT=Date.now();DON=null;const y=scrollY;await route(!!auto);requestAnimationFrame(()=>scrollTo(0,y))}
document.addEventListener('click',e=>{if(e.target.closest('#rfr')){refreshView(false);toast('Updated.')}});
setInterval(()=>{const k=location.hash.slice(1)||'dashboard';if(['dashboard','donations','inkind','corporate','supporters','messages'].includes(k)&&Date.now()-RFT>=120000&&Date.now()-UIT>=120000)refreshView(true)},30000);
let AWAY=0;document.addEventListener('visibilitychange',()=>{if(document.hidden){AWAY=Date.now();return}if(AWAY&&Date.now()-AWAY>300000&&Date.now()-RFT>300000)refreshView(true);AWAY=0});
$('#menu').onclick=e=>{e.stopPropagation();$('#side').classList.toggle('open');$('#side-bg').classList.toggle('on',$('#side').classList.contains('open'))};
// phone menu: it closes when a page in it is tapped (also the page already open) or when anything outside it is tapped
const sideClose=()=>{$('#side').classList.remove('open');const b=$('#side-bg');if(b)b.classList.remove('on')};
$('#side').addEventListener('click',e=>{if(e.target.closest('a'))sideClose()});
// the shade sits right before the menu inside #app (which has its own layer), so it covers the page but never the menu
$('#side').insertAdjacentHTML('beforebegin','<div id="side-bg" aria-hidden="true"></div>');$('#side-bg').onclick=sideClose;
document.addEventListener('click',e=>{if($('#side').classList.contains('open')&&!e.target.closest('#side,#menu'))sideClose()},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape')sideClose()});$('#out').onclick=()=>secureSignOut('You have signed out.');
$('#thm').onclick=()=>{const t=document.documentElement.getAttribute('data-theme')==='dark'?'light':'dark';document.documentElement.setAttribute('data-theme',t);try{localStorage.setItem('ubong_theme',t)}catch(_){}};
