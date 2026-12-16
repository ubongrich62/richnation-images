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
  if(btn)btn.classList.add('on');
  say(payload.updates?'Done! Notifications are on for this phone.':payload.chatId?'Done! You will get a pop-up on this phone when we reply.':'Done! You will get a pop-up on this phone when your order moves.');return true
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
 try{say('Turning off...');const tok=await window.ubPushToken();const r=await fetch(API+'/api/push/subscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:tok,updates:false})});if(!r.ok)throw new Error('x');try{localStorage.setItem('ubong_news','off')}catch(_){}say('News notifications are off on this phone.');return true}
 catch(e){say('Could not turn them off right now. Please try again.');return false}
};
