/* Install the admin portal as an app (no Play Store needed). Android/Chrome: one tap. iPhone: Share > Add to Home Screen. */
(function(){var b=document.getElementById('inst'),ev=null,ios=/iPhone|iPad|iPod/.test(navigator.userAgent),app=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
if(!b||app)return;
addEventListener('beforeinstallprompt',function(e){e.preventDefault();ev=e;b.hidden=false});
addEventListener('appinstalled',function(){b.hidden=true;ev=null});
if(ios)b.hidden=false;
b.onclick=function(){if(ev){ev.prompt();ev.userChoice.then(function(){ev=null;b.hidden=true});return}
alert(ios?'To install on iPhone or iPad:\n1. Open this page in Safari.\n2. Tap the Share button.\n3. Tap "Add to Home Screen".\nThen open UR Admin from your Home Screen and switch on Alerts to get pop-up notifications.':'To install: open the browser menu (three dots) and tap "Install app" or "Add to Home screen".')};
/* the same background helper that shows notifications must be active for the installed app */
if('serviceWorker' in navigator)navigator.serviceWorker.register('/firebase-messaging-sw.js').catch(function(){});
})();
