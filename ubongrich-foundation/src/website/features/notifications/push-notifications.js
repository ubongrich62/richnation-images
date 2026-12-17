/* Pop-up alerts on this phone (Firebase Cloud Messaging): a book buyer gets order updates, a chat visitor gets the team's replies. */
window.ubPush=async function(payload,msgEl,btn){
 const say=t=>{if(msgEl)msgEl.textContent=t};
 try{
  if(!('serviceWorker' in navigator)||!('Notification' in window)||!('PushManager' in window)){say(/iPhone|iPad|iPod/.test(navigator.userAgent)?'On iPhone: tap Share, then "Add to Home Screen". Open the site from your Home Screen and tap the bell again.':'This browser cannot show pop-up alerts. Please try Chrome.');return false}
  say('Please allow notifications when your phone asks.');
  const perm=await Notification.requestPermission();
  if(perm!=='granted'){say('Alerts are blocked for this site. Allow notifications in your browser settings, then try again.');return false}
  say('Switching on alerts...');
  const tok=await window.ubPushToken();
  const r=await fetch(API+'/api/push/subscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.assign({},payload,{token:tok}))});
  if(!r.ok)throw new Error('subscribe');
  try{if(payload.chatId)localStorage.setItem('ub_push_chat',payload.chatId);if(payload.updates)localStorage.setItem('ubong_news','on')}catch(_){}
  ubPushRemember(payload,tok);
  if(btn)btn.classList.add('on');
  say(payload.updates?'Done! Notifications are on for this phone.':payload.follow?'Done! You will get a pop-up on this phone when there is news about the people you helped.':payload.chatId?'Done! You will get a pop-up on this phone when we reply.':'Done! You will get a pop-up on this phone when your order moves.');return true
 }catch(e){say('Could not switch on alerts right now. Please try again.');return false}
};
/* This phone's notification address (a Firebase Cloud Messaging token). */
window.ubPushToken=async function(){
  const reg=await navigator.serviceWorker.register('/firebase-messaging-sw.js');await navigator.serviceWorker.ready;
  const B='https://www.gstatic.com/firebasejs/10.14.1/',[a,m]=await Promise.all([import(B+'firebase-app.js'),import(B+'firebase-messaging.js')]);
  const app=a.getApps().length?a.getApp():a.initializeApp(FIREBASE_CONFIG);
  let vk='';try{const r=await fetch(FIREBASE_CONFIG.databaseURL+'/site/push/vapidKey.json');if(r.ok)vk=(await r.json())||''}catch(_){}
  vk=typeof vk==='string'&&vk.length>40?vk:'BFSJXyIU1WAwsguORV4rNgQryShkrK2UMTxJsL2SZyRclo1VAoYe72MYgTPH_AQrm_taU7f6_A9-z2ECoTddPS0';
  const tok=await m.getToken(m.getMessaging(app),{vapidKey:vk,serviceWorkerRegistration:reg});
  if(!tok)throw new Error('no token');return tok
};
/* Stop the news notifications on this phone (chat and order alerts already switched on stay as they are). */
window.ubPushNewsOff=async function(msgEl){
 const say=t=>{if(msgEl)msgEl.textContent=t};
 try{say('Turning off...');const tok=await window.ubPushToken();const r=await fetch(API+'/api/push/subscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:tok,updates:false})});if(!r.ok)throw new Error('x');try{localStorage.setItem('ubong_news','off')}catch(_){}ubPushRemember({updates:false},tok);say('News notifications are off on this phone.');return true}
 catch(e){say('Could not turn them off right now. Please try again.');return false}
};
/* Keep alerts working for good. A phone's notification address can change (browser update, new app version,
   cleared data). Each time the site or app opens, the phone checks its address; if it changed, or once a week, it
   quietly signs up again for everything it had switched on (news, its chats, its book orders). No buttons, no stress. */
function ubPushSubs(){try{return JSON.parse(localStorage.getItem('ub_push_subs')||'[]')||[]}catch(_){return[]}}
function ubPushRemember(p,tok){try{const key=p.updates!==undefined?'news':p.follow?'follow:'+p.follow:p.chatId?'chat:'+p.chatId:'order:'+(p.reference||p.trackingNo||'');
 let L=ubPushSubs().filter(x=>x.k!==key);if(p.updates!==false){const q=Object.assign({},p);delete q.token;L.unshift({k:key,p:q})}
 localStorage.setItem('ub_push_subs',JSON.stringify(L.slice(0,12)));localStorage.setItem('ub_push_tok',tok);localStorage.setItem('ub_push_sync',String(Date.now()))}catch(_){}}
window.ubPushHeal=async function(){
 try{
  if(!('serviceWorker' in navigator)||!('Notification' in window)||!('PushManager' in window)||Notification.permission!=='granted')return;
  let L=ubPushSubs();
  if(!L.length){/* phones that switched alerts on before this update */
   if(localStorage.getItem('ubong_news')==='on')L.push({k:'news',p:{updates:true}});
   try{const c=JSON.parse(localStorage.getItem('ubong_chat')||'{}');if(c&&c.id&&c.tok&&localStorage.getItem('ub_push_chat')===c.id)L.push({k:'chat:'+c.id,p:{chatId:c.id,chatToken:c.tok}})}catch(_){}
  }
  if(!L.length)return;
  const tok=await window.ubPushToken(),old=localStorage.getItem('ub_push_tok'),last=+localStorage.getItem('ub_push_sync')||0;
  if(tok===old&&Date.now()-last<7*864e5)return;
  const keep=[];
  for(const x of L){try{const r=await fetch(API+'/api/push/subscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.assign({},x.p,{token:tok},old&&old!==tok&&x.k==='news'?{oldToken:old}:{}))});if(r.ok||r.status>=500||r.status===429)keep.push(x)}catch(_){keep.push(x)}}
  localStorage.setItem('ub_push_subs',JSON.stringify(keep));localStorage.setItem('ub_push_tok',tok);localStorage.setItem('ub_push_sync',String(Date.now()));
 }catch(_){}
};
if(!/[?&](admin|edit)/.test(location.search))addEventListener('load',()=>setTimeout(()=>{window.ubPushHeal()},6000));
