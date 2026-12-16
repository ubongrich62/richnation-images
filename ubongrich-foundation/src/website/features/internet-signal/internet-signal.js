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

