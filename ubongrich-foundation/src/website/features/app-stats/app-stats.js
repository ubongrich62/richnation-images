// App users count (Dec 2026). Only a phone or browser that installed the app or turned on notifications is counted.
// It keeps one random ID (no name, no email); the server adds the approximate city/country. Never sent from ?admin or ?edit.
(function(){
var ls=function(){try{return localStorage}catch(e){return null}}(),API=(window.UBONG_API_BASE||'').replace(/\/$/,''),A='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ',RE=/^[0-9A-Z]{22}$/;
if(/[?&](admin|edit)/.test(location.search))return;
var sa=function(){return matchMedia('(display-mode: standalone)').matches||navigator.standalone===true};
function newId(){var a=new Uint8Array(22),s='';crypto.getRandomValues(a);for(var i=0;i<22;i++)s+=A[a[i]%36];return s}
// the ID is also kept where the service worker can read it, so it can report when a notification arrives or is tapped
function mirror(id){try{if(window.caches)caches.open('ub-dev').then(function(c){return c.put('/__ub_dev',new Response(id))}).catch(function(){})}catch(_){}}
function devId(make){var id=ls&&ls.getItem('ub_dev');if(id&&RE.test(id))return id;if(!make)return '';id=newId();try{ls.setItem('ub_dev',id)}catch(_){}mirror(id);return id}
// if the service worker made the ID first (a notification arrived before the app was opened), use that one
function adopt(){try{if(!window.caches||(ls&&RE.test(ls.getItem('ub_dev')||'')))return Promise.resolve();return caches.open('ub-dev').then(function(c){return c.match('/__ub_dev')}).then(function(r){return r&&r.text()}).then(function(t){if(t&&RE.test(t)&&ls&&!RE.test(ls.getItem('ub_dev')||''))ls.setItem('ub_dev',t)}).catch(function(){})}catch(_){return Promise.resolve()}}
function perm(){try{return 'Notification' in window?Notification.permission:'none'}catch(_){return 'none'}}
function news(){try{return perm()==='granted'&&ls.getItem('ubong_news')==='on'}catch(_){return false}}
function counted(){try{return sa()||perm()==='granted'||ls.getItem('ubong_app')==='installed'||RE.test(ls.getItem('ub_dev')||'')}catch(_){return sa()}}
function plat(){var u=navigator.userAgent;return /android/i.test(u)?'android':/iphone|ipad|ipod/i.test(u)||(/macintosh/i.test(u)&&navigator.maxTouchPoints>1)?'ios':/windows|macintosh|linux|cros/i.test(u)?'desktop':'other'}
function ver(){var m=document.querySelector('meta[name="ub-build"]');return m?m.content:''}
var last=0;
function ping(o,i){if(!counted()&&!i)return;var id=devId(true),now=Date.now();if(!o&&!i&&now-last<60e3)return;last=now;
 var b=JSON.stringify({d:id,s:sa()?1:0,i:i?1:0,o:o?1:0,p:perm(),n:news()?1:0,pf:plat(),v:ver()});
 try{fetch(API+'/api/app/ping',{method:'POST',headers:{'content-type':'application/json'},body:b,keepalive:true}).catch(function(){})}catch(_){}}
window.ubDevId=function(){return devId(counted())};
window.ubAppPing=function(){last=0;ping(0,0)};
adopt().then(function(){var id=devId(false);if(id)mirror(id);setTimeout(function(){ping(1,0)},1500)});
addEventListener('appinstalled',function(){last=0;ping(0,1)});
document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible')ping(0,0)});
setInterval(function(){if(document.visibilityState==='visible')ping(0,0)},4*60e3);
})();
