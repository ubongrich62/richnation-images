// ================= Live chat (visitors message the foundation; staff reply from the admin portal). Looks and moves like a messenger app.
(function(){
const API=(window.UBONG_API_BASE||'').replace(/\/$/,''),KEY='ubong_chat';
const cfg=()=>((typeof S!=='undefined'&&S&&S.chat)||{});
const phone=()=>((typeof S!=='undefined'&&S&&S.settings&&S.settings.phone)||'+2348132890774');
const e=t=>String(t==null?'':t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const link=t=>e(t).replace(/\n/g,'<br>');
let st={};try{st=JSON.parse(localStorage.getItem(KEY)||'{}')||{}}catch(_){}
const saveSt=()=>{try{localStorage.setItem(KEY,JSON.stringify(st))}catch(_){}};
const css=document.createElement('style');css.textContent=`
#ucb{position:fixed;right:18px;bottom:18px;z-index:180;width:62px;height:62px;border-radius:50%;border:0;background:linear-gradient(135deg,#ffa24d,var(--o) 55%,#e0590b);color:#fff;box-shadow:0 10px 28px rgba(245,130,32,.5);cursor:pointer;display:grid;place-items:center;transition:transform .3s cubic-bezier(.2,.8,.2,1);animation:ucIn .7s 1s cubic-bezier(.2,.8,.2,1) both}
#ucb::before{content:"";position:absolute;inset:0;border-radius:50%;border:2px solid var(--o);animation:ucRing 2.6s 2s infinite}
#ucb:hover{transform:scale(1.1) rotate(-8deg)}#ucb svg{width:30px;height:30px;transition:transform .3s}#ucb.open svg{transform:rotate(90deg) scale(.9)}
#ucb i{position:absolute;top:-2px;right:-2px;min-width:22px;height:22px;border-radius:11px;background:#e53935;color:#fff;font:700 12px/22px sans-serif;font-style:normal;text-align:center;padding:0 6px;border:2px solid #fff;animation:ucBounce 1s infinite alternate}
#uctip{position:fixed;right:90px;bottom:30px;z-index:179;background:#fff;color:#111;padding:10px 14px;border-radius:18px 18px 4px 18px;box-shadow:0 10px 30px rgba(0,0,0,.25);font:600 .9rem Manrope,sans-serif;max-width:220px;animation:ucTip .5s cubic-bezier(.2,.8,.2,1) both;cursor:pointer}
#uctip b{color:var(--o)}body.hastick #uctip{bottom:72px}
#ucp{position:fixed;right:18px;bottom:94px;z-index:181;width:min(380px,calc(100vw - 24px));height:min(600px,calc(100vh - 120px));background:#fff;color:#111;border-radius:22px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.45);display:flex;flex-direction:column;font:400 .95rem Manrope,system-ui,sans-serif;transform-origin:bottom right;animation:ucOpen .38s cubic-bezier(.2,.9,.25,1.15)}
#ucp[hidden]{display:none}
#ucp header{position:static;display:flex;align-items:center;gap:12px;padding:12px 14px;background:linear-gradient(135deg,#1c1c1c,#2b2b2b);color:#fff;box-shadow:0 2px 10px rgba(0,0,0,.25);z-index:2;border:0}
#ucp .av{width:42px;height:42px;border-radius:50%;background:linear-gradient(135deg,#ffb066,var(--o));display:grid;place-items:center;font-weight:800;color:#111;position:relative;flex:none;font-size:1.1rem}
#ucp .av::after{content:"";position:absolute;right:0;bottom:1px;width:11px;height:11px;border-radius:50%;background:var(--o);border:2px solid #222}
#ucp header b{flex:1;font-size:1rem;line-height:1.2}#ucp header small{display:block;font-weight:500;color:#ffb066;font-size:.78rem}
#ucp header button{background:rgba(255,255,255,.1);border:0;color:#fff;width:34px;height:34px;border-radius:50%;font-size:1.3rem;cursor:pointer;line-height:1;transition:background .2s,transform .2s}#ucp header button:hover{background:rgba(255,255,255,.25);transform:rotate(90deg)}#ucp header #ucbell{font-size:1rem}#ucp header #ucbell:hover{transform:none;background:var(--o)}#ucp header #ucbell.on{background:var(--o)}
#ucm{flex:1;overflow:auto;padding:14px 12px;display:flex;flex-direction:column;gap:4px;background-color:#e7dfd4;background-image:radial-gradient(rgba(245,130,32,.14) 1.5px,transparent 1.6px),radial-gradient(rgba(0,0,0,.05) 1.2px,transparent 1.3px);background-size:22px 22px,14px 14px;background-position:0 0,7px 7px;scroll-behavior:smooth}
.ucday{align-self:center;background:rgba(0,0,0,.28);color:#fff;font-size:.72rem;font-weight:700;padding:3px 10px;border-radius:999px;margin:6px 0}
.ucq{position:relative;max-width:82%;padding:7px 10px 6px;line-height:1.4;word-wrap:break-word;border-radius:16px;box-shadow:0 1px 1.5px rgba(0,0,0,.18);animation:ucMsg .35s cubic-bezier(.2,.9,.3,1.2) both;margin-top:4px}
.ucq.bot,.ucq.admin{align-self:flex-start;background:#fff;color:#111;border-bottom-left-radius:4px}
.ucq.visitor{align-self:flex-end;background:#ffe3c4;color:#111;border-bottom-right-radius:4px;animation-name:ucMsgR}
.ucq.bot::before,.ucq.admin::before{content:"";position:absolute;left:-7px;bottom:0;width:12px;height:14px;background:inherit;clip-path:polygon(100% 0,100% 100%,0 100%);}
.ucq.visitor::before{content:"";position:absolute;right:-7px;bottom:0;width:12px;height:14px;background:inherit;clip-path:polygon(0 0,100% 100%,0 100%)}
.ucq .who{display:block;font-size:.76rem;font-weight:800;color:var(--o);margin-bottom:1px}
.ucq .tm{float:right;font-size:.68rem;color:#8a8a8a;margin:6px 0 -2px 10px;white-space:nowrap}.ucq.visitor .tm{color:#9a4a08}
.ucq a{color:#b85a0a;font-weight:700}
.uctyp{align-self:flex-start;background:#fff;border-radius:16px 16px 16px 4px;padding:10px 14px;display:flex;gap:4px;box-shadow:0 1px 1.5px rgba(0,0,0,.18);margin-top:4px;animation:ucMsg .3s both}
.uctyp span{width:7px;height:7px;border-radius:50%;background:#9aa0a6;animation:ucDot 1.2s infinite}.uctyp span:nth-child(2){animation-delay:.15s}.uctyp span:nth-child(3){animation-delay:.3s}
#ucc{display:flex;gap:6px;padding:8px 10px;overflow-x:auto;background:#f4f1ec;scrollbar-width:none;flex:none}#ucc::-webkit-scrollbar{display:none}
#ucp .ucfq{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
#ucp .ucfq button{background:#fff;border:1.5px solid var(--o);color:#111;padding:6px 11px;font:600 .78rem Manrope,sans-serif;cursor:pointer;border-radius:999px;text-align:left}
#ucp .ucfq button:hover,#ucp .ucfq button:focus-visible{background:var(--o)}
#ucp header #ucbell{display:grid;place-items:center}#ucp header #ucbell .ucbellic{width:19px;height:19px}
#ucp .ucic{vertical-align:-4px;margin-right:6px;color:var(--uc-acc,#F58220);flex:none}#ucp button:hover .ucic,#ucp button:focus-visible .ucic{color:inherit}
#ucp .ucq small{display:block;margin-top:6px;color:#777;font-size:.72rem}

#ucc button{flex:none;background:#fff;border:1.5px solid var(--o);color:#111;padding:7px 12px;font:600 .8rem Manrope,sans-serif;cursor:pointer;border-radius:999px;transition:transform .2s,background .2s;animation:ucMsg .4s both}
#ucc button:hover{background:var(--o);transform:translateY(-2px)}
#ucf{background:#fff;padding:8px 10px 10px;display:grid;gap:6px;border-top:1px solid #eee;flex:none}
#ucf .who2{display:grid;grid-template-columns:1fr 1fr;gap:6px}
#ucf input,#ucf textarea{width:100%;font:inherit;padding:9px 14px;border:1.5px solid #e3e3e3;background:#f7f7f7;color:#111;border-radius:999px;outline:0;transition:border-color .2s,background .2s}
#ucf input:focus,#ucf textarea:focus{border-color:var(--o);background:#fff}
#ucf .row{display:flex;gap:8px;align-items:flex-end}#ucf textarea{resize:none;height:44px;max-height:110px;border-radius:22px;padding-top:11px}
#ucf .snd{flex:none;width:44px;height:44px;border-radius:50%;border:0;background:linear-gradient(135deg,#ffa24d,var(--o));color:#fff;display:grid;place-items:center;cursor:pointer;transition:transform .2s;box-shadow:0 4px 12px rgba(245,130,32,.45)}
#ucf .snd:hover{transform:scale(1.08) rotate(-12deg)}#ucf .snd:disabled{opacity:.5}#ucf .snd svg{width:20px;height:20px;margin-left:2px}
#ucs{font-size:.72rem;color:#888;text-align:center}
@keyframes ucIn{from{transform:scale(0) rotate(-90deg)}}
@keyframes ucRing{0%{transform:scale(1);opacity:.8}80%,100%{transform:scale(1.6);opacity:0}}
@keyframes ucBounce{to{transform:translateY(-3px)}}
@keyframes ucTip{from{opacity:0;transform:translateX(20px) scale(.8)}}
@keyframes ucOpen{from{opacity:0;transform:scale(.4) translateY(40px);border-radius:50%}}
@keyframes ucMsg{from{opacity:0;transform:translateX(-14px) scale(.9)}}
@keyframes ucMsgR{from{opacity:0;transform:translateX(14px) scale(.9)}}
@keyframes ucDot{0%,60%,100%{transform:none;opacity:.5}30%{transform:translateY(-5px);opacity:1}}
body.hastick #ucp{bottom:130px;height:min(600px,calc(100vh - 160px))}
@media (max-width:520px){#ucp{right:6px;left:6px;width:auto;top:10px;bottom:86px;height:auto!important}body.hastick #ucp{bottom:120px}#uctip{right:84px}}
@media (prefers-reduced-motion:reduce){#ucb,#ucb::before,#ucb i,#ucp,.ucq,.uctyp span,#uctip{animation:none!important}}
body.editing #ucb,body.editing #ucp,body.editing #uctip{display:none}`;
document.head.append(css);
const btn=document.createElement('button');btn.id='ucb';btn.type='button';btn.setAttribute('aria-label','Chat with us');
btn.innerHTML='<img class="ucl" src="/img/logo-84305b4a.webp" alt="" width="40" height="40"><span class="ucbub" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3.5c-5 0-9 3.4-9 7.7 0 2.2 1 4.1 2.7 5.5L5 20.5l4-1.9c.9.3 1.9.4 3 .4 5 0 9-3.4 9-7.8s-4-7.7-9-7.7z" fill="currentColor"/><circle cx="8.3" cy="11.3" r="1.25" fill="#111"/><circle cx="12" cy="11.3" r="1.25" fill="#111"/><circle cx="15.7" cy="11.3" r="1.25" fill="#111"/></svg></span><svg class="ucx" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const pn=document.createElement('div');pn.id='ucp';pn.hidden=true;pn.setAttribute('role','dialog');pn.setAttribute('aria-label','Chat with UbongRich Foundation');
document.body.append(btn,pn);
/*CHATICONS*/const UCI={'💛':'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z','🏦':'M3 9l9-5 9 5M5 9v9M9.7 9v9M14.3 9v9M19 9v9M3 20h18','📚':'M4 5h5a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H4zM20 5h-5a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h6z','🚚':'M2 6h11v10H2zM13 10h4l4 4v2h-8M6.5 18.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 18.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z','📥':'M12 3v12M7 10l5 5 5-5M4 17v3h16v-3','💵':'M3 6h18v12H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9v.01M18 15v.01','🧾':'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3','❓':'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17v.01','🔒':'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4','🌍':'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z','🔁':'M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4','📦':'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10','🏢':'M4 21V4h10v17M14 9h6v12M7 8h4M7 12h4M7 16h4M2 21h20','🙋':'M12 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21v-5a6 6 0 0 1 12 0v5M18 3v5','📅':'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4','👥':'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2 20a7 7 0 0 1 14 0M16 4a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 4 6','ℹ️':'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5v.01','📞':'M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z','🚨':'M12 3L2 20h20zM12 10v4M12 17v.01','📋':'M8 4h8v3H8zM6 5H5v16h14V5h-1M8 11h8M8 15h6'};
function ucLabel(s,mode){s=String(s||'');const m=/^(\S+)\s+(.*)$/.exec(s);if(!m||/^[A-Za-z0-9]/.test(m[1]))return{html:esc_(s),text:s};const t=m[2];
 if(mode==='none')return{html:esc_(t),text:t};
 if(mode==='brand'){const d=UCI[m[1]]||UCI['ℹ️'];return{html:'<svg class="ucic" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+d+'"/></svg>'+esc_(t),text:t}}
 return{html:esc_(s),text:s}}
function esc_(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])}/*CHATICONS*/
// Question buttons show brand line icons unless the admin chose emoji or no icons (Chat look).
const ucIm=()=>{const t=cfg().theme||{};return t.icons==='emoji'||t.icons==='none'?t.icons:'brand'};
const QA=[
 ['💛 How can I donate?',()=>'Open the <a href="#donate">Donate page</a> and choose One-Time Donation, Hope Partner, Monthly Support, Project Support, Donate Items or Corporate support. You can pay by card, bank or USSD through Paystack, or by direct bank transfer.','donate give giving gift support pay how can i help money'],
 ['🏦 Bank transfer details',()=>'Choose “Direct bank transfer” on the <a href="#donate">Donate page</a> to see our account. After you transfer, press the button to send us a ready-written WhatsApp message. We confirm transfers by hand, so please use your name as the reference.','bank transfer account number acct moniepoint'],
 ['📚 Buy a book',()=>'See all our founder’s books on the <a href="#books">Books page</a>. Choose an e-book to download straight after payment, or a hard copy and we will deliver it to you. You can show prices in your own currency.','book books buy order shop read author founder hard copy soft copy'],
 ['🚚 Track my book',()=>'Go to <a href="#track">Track your book</a> and enter the tracking number from your order confirmation or email. It looks like <b style="white-space:nowrap">UR-AB12-CD34</b>.','track tracking delivery deliver where is my order shipping status ur-'],
 ['📥 E-book download',()=>'After payment, your e-book link is shown on the screen and sent to your email. If you cannot find it, check your spam folder, then message us here with the email you used and we will resend it.','ebook e-book download pdf link soft copy resend'],
 ['💵 Delivery fees',()=>'The delivery fee and the expected delivery days for your address are shown on the order form before you pay. You can also see all delivery fees on the <a href="#books">Books page</a>.','delivery fee fees shipping cost how much deliver days long'],
 ['🧾 Will I get a receipt?',()=>'Yes. After an online payment is verified, the thank-you page shows your receipt and a PDF you can download.','receipt proof invoice confirmation'],
 ['❓ Paid but no confirmation',()=>{const p=phone();return'Wait a few minutes and refresh the thank-you page, because some banks take time to confirm. Keep your reference (it starts with URF-). If it is still not confirmed, message us here or call '+e(p)+' with your reference.'},'paid not confirmed confirmation failed pending debited charged no receipt'],
 ['🔒 Is giving online safe?',()=>'Yes. Card and bank details are entered on Paystack’s secure page. We never see or store them, and every payment is verified with Paystack before it is counted.','safe secure security trust scam paystack card'],
 ['🌍 Give in my currency',()=>'Yes. Choose your currency on the donation form. If it cannot be charged directly, we convert it at the current rate and show you the amount before you pay.','currency dollar usd pound gbp euro cedi foreign abroad diaspora'],
 ['🔁 Is monthly giving automatic?',()=>'No. Monthly Support and Hope Partner giving are voluntary. Nothing is taken from your account without your action each time.','monthly automatic recurring subscription cancel stop hope partner'],
 ['📦 Donate items',()=>'Yes, we welcome food, clothing, hygiene products, bedding, school and medical supplies. Choose Donate Items on the <a href="#donate">Donate page</a> and tell us if you will drop off or need pickup.','items food clothes clothing bedding drop off pickup in kind'],
 ['🏢 Company or church support',()=>'Choose Corporate / Institutional Support on the <a href="#donate">Donate page</a> and send us your enquiry. Our team will contact you.','company corporate church organisation organization partner partnership sponsor csr'],
 ['🙋 Volunteer',()=>'Thank you! See the ways to help on <a href="#involved">Get Involved</a>, or tell us here how you would like to serve.','volunteer join serve help team'],
 ['📅 Next outreach',()=>'Dates, places and how to join are on the <a href="#outreach">Outreach page</a>.','outreach event next when date where programme program'],
 ['👥 Who do you help?',()=>'Vulnerable children, widows and elderly people, people living on the streets, people facing hardship and people in correctional facilities through approved outreach. Read more on <a href="#focus">Our Focus</a>.','who help beneficiaries children widows prison street need assistance'],
 ['ℹ️ About us',()=>'Learn who we are on <a href="#about">About</a>, our <a href="#mission">Mission</a>, <a href="#focus">Our Focus</a> and <a href="#initiatives">Initiatives</a>.','about who are you mission vision foundation founder ubongrich'],
 ['📞 Contact us',()=>{const p=phone(),d=p.replace(/\D/g,'');return'Email <a href="mailto:ubongrichfoundation1@gmail.com">ubongrichfoundation1@gmail.com</a>, call <a href="tel:'+e(p)+'">'+e(p)+'</a>, <a href="https://wa.me/'+d+'" target="_blank" rel="noopener">WhatsApp us</a>, or use the <a href="#contact">Contact page</a>.'},'contact phone call email whatsapp number address reach'],
 ['🚨 Emergency',()=>{const p=phone(),d=p.replace(/\D/g,'');return'Type your message below and our team will be alerted straight away. If it is urgent, call <a href="tel:'+e(p)+'">'+e(p)+'</a> or <a href="https://wa.me/'+d+'" target="_blank" rel="noopener">WhatsApp us</a>.'},'emergency urgent danger crisis']];
const QSTOP=new Set('the and you how can what where when why who are for with your our does did want need please hello hey good morning evening thanks thank this that have has will would could should get got not but from about'.split(' ').filter(w=>w!=='about'&&w!=='who'));const QTOP=[0,2,3,4,14,17],QMORE='📋 More questions';
const QRX={3:/track|\bur-[a-z0-9]{4}|where.{0,20}(order|book|parcel|package)/,15:/who (do|does) (you|the foundation|ubongrich) (help|support|serve)|beneficiar/,16:/who are you|about (you|the foundation|ubongrich)|what is ubongrich/,7:/paid.{0,30}(not|no|but|yet)|debited|deducted/,9:/currenc|dollar|pound|euro|cedi|\busd\b|\bgbp\b/,4:/e-?book|download/,1:/bank|account (number|details)|transfer/};
const QGEN=new Set(['pay','help','order','book','books','money','give','support','link','cost','much','status']);
const qMatch=t=>{const low=String(t).toLowerCase(),w=low.replace(/[^a-z0-9\- ]/g,' ').split(/\s+/).filter(x=>x.length>2&&!QSTOP.has(x));let best=-1,sc=0;QA.forEach((q,i)=>{const ks=q[2].split(' ');let n=QRX[i]&&QRX[i].test(low)?3:0;w.forEach(x=>{if(ks.some(k=>x===k||(k.length>3&&x.startsWith(k))||(x.length>4&&k.startsWith(x))))n+=QGEN.has(x)?.5:1});if(n>sc){sc=n;best=i}});return sc>=1?best:-1};
const qAll=()=>'Here are the questions people ask most. Tap one:<span class="ucfq">'+QA.map((q,i)=>'<button type="button" data-q="'+i+'">'+ucLabel(q[0],ucIm()).html+'</button>').join('')+'</span>';
let local=[],srv=st.msgs||[],timer=0,sending=false,typing=false,shown=0;
const tm=a=>{try{return new Date(a).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}catch(_){return''}};
const tick='<svg width="16" height="10" viewBox="0 0 16 10" fill="none" stroke="currentColor" stroke-width="1.6" style="vertical-align:-1px;margin-left:3px"><path d="M1 5.5l3 3L10 1.5M6 8.5l1 0 7-7"/></svg>';
function draw(){const c=cfg(),m=pn.querySelector('#ucm');if(!m)return;
 const greet=c.greeting||'Hello! Welcome to UbongRich Foundation. Ask us anything, or pick a question below. Our team reads every message.';
 let h='<div class="ucday">Today</div><div class="ucq bot" style="animation-delay:.1s"><span class="who">UbongRich Foundation</span>'+link(greet)+'<span class="tm">'+e(tm(new Date()))+'</span></div>';
 const all=[...srv,...local].sort((a,b)=>String(a.at).localeCompare(String(b.at)));
 all.forEach((x,i)=>{const cls=x.from==='visitor'?'visitor':x.from==='admin'?'admin':'bot';const anim=i<shown?' style="animation:none"':'';h+='<div class="ucq '+cls+'"'+anim+'>'+(cls==='admin'?'<span class="who">Foundation team</span>':'')+(x.html?x.html:link(x.from==='visitor'&&/^\S+\s/.test(x.text||'')&&UCI[(x.text||'').split(' ')[0]]?ucLabel(x.text,ucIm()).text:x.text))+'<span class="tm">'+e(tm(x.at))+(cls==='visitor'?tick:'')+'</span></div>'});
 shown=all.length;
 if(st.id&&srv.length&&srv[srv.length-1].from==='visitor')h+='<div class="ucday" style="background:rgba(245,130,32,.85)">✓ Sent. The team is notified and will reply here</div>';
 if(typing)h+='<div class="uctyp" aria-label="Typing"><span></span><span></span><span></span></div>';
 m.innerHTML=h;m.scrollTop=m.scrollHeight;
 const f=pn.querySelector('#ucf .who2');if(f)f.hidden=!!st.id}
/*CHATTHEMES*/const UCT={classic:{n:'UbongRich classic',hd:'#1f1f1f',hdfg:'#ffffff',bg:'#e7dfd4',in:'#ffffff',infg:'#111111',out:'#ffe3c4',outfg:'#111111',acc:'#F58220',accfg:'#111111',panel:'#ffffff',panelfg:'#111111',dots:1},telegram:{n:'Telegram blue',hd:'#517da2',hdfg:'#ffffff',bg:'#c8d7a8',in:'#ffffff',infg:'#111111',out:'#e1ffc7',outfg:'#111111',acc:'#3390ec',accfg:'#ffffff',panel:'#ffffff',panelfg:'#111111',dots:1},night:{n:'Telegram night',hd:'#17212b',hdfg:'#ffffff',bg:'#0e1621',in:'#182533',infg:'#ffffff',out:'#2b5278',outfg:'#ffffff',acc:'#5eb5f7',accfg:'#0e1621',panel:'#17212b',panelfg:'#ffffff',dots:0},orange:{n:'Bright orange',hd:'#F58220',hdfg:'#111111',bg:'#fff4e8',in:'#ffffff',infg:'#111111',out:'#ffd9b3',outfg:'#111111',acc:'#111111',accfg:'#ffffff',panel:'#ffffff',panelfg:'#111111',dots:1},blackorange:{n:'Black and orange',hd:'#000000',hdfg:'#F58220',bg:'#121212',in:'#242424',infg:'#ffffff',out:'#F58220',outfg:'#111111',acc:'#F58220',accfg:'#111111',panel:'#1a1a1a',panelfg:'#ffffff',dots:0},green:{n:'Green chat',hd:'#075e54',hdfg:'#ffffff',bg:'#ece5dd',in:'#ffffff',infg:'#111111',out:'#dcf8c6',outfg:'#111111',acc:'#25d366',accfg:'#ffffff',panel:'#f0f0f0',panelfg:'#111111',dots:1},clean:{n:'Clean white',hd:'#ffffff',hdfg:'#111111',bg:'#f4f4f4',in:'#ffffff',infg:'#111111',out:'#111111',outfg:'#ffffff',acc:'#F58220',accfg:'#111111',panel:'#ffffff',panelfg:'#111111',dots:0},purple:{n:'Royal purple',hd:'#4b2a7b',hdfg:'#ffffff',bg:'#efe8fa',in:'#ffffff',infg:'#111111',out:'#d9c8f5',outfg:'#111111',acc:'#7c4dcc',accfg:'#ffffff',panel:'#ffffff',panelfg:'#111111',dots:1}};function ucVars(t){t=t||{};const p=UCT[t.preset]||UCT.classic,c=Object.assign({},p,t.colors||{}),hx=v=>/^#[0-9a-fA-F]{6}$/.test(v||'')?v:null,o={};['hd','hdfg','bg','in','infg','out','outfg','acc','accfg','panel','panelfg'].forEach(k=>{o['--uc-'+k]=hx(c[k])||p[k]});o.dots=t.dots===true||t.dots===false?t.dots:!!p.dots;return o}/*CHATTHEMES*/
let ucLogoU='';
// The chat look chosen in the admin (Live chat > Chat button settings > Chat look). Nothing set = the original look.
async function ucTheme(){const t=cfg().theme;if(!t||typeof t!=='object'){pn.removeAttribute('data-th');return}
 const v=ucVars(t);Object.entries(v).forEach(([k,x])=>{if(k.startsWith('--'))pn.style.setProperty(k,x)});pn.dataset.th=t.preset||'custom';pn.dataset.shape=['round','square'].includes(t.shape)?t.shape:'';
 let bi='none',bs='auto';if(t.bgImage){const u=await resolveSrc(t.bgImage);if(u){bi='url("'+String(u).replace(/["\\]/g,'')+'")';bs=t.bgTile?'auto':'cover'}}if(bi==='none'&&v.dots){bi='radial-gradient(color-mix(in srgb,var(--uc-acc) 22%,transparent) 1.5px,transparent 1.6px)';bs='22px 22px'}
 pn.style.setProperty('--uc-bgimg',bi);pn.style.setProperty('--uc-bgsz',bs);
 ucLogoU=t.logo?(await resolveSrc(t.logo))||'':'';const lg=ucLogoU||'/img/logo-84305b4a.webp';document.querySelectorAll('#ucp header .av img,#ucb .ucl,#uctip img').forEach(i=>{if(i.getAttribute('src')!==lg)i.src=lg})}
function build(){const c=cfg();
 pn.innerHTML='<header><div class="av" aria-hidden="true"><img src="/img/logo-84305b4a.webp" alt="" width="30" height="30"></div><b>'+e(c.title||'UbongRich Foundation')+'<small>● online · we reply as soon as we can</small></b><button type="button" id="ucbell" aria-label="Get a pop-up on this phone when we reply" title="Get a pop-up when we reply"><svg class="ucbellic" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/></svg></button><button type="button" id="ucx" aria-label="Close chat">&times;</button></header><div id="ucm" aria-live="polite"></div><div id="ucc">'+QTOP.map((i,k)=>'<button type="button" data-q="'+i+'" style="animation-delay:'+(k*.06)+'s">'+ucLabel(QA[i][0],ucIm()).html+'</button>').join('')+'<button type="button" data-q="all" style="animation-delay:'+(QTOP.length*.06)+'s">'+ucLabel(QMORE,ucIm()).html+'</button></div><form id="ucf"><div class="who2"><input id="ucn" maxlength="80" placeholder="Your name (optional)" autocomplete="name"><input id="ucw" maxlength="120" placeholder="Phone or email (optional)" autocomplete="email"></div><div class="row"><textarea id="uct" maxlength="1000" placeholder="Message..." required aria-label="Your message"></textarea><button type="submit" class="snd" id="ucb2" aria-label="Send"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M2 21l21-9L2 3v7l15 2-15 2z"/></svg></button></div><input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true"><div id="ucs">Messages go straight to the foundation team</div></form>';
 shown=0;
 pn.querySelector('#ucx').onclick=()=>open(false);
 ucTheme().catch(()=>{});pn.querySelector('#ucbell').onclick=()=>{const m=pn.querySelector('#ucs');if(!st.id){if(m)m.textContent='Send us a message first, then tap the bell to get a pop-up when we reply.';return}window.ubPush({chatId:st.id,chatToken:st.tok},m,pn.querySelector('#ucbell'))};
 if(!pn.dataset.qd){pn.dataset.qd='1';pn.addEventListener('click',ev=>{const b=ev.target.closest('[data-q]');if(!b||!pn.contains(b))return;const all=b.dataset.q==='all',q=all?[QMORE,qAll]:QA[+b.dataset.q];if(!q)return;const now=new Date().toISOString();local.push({from:'visitor',text:ucLabel(q[0],ucIm()).text,at:now});typing=true;draw();setTimeout(()=>{typing=false;local.push({from:'bot',html:q[1](),at:new Date().toISOString()});draw()},700)})}
 const ta=pn.querySelector('#uct');ta.addEventListener('input',()=>{ta.style.height='44px';ta.style.height=Math.min(110,ta.scrollHeight)+'px'});
 ta.addEventListener('keydown',ev=>{if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();pn.querySelector('#ucf').requestSubmit()}});
 pn.querySelector('#ucf').onsubmit=async ev=>{ev.preventDefault();if(sending)return;const t=pn.querySelector('#uct'),text=t.value.trim();if(!text)return;sending=true;const sb=pn.querySelector('#ucb2'),ss=pn.querySelector('#ucs');sb.disabled=true;ss.textContent='Sending...';
  try{const body={text,page:(location.hash||'#home').slice(1,40),website:pn.querySelector('[name=website]').value};if(st.id){body.chatId=st.id;body.token=st.tok}else{body.name=pn.querySelector('#ucn').value.trim();body.contact=pn.querySelector('#ucw').value.trim()}
   const r=await fetch(API+'/api/chat/send',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const j=await r.json().catch(()=>({}));
   if(!r.ok){if(r.status===404&&st.id){st={};saveSt();ss.textContent='Your old chat has ended. Press send again to start a new one.'}else ss.textContent=j.error||'Could not send. Check your connection and try again.';return}
   if(j.token){st.id=j.chatId;st.tok=j.token}srv=j.msgs||srv;st.msgs=srv;saveSt();t.value='';t.style.height='44px';ss.textContent=localStorage.getItem('ub_push_chat')===st.id?'Messages go straight to the foundation team':'Tap the bell above to get a pop-up on this phone when we reply';draw();poll(true);{const qi=qMatch(text);if(qi>=0){typing=true;draw();setTimeout(()=>{typing=false;local.push({from:'bot',html:QA[qi][1]()+'<br><small>This is an automatic answer. Our team has your message and will reply here too.</small>',at:new Date(Date.now()+1000).toISOString()});draw()},800)}}}
  catch(_){ss.textContent='Could not send. Check your connection, or call '+phone()+'.'}finally{sending=false;sb.disabled=false}};
 draw()}
function badge(){const n=Math.max(0,srv.filter(x=>x.from==='admin').length-(st.seenA||0));let i=btn.querySelector('i');if(n&&pn.hidden){if(!i){i=document.createElement('i');btn.append(i)}i.textContent=n}else if(i)i.remove()}
async function poll(now){clearTimeout(timer);if(!st.id)return;
 if(now!==true){try{const r=await fetch(API+'/api/chat/poll?chatId='+encodeURIComponent(st.id)+'&token='+encodeURIComponent(st.tok),{cache:'no-store'});if(r.status===404){st={};saveSt();srv=[];draw();return}const j=await r.json();if(j.msgs){const ch=j.msgs.length!==srv.length;srv=j.msgs;st.msgs=srv;saveSt();if(ch&&!pn.hidden)draw()}}catch(_){}}
 if(!pn.hidden)st.seenA=srv.filter(x=>x.from==='admin').length,saveSt();badge();
 timer=setTimeout(poll,pn.hidden?60000:6000)}
function tipHide(){const t=document.getElementById('uctip');if(t)t.remove()}
function open(on){tipHide();pn.hidden=!on;btn.classList.toggle('open',on);btn.setAttribute('aria-expanded',on?'true':'false');if(on){if(!pn.firstChild)build();else{pn.style.animation='none';void pn.offsetWidth;pn.style.animation='';draw()}setTimeout(()=>{const t=pn.querySelector('#uct');if(t&&matchMedia('(hover:hover)').matches)t.focus()},60)}poll()}
btn.onclick=()=>open(pn.hidden);
document.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&!pn.hidden)open(false)});
window.ubongChatSync=()=>{const c=cfg();const off=!!c.off;ucTheme().catch(()=>{});btn.hidden=off;if(off){pn.hidden=true;tipHide()}if(!pn.hidden)build()};
setTimeout(()=>{window.ubongChatSync();poll();if(/[?&]chat=open\b/.test(location.search)){history.replaceState(null,'',location.pathname+location.hash);if(!btn.hidden)open(true)}},1500);
// a friendly speech bubble next to the button, once per visit
setTimeout(()=>{try{if(btn.hidden||!pn.hidden||sessionStorage.getItem('ubong_tip')||document.body.classList.contains('editing'))return;sessionStorage.setItem('ubong_tip','1')}catch(_){return}const t=document.createElement('div');t.id='uctip';t.innerHTML='<img src="'+(ucLogoU||'/img/logo-84305b4a.webp')+'" alt="" width="30" height="30"><span>Hi there! <b>Need help?</b> Chat with us</span>';t.onclick=()=>open(true);document.body.append(t);setTimeout(tipHide,9000)},6000);
})();
