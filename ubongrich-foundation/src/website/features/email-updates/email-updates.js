/* Email updates: sign-up from the footer and the forms (window.ubNewsSub), and the small window opened by links in our
   emails: ?news=confirm | prefs | unsub | reply | thanks. Someone arriving from an email link (?ubn=) is marked "on the
   site now" for the team, for this visit only (sessionStorage, nothing kept after the tab closes). */
(function(){
const API=(window.UBONG_API_BASE||'').replace(/\/$/,''),E=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const post=(p,b)=>fetch(API+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(async r=>{const j=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(j.error||'Something went wrong. Please try again.');e.status=r.status;throw e}return j});
const lang=()=>document.documentElement.lang||'en';
window.ubNewsSub=o=>post('/api/news/subscribe',Object.assign({},o,{lang:lang()})).catch(()=>{});
// footer sign-up
function footer(){const f=document.getElementById('nlff');if(!f||f._on)return;f._on=1;const m=document.getElementById('nlfm');
f.onsubmit=async e=>{e.preventDefault();const em=f.elements.email.value.trim();m.textContent='';
if(!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(em)){m.textContent='Please enter a valid email address.';f.elements.email.focus();return}
const b=f.querySelector('button');b.disabled=true;m.textContent='Signing you up...';
try{const j=await post('/api/news/subscribe',{email:em,source:'footer',website:f.elements.website.value,lang:lang()});m.textContent=j.status==='active'?'You are already getting our updates. Thank you!':j.status==='email_failed'?'Thank you! We saved your email, but our confirmation email could not be sent just now. Please try again later, or write to info@ubongrichfoundation.com.':'Almost done! Please check your inbox and press the button in our email to confirm. If you do not see it, look in Promotions or Spam and move it to your main inbox.';f.reset()}
catch(x){m.textContent=x.message}b.disabled=false}}
// the window
let W=null;const close=()=>{if(W){W.remove();W=null}const u=new URL(location.href);['news','s','k','c','v'].forEach(x=>u.searchParams.delete(x));history.replaceState(null,'',u.pathname+(u.search||'')+u.hash);document.removeEventListener('keydown',esc)};
const esc=e=>{if(e.key==='Escape')close()};
function win(html){if(!W){W=document.createElement('div');W.id='nlw';W.setAttribute('role','dialog');W.setAttribute('aria-modal','true');W.setAttribute('aria-labelledby','nlwh');W.innerHTML='<div class="nlbox"><div class="nlhd">UBONGRICH <span>FOUNDATION</span></div><button type="button" class="nlx" aria-label="Close">&times;</button><div class="nlbd"></div></div>';document.body.appendChild(W);W.querySelector('.nlx').onclick=close;W.onclick=e=>{if(e.target===W)close()};document.addEventListener('keydown',esc)}
const bd=W.querySelector('.nlbd');bd.innerHTML=html;const h=bd.querySelector('h2');if(h){h.id='nlwh';h.tabIndex=-1;h.focus()}return bd}
const msgP='<p class="nlmsg" aria-live="polite"></p>';
function topicsForm(d,intro,saveTxt){const bd=win('<h2>'+intro+'</h2><p>Choose what you would like to hear about'+(d.email?' at <b>'+E(d.email)+'</b>':'')+':</p><form>'+d.allTopics.map(t=>'<label class="nlt"><input type="checkbox" value="'+E(t[0])+'"'+(d.topics.includes(t[0])?' checked':'')+'> '+E(t[1])+'</label>').join('')+'<label for="nlnm" style="display:block;margin:12px 0 4px;font-weight:600">Your first name (optional, so we can greet you)</label><input type="text" id="nlnm" maxlength="100" value="'+E(d.name)+'" autocomplete="given-name"><div class="nlrow"><button class="btn" type="submit">'+saveTxt+'</button><button type="button" class="lnk" id="nlun">Unsubscribe from all emails</button></div>'+msgP+'</form>');
const f=bd.querySelector('form'),m=bd.querySelector('.nlmsg');bd.querySelector('#nlun').onclick=()=>unsubView();
f.onsubmit=async e=>{e.preventDefault();const tp=[...f.querySelectorAll('input[type=checkbox]:checked')].map(x=>x.value);m.className='nlmsg';if(!tp.length){m.className='nlmsg err';m.textContent='Please choose at least one, or press Unsubscribe.';return}
const b=f.querySelector('button');b.disabled=true;try{await post('/api/news/prefs',{s:P.s,k:P.k,save:true,topics:tp,name:f.querySelector('#nlnm').value});m.textContent='Saved. Thank you!'}catch(x){m.className='nlmsg err';m.textContent=x.message}b.disabled=false}}
function unsubView(){const bd=win('<h2>Stop our emails?</h2><p>We are sorry to see you go. Could you tell us why? (optional)</p><form>'+[['too_many','Too many emails'],['not_relevant','Not interesting to me'],['never_asked','I never asked for these'],['other','Another reason']].map(r=>'<label class="nlt"><input type="radio" name="why" value="'+r[0]+'"> '+r[1]+'</label>').join('')+'<div class="nlrow"><button class="btn" type="submit">Unsubscribe</button><button type="button" class="lnk" id="nlkeep">Keep getting updates</button></div>'+msgP+'</form>');
const f=bd.querySelector('form'),m=bd.querySelector('.nlmsg');bd.querySelector('#nlkeep').onclick=close;
f.onsubmit=async e=>{e.preventDefault();const w=f.querySelector('input[name=why]:checked');const b=f.querySelector('button');b.disabled=true;
try{const j=await post('/api/news/unsubscribe',{s:P.s,k:P.k,why:w?w.value:''});const b2=win('<h2>You are unsubscribed</h2><p>We will not send any more updates to '+E(j.email||'you')+'. Emails about your own donations or orders still arrive.</p><p>Changed your mind?</p><div class="nlrow"><button class="btn" type="button" id="nlre">Sign me up again</button></div>'+msgP);
b2.querySelector('#nlre').onclick=async()=>{try{const d=await post('/api/news/prefs',{s:P.s,k:P.k});d.topics=d.allTopics.map(t=>t[0]);await post('/api/news/prefs',{s:P.s,k:P.k,save:true,topics:d.topics});topicsForm(d,'Welcome back!','Save my choices')}catch(x){b2.querySelector('.nlmsg').textContent=x.message}}}
catch(x){m.className='nlmsg err';m.textContent=x.message;b.disabled=false}}}
function replyView(title,lead){const bd=win('<h2>'+title+'</h2><p>'+lead+'</p><form><label for="nlrt" class="vh" style="position:absolute;left:-9999px">Your message</label><textarea id="nlrt" rows="5" maxlength="3000" placeholder="Write your message here"></textarea><div class="nlrow"><button class="btn" type="submit">Send to the team</button></div>'+msgP+'</form>');
const f=bd.querySelector('form'),m=bd.querySelector('.nlmsg');f.onsubmit=async e=>{e.preventDefault();const t=f.querySelector('textarea').value.trim();m.className='nlmsg';if(t.length<2){m.className='nlmsg err';m.textContent='Please write your message.';return}
const b=f.querySelector('button');b.disabled=true;try{await post('/api/news/reply',{c:P.c,s:P.s,k:P.k,text:t});win('<h2>Thank you!</h2><p>Your message has reached the UbongRich Foundation team. We read every message, and we will reply by email if you asked a question.</p>')}catch(x){m.className='nlmsg err';m.textContent=x.message;b.disabled=false}}}
const P={};
async function open(){const q=new URLSearchParams(location.search),v=q.get('news');if(!v)return;['s','k','c','v'].forEach(x=>P[x]=q.get(x)||'');
const ok=/^[0-9A-Z]{12}$/.test(P.s)&&/^[0-9a-f]{16}$/.test(P.k),okC=ok&&/^c[0-9A-Z]{10}$/.test(P.c);
const sample='<p>This link only works in a real email from us. (You may be looking at a test email.)</p>';
if(v==='confirm'){if(!ok){win('<h2>Confirm your email</h2>'+sample);return}win('<h2>One moment...</h2><p>Confirming your email address.</p>');
try{const d=await post('/api/news/confirm',{s:P.s,k:P.k});topicsForm(d,d.already?'You are already signed up':'You are in. Thank you'+(d.name?', '+E(d.name.split(' ')[0]):'')+'!','Save my choices');const b=W.querySelector('.nlbd p');if(b&&!d.already)b.insertAdjacentHTML('beforebegin','<p>Your email is confirmed and a welcome email is on its way.</p>')}
catch(x){win('<h2>We could not confirm this link</h2><p>'+E(x.message)+'</p><p>You can sign up again at the bottom of any page.</p>')}return}
if(v==='prefs'){if(!ok){win('<h2>Your email choices</h2>'+sample);return}try{const d=await post('/api/news/prefs',{s:P.s,k:P.k});topicsForm(d,d.status==='active'?'Your email choices':'Get our updates again','Save my choices')}catch(x){win('<h2>Your email choices</h2><p>'+E(x.message)+'</p>')}return}
if(v==='unsub'){if(!ok){win('<h2>Unsubscribe</h2>'+sample);return}unsubView();return}
if(v==='reply'){if(!okC){win('<h2>Write back to us</h2>'+sample);return}replyView('Write back to us','We would love to hear from you: your thoughts, a question, or how you would like to help.');return}
if(v==='thanks'){const t={love:['Thank you!','We are so glad you enjoyed this update.'],more:['Thank you!','We will share more about this soon.'],meh:['Thank you for telling us','We will try to send things that matter more to you.']}[P.v]||['Thank you!','Your answer has been saved.'];
if(okC)replyView(t[0],t[1]+' Would you like to tell us more? (optional)');else win('<h2>'+t[0]+'</h2><p>'+t[1]+'</p>')}}
// people who came from one of our emails: "on the site now", this visit only
function seenLoop(){let v='';try{const q=new URLSearchParams(location.search),u=q.get('ubn');if(u&&/^[0-9A-Z]{12}\.[0-9a-f]{16}$/.test(u)){sessionStorage.setItem('ub_nv',u);const x=new URL(location.href);x.searchParams.delete('ubn');history.replaceState(null,'',x.pathname+(x.search||'')+x.hash)}v=sessionStorage.getItem('ub_nv')||''}catch(_){}
if(!v||/[?&](admin|edit)\b/.test(location.search))return;const [s,k]=v.split('.');const ping=()=>{if(document.visibilityState==='visible')post('/api/news/seen',{s,k}).catch(()=>{})};ping();setInterval(ping,4*60e3);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')ping()})}
const start=()=>{footer();open();seenLoop()};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
