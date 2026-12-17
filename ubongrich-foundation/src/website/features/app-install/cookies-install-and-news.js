(function(){
var KEY='ubong_consent',ls=function(){try{return localStorage}catch(e){return null}}(),standalone=function(){return matchMedia('(display-mode: standalone)').matches||navigator.standalone===true};
function chosen(){return ls&&ls.getItem(KEY)}
function cookieBar(){if(document.getElementById('ckb'))return;var d=document.createElement('div');d.id='ckb';d.setAttribute('role','dialog');d.setAttribute('aria-label','Cookie choices');
d.innerHTML='<h3><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#F58220" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9 4 4 0 0 1-5-4 4 4 0 0 1-4-5z"/><path d="M8.5 11.5v.01M12 16v.01M15.5 13.5v.01M8 15.5v.01"/></svg>We value your privacy</h3><p>We use a few cookies to keep this site working and remember your choices. With your permission we also count returning visitors. We never use advertising cookies. <a href="#cookies">Cookie Policy</a></p><div class="row"><button type="button" class="pri" data-c="all">Accept all</button><button type="button" data-c="essential">Essential only</button></div>';
d.addEventListener('click',function(e){var b=e.target.closest('[data-c]');if(b){try{ls.setItem(KEY,b.dataset.c);ls.setItem(KEY+'_at',new Date().toISOString().slice(0,10));if(b.dataset.c!=='all'){ls.removeItem('ubong_vid');ls.removeItem('ubong_day')}}catch(_){}d.remove();setTimeout(appOffer,1500);if(standalone())setTimeout(newsOffer,2500);else newsLater()}});
document.body.appendChild(d)}
function openSettings(e){if(e)e.preventDefault();var b=document.getElementById('ckb');if(b)b.remove();cookieBar();location.hash='#cookies'}
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('#ckset,.ckset2');if(a)openSettings(e)});
// ---- install as an app (Android/Chrome gets a real prompt; iPhone gets simple steps)
var deferred=null,isIOS=/iphone|ipad|ipod/i.test(navigator.userAgent)&&!window.MSStream,iosSafari=isIOS&&/safari/i.test(navigator.userAgent)&&!/crios|fxios|edgios/i.test(navigator.userAgent);
addEventListener('beforeinstallprompt',function(e){e.preventDefault();deferred=e;var li=document.getElementById('appli');if(li)li.hidden=false;setTimeout(appOffer,20000)});
addEventListener('appinstalled',function(){deferred=null;var c=document.getElementById('appc');if(c)c.remove();var li=document.getElementById('appli');if(li)li.hidden=true;try{ls.setItem('ubong_app','installed')}catch(_){}setTimeout(newsOffer,2000)});
if(iosSafari&&!standalone()){var li0=document.getElementById('appli');if(li0)li0.hidden=false}
function install(){if(deferred){deferred.prompt();deferred.userChoice.then(function(){deferred=null;var c=document.getElementById('appc');if(c)c.remove()})}else if(iosSafari){showCard(true)}}
document.addEventListener('click',function(e){if(e.target.closest&&e.target.closest('#appget')){e.preventDefault();install()}});
function showCard(ios){if(document.getElementById('appc')||document.getElementById('ckb'))return;var c=document.createElement('div');c.id='appc';c.setAttribute('role','dialog');c.setAttribute('aria-label','Get our app');
c.innerHTML='<div class="top"><img class="ic" src="/img/app-icon-192-df8ede50.png" alt=""><div><h3>Get the UbongRich app</h3><p>'+(ios?'Tap the <b>Share</b> button at the bottom of Safari, then <b>Add to Home Screen</b>.':'Install it free on your phone. Opens fast, works like an app, no app store needed.')+'</p></div></div><div class="row">'+(ios?'<button type="button" class="pri" data-a="x">Got it</button>':'<button type="button" class="pri" data-a="i">Install app</button><button type="button" data-a="x">Not now</button>')+'</div>';
c.addEventListener('click',function(e){var b=e.target.closest('[data-a]');if(!b)return;if(b.dataset.a==='i')install();else{try{ls.setItem('ubong_app_no',String(Date.now()))}catch(_){}c.remove()}});document.body.appendChild(c)}
function appOffer(){if(standalone()||!chosen()||document.getElementById('ckb'))return;var no=0;try{no=+ls.getItem('ubong_app_no')||0;if(ls.getItem('ubong_app')==='installed')return}catch(_){}if(Date.now()-no<30*864e5)return;if(/[?&](admin|edit)/.test(location.search))return;
if(deferred)showCard(false);else if(iosSafari&&matchMedia('(max-width:820px)').matches)showCard(true)}
// ---- notifications: the app asks once (and again after 14 days if "Not now"); the footer link opens the same card
var canPush=('Notification' in window)&&('serviceWorker' in navigator)&&('PushManager' in window);
function newsOn(){try{return ls.getItem('ubong_news')==='on'&&Notification.permission==='granted'}catch(_){return false}}
function busy(){return document.getElementById('ckb')||document.getElementById('asp')||document.getElementById('appc')||document.getElementById('ntc')||[].some.call(document.querySelectorAll('.popov'),function(e){return !e.hidden&&getComputedStyle(e).display!=='none'})}
function newsCard(){var old=document.getElementById('ntc');if(old)old.remove();var on=newsOn(),blocked=canPush&&Notification.permission==='denied';
var c=document.createElement('div');c.id='ntc';c.setAttribute('role','dialog');c.setAttribute('aria-label','Notifications');
var bell='<span class="ntbell" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg></span>';
var txt=!canPush?(isIOS?'On iPhone, notifications work in the app. Tap <b>Share</b>, then <b>Add to Home Screen</b>. Open the app from your Home Screen and turn them on there.':'This browser cannot show notifications. Please try Chrome.')
 :blocked?'Notifications are blocked for this app. Open your phone <b>Settings</b>, find <b>UbongRich</b> (or your browser), allow notifications, then come back here.'
 :on?'This phone gets our news, replies to your chat and updates on your book order.':'Get a message on this phone when we reply to your chat, when your book order moves, and when we share news about outreaches and events.';
var btns=!canPush||blocked?'<button type="button" class="pri" data-n="x">OK</button>':on?'<button type="button" class="pri" data-n="x">Keep them on</button><button type="button" data-n="off">Turn off</button>':'<button type="button" class="pri" data-n="on">Turn on</button><button type="button" data-n="later">Not now</button>';
c.innerHTML='<div class="top">'+bell+'<div><h3>'+(on?'Notifications are on':'Stay in the loop')+'</h3><p>'+txt+'</p></div></div><p class="ntm" aria-live="polite"></p><div class="row">'+btns+'</div>';
c.addEventListener('click',function(e){var b=e.target.closest('[data-n]');if(!b)return;var a=b.dataset.n,m=c.querySelector('.ntm');
 if(a==='on'){b.disabled=true;var p={updates:true};try{var cs=JSON.parse(ls.getItem('ubong_chat')||'{}');if(cs&&cs.id&&cs.tok){p.chatId=cs.id;p.chatToken=cs.tok}}catch(_){}
  window.ubPush(p,m).then(function(ok){b.disabled=false;if(window.ubAppPing)window.ubAppPing();if(ok){c.querySelector('h3').textContent='Notifications are on';c.querySelector('.row').innerHTML='<button type="button" class="pri" data-n="x">Done</button>';setTimeout(function(){if(c.isConnected)c.remove()},3500)}})}
 else if(a==='off'){b.disabled=true;window.ubPushNewsOff(m).then(function(ok){b.disabled=false;if(window.ubAppPing)window.ubAppPing();if(ok)setTimeout(function(){if(c.isConnected)c.remove()},2500)})}
 else{if(a==='later'){try{ls.setItem('ubong_news_no',String(Date.now()))}catch(_){}}c.remove()}});
document.body.appendChild(c)}
function newsOffer(){if(!canPush||!chosen()||newsOn()||/[?&](admin|edit)/.test(location.search))return;try{if(Notification.permission==='denied')return;if(Date.now()-(+ls.getItem('ubong_news_no')||0)<14*864e5)return;if(ls.getItem('ubong_news')==='off')return}catch(_){return}
 if(busy()){setTimeout(newsOffer,4000);return}newsCard()}
// in the phone or computer browser (not only in the app) the card waits until the visitor has looked around a little
function newsLater(){setTimeout(newsOffer,standalone()?5000:25000)}
document.addEventListener('click',function(e){if(e.target.closest&&e.target.closest('#ntset')){e.preventDefault();newsCard()}});
(function(){var li=document.getElementById('ntli');if(li&&(canPush||isIOS))li.hidden=false})();
function start(){if(/[?&](admin|edit)/.test(location.search))return;if(!chosen())setTimeout(cookieBar,standalone()?2600:1200);else{if(iosSafari)setTimeout(appOffer,25000);newsLater()}}
window.ubAppInstall=function(){if(deferred||iosSafari){install();return true}return false};window.ubNewsCard=newsCard;
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
// the app needs the site's service worker (the same file that delivers pop-up alerts)
if('serviceWorker' in navigator)addEventListener('load',function(){setTimeout(function(){navigator.serviceWorker.getRegistration('/').then(function(r){if(!r)navigator.serviceWorker.register('/firebase-messaging-sw.js').catch(function(){})}).catch(function(){})},3000)});
})()
