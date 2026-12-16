// CONFIG: set ENDPOINT to a form service URL (e.g. Formspree, Web3Forms) that accepts JSON POST, so messages are actually delivered.
const CONFIG={ENDPOINT:"",PAYSTACK_LINK:"",ACCOUNT_NUMBER:"8132890774"}; // PAYSTACK_LINK: your Paystack payment page URL; ACCOUNT_NUMBER: the Moniepoint account number
let PK='pk_live_c7a3d1455c5fb6e9d354bf47a25134551ddd3363'; // Paystack PUBLIC key (safe in frontend). Never put the secret key (sk_live...) here.
const $=s=>document.querySelector(s),hd=$('#hd'),nv=$('#nv'),bg=$('#bg');
$('#yr').textContent=new Date().getFullYear();
if(CONFIG.PAYSTACK_LINK){$('#pay').href=CONFIG.PAYSTACK_LINK;$('#pay').hidden=false}
if(CONFIG.ACCOUNT_NUMBER)$('#acct').textContent=CONFIG.ACCOUNT_NUMBER;
addEventListener('scroll',()=>hd.classList.toggle('s',scrollY>20),{passive:true});
const setMenu=o=>{nv.classList.toggle('open',o);hd.classList.toggle('mo',o);bg.setAttribute('aria-expanded',o);bg.setAttribute('aria-label',o?'Close menu':'Open menu');document.body.style.overflow=o?'hidden':''};
bg.onclick=()=>setMenu(!nv.classList.contains('open'));
nv.querySelectorAll('a').forEach(a=>a.onclick=()=>setMenu(false));nv.querySelectorAll('.ndd').forEach(dd=>{const dt=dd.querySelector('.ndt');if(!dt)return;const so=o=>{dd.classList.toggle('open',o);dt.setAttribute('aria-expanded',String(o))};dt.onclick=e=>{e.stopPropagation();const o=!dd.classList.contains('open');nv.querySelectorAll('.ndd.open').forEach(x=>{if(x!==dd){x.classList.remove('open');x.querySelector('.ndt').setAttribute('aria-expanded','false')}});so(o)};dd.addEventListener('keydown',e=>{if(e.key==='Escape'&&dd.classList.contains('open')){so(false);dt.focus()}});document.addEventListener('click',e=>{if(!dd.contains(e.target)&&innerWidth>1180)so(false)});dd.querySelectorAll('.nsub a').forEach(a=>a.addEventListener('click',()=>so(false)))});
addEventListener('keydown',e=>{if(e.key==='Escape')setMenu(false)});
const io=new IntersectionObserver(es=>es.forEach(x=>{if(x.isIntersecting){x.target.classList.add('in');io.unobserve(x.target)}}),{threshold:.12});
document.querySelectorAll('.rv,.line').forEach(e=>io.observe(e));
document.querySelectorAll('[data-subject]').forEach(a=>a.addEventListener('click',()=>{const s=$('#s');if(!s.value)s.value=a.dataset.subject}));
$('#share').addEventListener('click',async e=>{e.preventDefault();const d={title:document.title,url:location.href.split('#')[0]};try{if(navigator.share)await navigator.share(d);else{await navigator.clipboard.writeText(d.url);alert('Link copied. Share it with someone who cares.')}}catch(_){}});

