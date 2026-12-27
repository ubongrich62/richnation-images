// ---- Daily Word (release 2026.12.27.1): today's Bible verse and word from the Foundation on the home page, a personal
// birthday and "time with us" message worked out on this phone, and an optional birthday (day and month only).
// The birthday stays on the phone; it is sent to us only when notifications are on, so we can send birthday wishes.
(function(){
var API=(window.UBONG_API_BASE||'').replace(/\/$/,''),ls=function(){try{return localStorage}catch(e){return null}}();
if(/[?&](admin|edit)/.test(location.search))return;
// scroll to the card with its top just under the header (the header stays on screen)
var goCard=function(){var c=document.getElementById('dwcard');if(!c||!c.offsetParent)return;
 // gap between the card's top and the header's bottom (in screen pixels); the site zooms on wide screens and people zoom the browser, so check after moving and correct
 var gap=function(){var h=document.getElementById('hd'),b=h?Math.max(0,h.getBoundingClientRect().bottom):0;return c.getBoundingClientRect().top-b-14},
 f=1,n=0,smooth=!matchMedia('(prefers-reduced-motion: reduce)').matches;
 (function step(){var g=gap();if(Math.abs(g)<4||n>3)return;n++;var y0=scrollY;scrollBy({top:g/f,behavior:smooth?'smooth':'auto'});
  setTimeout(function(){var moved=scrollY-y0,g2=gap();if(moved&&Math.abs(g-g2)>1)f=Math.max(.3,Math.min(4,(g-g2)/moved));step()},smooth?750:60)})()};
var get=function(k){try{return ls?ls.getItem(k):null}catch(_){return null}},set=function(k,v){try{if(ls)ls.setItem(k,v)}catch(_){}};
var E=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
var MON=['January','February','March','April','May','June','July','August','September','October','November','December'];
var ICB='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 21.5V5.5"/><path d="M12 7v6M9 10h6"/></svg>';
var ICH='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>';
var ICS='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>';
var ICK='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12v9H4v-9"/><path d="M2 7h20v5H2z"/><path d="M12 21V7"/><path d="M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>';
// the first day this phone used the website: kept for the "time with us" messages
// (only after "Accept all" in the cookie notice, or once notifications are on, like the other remembered items)
function first(){if(!get('ub_first')&&(get('ubong_consent')==='all'||get('ub_push_tok')))set('ub_first',String(Date.now()));return +get('ub_first')||0}
first();
var pad=function(n){return(n<10?'0':'')+n},today=new Date(),md=pad(today.getMonth()+1)+'-'+pad(today.getDate()),ymd=today.getFullYear()+'-'+md;
function mine(P){
 if(!P)return null;
 var cap=function(s){return s.charAt(0).toUpperCase()+s.slice(1)},wk=Math.floor(Date.UTC(today.getFullYear(),today.getMonth(),today.getDate())/6048e5);
 var pick=function(b,n){if(!b||!b.texts||!b.texts.length)return null;var f=function(s){return cap(String(s).replace(/\{name\}/g,'').replace(/\{n\}/g,n||''))};return{key:b.title,title:f(b.title).replace(/,\s*!/,'!').replace(/\s+!/,'!'),text:f(b.texts[wk%b.texts.length])}};
 var bd=get('ub_bday'),leap=function(y){return(y%4===0&&y%100!==0)||y%400===0};
 if(bd&&(bd===md||(bd==='02-29'&&md==='02-28'&&!leap(today.getFullYear()))))return pick(P.bday)&&Object.assign(pick(P.bday),{tag:'bd'+today.getFullYear()});
 if(!first())return null;var f=new Date(first()),fd=new Date(f.getFullYear(),f.getMonth(),f.getDate()),t0=new Date(today.getFullYear(),today.getMonth(),today.getDate()),days=Math.round((t0-fd)/864e5);
 if(days===7)return pick(P.week1)&&Object.assign(pick(P.week1),{tag:'w1'});
 if(days>20&&fd.getDate()===t0.getDate()){var mo=(t0.getFullYear()-fd.getFullYear())*12+t0.getMonth()-fd.getMonth();
  if(mo>=1&&mo<=11)return pick(P.months,mo===1?'one month':mo+' months')&&Object.assign(pick(P.months,mo===1?'one month':mo+' months'),{tag:'m'+mo});
  if(mo>=12&&mo%12===0){var y=mo/12;return pick(P.years,y===1?'one year':y+' years')&&Object.assign(pick(P.years,y===1?'one year':y+' years'),{tag:'y'+y})}}
 return null;
}
function bdForm(){
 var bd=get('ub_bday')||'',d=bd?+bd.slice(3):0,m=bd?+bd.slice(0,2):0,o='<option value="">Day</option>';
 for(var i=1;i<=31;i++)o+='<option value="'+i+'"'+(i===d?' selected':'')+'>'+i+'</option>';
 var mm='<option value="">Month</option>';MON.forEach(function(n,i){mm+='<option value="'+(i+1)+'"'+(i+1===m?' selected':'')+'>'+n+'</option>'});
 return '<form class="dw-bd" id="dwbd" novalidate><label for="dwbdd">Tell us your birthday and we will be the first to celebrate with you. Only the day and month, no year.</label><div class="dw-bdrow"><select id="dwbdd" aria-label="Day">'+o+'</select><select id="dwbdm" aria-label="Month">'+mm+'</select><button type="button" class="dw-btn dw-save" id="dwbds">Save</button>'+(bd?'<button type="button" class="dw-btn" id="dwbdx">Remove</button>':'')+'</div><p class="dw-note" id="dwbdn">It stays on this phone. If notifications are on, we also keep the day and month to send you birthday wishes.</p></form>';
}
function render(j){
 var sec=document.getElementById('dwhome'),card=document.getElementById('dwcard');if(!sec||!card)return;
 if(!j||!j.on||!j.word){sec.hidden=true;return}
 var w=j.word,me=mine(j.personal),shown=me&&get('ub_dw_'+me.tag);
 var dt=today.toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'});
 var forMe=function(){return '<div class="dw-for" role="status">'+(me.tag.indexOf('bd')===0?ICK:ICH)+'<b>'+E(me.title)+'</b><p>'+E(me.text)+'</p></div>'};
 card.innerHTML='<div class="dw-head"><span class="dw-ic">'+ICB+'</span><span class="dw-hd"><span class="dw-ey">Daily Word</span><span class="dw-date">'+E(dt)+'</span></span></div>'
  +(me&&(!shown||get('ub_dw_'+me.tag)===ymd)?forMe():'')
  +'<h2 class="dw-t">'+E(w.title)+'</h2><p class="dw-m">'+E(w.text)+'</p>'
  +(w.verse?'<figure class="dw-v"><span class="dw-q" aria-hidden="true">“</span><blockquote>'+E(w.verse.text)+'</blockquote><figcaption><b>'+E(w.verse.ref)+'</b><span>Good News Translation</span></figcaption></figure>':'')
  +'<div class="dw-foot"><button type="button" class="dw-btn" id="dwshare">'+ICS+'Share</button><button type="button" class="dw-btn" id="dwbdb" aria-expanded="false" aria-controls="dwbd">'+ICK+(get('ub_bday')?'My birthday':'Add my birthday')+'</button></div>'
  +bdForm()+'<p class="dw-cr">'+E(j.credit||'')+'</p>';
 sec.hidden=false;
 // a personal message shows for the whole of its day, then not again
 if(me&&!shown)setTimeout(function(){set('ub_dw_'+me.tag,ymd)},1500);
 document.getElementById('dwshare').onclick=function(){
  var t=w.title+'\n\n'+w.text+(w.verse?'\n\n“'+w.verse.text+'” '+w.verse.ref+' (GNT)':'')+'\n\nUbongRich Foundation',u=location.origin+'/?word=1';
  if(navigator.share)navigator.share({title:'Daily Word',text:t,url:u}).catch(function(){});
  else if(navigator.clipboard)navigator.clipboard.writeText(t+'\n'+u).then(function(){var b=document.getElementById('dwshare');b.lastChild.textContent='Copied';setTimeout(function(){b.lastChild.textContent='Share'},2000)}).catch(function(){});
 };
 var bb=document.getElementById('dwbdb'),box=document.getElementById('dwbd');box.onsubmit=function(e){e.preventDefault()};
 bb.onclick=function(){var on=!box.classList.contains('on');box.classList.toggle('on',on);bb.setAttribute('aria-expanded',on?'true':'false')};
 document.getElementById('dwbds').onclick=function(){
  var d=+document.getElementById('dwbdd').value,m=+document.getElementById('dwbdm').value,n=document.getElementById('dwbdn');
  var max=[31,29,31,30,31,30,31,31,30,31,30,31];
  if(!d||!m){n.textContent='Please choose the day and the month.';return}
  if(d>max[m-1]){n.textContent=MON[m-1]+' has only '+max[m-1]+' days. Please choose again.';return}
  set('ub_bday',pad(m)+'-'+pad(d));sync(true);render(j);
  var nn=document.getElementById('dwbdn');document.getElementById('dwbd').classList.add('on');if(nn)nn.textContent='Saved. We will celebrate with you on '+d+' '+MON[m-1]+'.';
 };
 var bx=document.getElementById('dwbdx');if(bx)bx.onclick=function(){try{ls.removeItem('ub_bday')}catch(_){}sync(true,true);render(j)};
 if(/[?&]word=1/.test(location.search)&&!render.done){render.done=1;setTimeout(goCard,600)}
}
// personal messages by notification: send the token, birthday and first day when one of them changes, or weekly
function sync(force,removed){
 var tok=get('ub_push_tok'),id=window.ubDevId&&window.ubDevId();if(!tok||!id)return;
 var bd=get('ub_bday')||'',sig=tok.slice(-24)+'|'+bd,last=+get('ub_dw_sync')||0;
 if(!force&&get('ub_dw_sig')===sig&&Date.now()-last<7*864e5)return;
 try{fetch(API+'/api/devotion/me',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({d:id,t:tok,b:removed?'':bd,f:first()||Date.now()}),keepalive:true}).then(function(r){if(r.ok){set('ub_dw_sig',sig);set('ub_dw_sync',String(Date.now()))}}).catch(function(){})}catch(_){}
}
// a small notice inside the website and app when a new word is ready (once per word), unless the card is on screen
function notice(j){
 if(!j||!j.on||!j.word||/[?&](mybooks|listen|news)=/.test(location.search)||/^#(donate|thanks|listen|verify|partner|track|community)/.test(location.hash))return;
 var key=j.word.date+'|'+j.word.title;if(get('ub_dw_seen')===key)return;
 var sec=document.getElementById('dwhome'),inView=function(){if(!sec||sec.hidden||!sec.offsetParent)return false;var r=sec.getBoundingClientRect();return r.top<innerHeight*.8&&r.bottom>innerHeight*.2};
 var tries=0;(function wait(){
  // wait for the opening screen, the cookie notice and any pop-up
  var busy=document.querySelector('#asp,#ckb,#ntc,#appc')||(typeof popOpen!=='undefined'&&popOpen);
  if(busy&&tries++<40){setTimeout(wait,1500);return}
  if(inView()){set('ub_dw_seen',key);return}
  var hd=document.getElementById('hd'),tt=hd?Math.max(0,hd.getBoundingClientRect().bottom):10;
  var d=document.createElement('div');d.className='dw-toast';d.setAttribute('role','status');d.style.setProperty('--dwtt',Math.round(tt)+'px');
  d.innerHTML='<span class="dw-ic">'+ICB+'</span><div><b>'+E(j.word.title)+'</b><small>'+E(j.word.verse?j.word.verse.ref+' · Daily Word':'Daily Word')+'</small></div><button type="button" class="dw-go">Read</button><button type="button" class="dw-x" aria-label="Close">×</button>';
  document.body.appendChild(d);requestAnimationFrame(function(){requestAnimationFrame(function(){d.classList.add('on')})});
  var close=function(){set('ub_dw_seen',key);d.classList.remove('on');setTimeout(function(){d.remove()},500)};
  d.querySelector('.dw-x').onclick=close;
  d.querySelector('.dw-go').onclick=function(){close();if(location.hash&&location.hash!=='#'&&location.hash!=='#home'){location.hash='';setTimeout(goCard,500)}else goCard()};
  setTimeout(function(){if(d.isConnected&&d.classList.contains('on')){d.classList.remove('on');setTimeout(function(){d.remove()},500)}},12000);
 })();
}
function load(first){fetch(API+'/api/devotion/today').then(function(r){return r.ok?r.json():null}).then(function(j){render(j);if(first!==false)setTimeout(function(){notice(j)},3500)}).catch(function(){})}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',load);else load();
setTimeout(function(){sync(false)},4000);
// a new word comes at set times: check again when the app comes back after an hour away
var away=0;document.addEventListener('visibilitychange',function(){if(document.visibilityState==='hidden')away=Date.now();else if(away&&Date.now()-away>36e5){today=new Date();md=pad(today.getMonth()+1)+'-'+pad(today.getDate());ymd=today.getFullYear()+'-'+md;load()}});
})();
