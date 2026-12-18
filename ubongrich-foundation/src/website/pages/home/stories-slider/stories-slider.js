// ---- photo story slideshow after the top banner
(function(){const st=$('#hpst');if(!st)return;const sec=$('#hopes');
const H=[
['h01','Carry each other','He is only a child, carrying a pain too heavy for both of them.','When no one comes, children become each other\'s only shelter. Their tears ask a question we must answer: will anyone come?'],
['h02','Night after night','Tonight, the pavement is his only bed.','No door to knock on. No one to tuck him in. Just cold stone, an old blanket, and a dream of being home.'],
['h03','Unseen','They fell asleep waiting for someone to notice them.','Hungry, tired, and still only children. Every night, hundreds of people walk past. One person stopping can change everything.'],
['h04','Hidden pain','He hides his face so the world will not see how much it hurts.','Behind every forgotten child is a story no one stopped to hear. He is not a problem to step over. He is someone\'s son.'],
['h05','Dignity','No Child Should Learn in Torn Hope.','He still comes to class every day. His uniform is falling apart, but his dream is not. Let us not let it tear too.'],
['h06','Silent tears','Some tears fall where no one can see them.','Grown men cry too, when the weight of life becomes too heavy to carry alone. Sometimes all a broken heart needs is to know it is not alone.'],
['h07','Daily bread','One warm meal can remind a man that he is still human.','For many, hunger is not one bad day. It is every day. A plate of food says what words cannot: you matter.'],
['h08','Waiting','He sits alone, waiting for help that may never come.','He gave his strength to life. Now, in old age and illness, he waits in silence. No one should grow old forgotten.'],
['h09','Blessing','Her hands have nothing left to give but blessings.','When we kneel beside the elderly, they pour out prayers we can never repay. Love given here comes back as grace.'],
['h10','Hope restored','This is what hope looks like when someone shows up.','A bag of rice. A visit. A reason to smile again. Together, we can bring this moment to many more families.']];
// smaller 800px copies for phones (the others are already small)
const SM=['h01','h02','h04','h09','h10'];
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches,D=reduce?11000:8000;let i=0,tm=null,paused=false,loaded={};
const dots=$('#hpdots'),bar=$('#hpbar'),num=$('#hpnum');sec.style.setProperty('--d',D+'ms');
H.forEach((h,k)=>{const s=mk('div','hp-s');s.setAttribute('role','group');s.setAttribute('aria-roledescription','slide');s.setAttribute('aria-label',(k+1)+' of '+H.length);
const words=h[2].split(' ');const t=words.map((w,j)=>'<span class="w" style="--i:'+j+'">'+bkE(w)+'</span>').join(' ');
s.innerHTML='<img alt="'+bkE(h[2])+'" decoding="async"><div class="hp-cap" style="--n:'+words.length+'"><span class="hp-k">'+bkE(h[1])+'</span><h2 class="hp-t">'+t+'</h2><p class="hp-p">'+bkE(h[3])+'</p><div class="hp-cta"><a class="g1" href="#donate">Give hope today</a><a class="g2" href="#about">Our story</a></div></div>';
st.append(s);const d=mk('button');d.type='button';d.setAttribute('role','tab');d.setAttribute('aria-label','Picture '+(k+1));d.onclick=()=>{go(k);user()};dots.append(d)});
const S_=st.children;
function load(k){k=(k+H.length)%H.length;if(loaded[k])return;loaded[k]=1;const n=H[k][0],u='/photos/hope/'+n+'.webp',sm=SM.includes(n)?'/photos/hope/'+n+'-800.webp':u,im=S_[k].querySelector('img');S_[k].style.setProperty('--bg','url('+sm+')');if(sm!==u){im.sizes='100vw';im.srcset=sm+' 800w, '+u+' 1536w'}im.src=u}
function go(k){k=(k+H.length)%H.length;load(k);load(k+1);[...S_].forEach((s,j)=>{s.classList.toggle('on',j===k);s.setAttribute('aria-hidden',j===k?'false':'true')});[...dots.children].forEach((d,j)=>d.setAttribute('aria-selected',j===k?'true':'false'));num.textContent=String(k+1).padStart(2,'0')+' / '+String(H.length).padStart(2,'0');i=k;bar.classList.remove('run');void bar.offsetWidth;bar.classList.add('run');clearTimeout(tm);if(!paused)tm=setTimeout(()=>go(i+1),D)}
function user(){clearTimeout(tm);if(!paused)tm=setTimeout(()=>go(i+1),D)}
$('#hpnext').onclick=()=>{go(i+1)};$('#hpprev').onclick=()=>{go(i-1)};
sec.addEventListener('keydown',e=>{if(e.key==='ArrowRight'){go(i+1)}else if(e.key==='ArrowLeft'){go(i-1)}});
let x0=null;sec.addEventListener('touchstart',e=>{x0=e.touches[0].clientX},{passive:true});sec.addEventListener('touchend',e=>{if(x0===null)return;const dx=e.changedTouches[0].clientX-x0;x0=null;if(Math.abs(dx)>45)go(i+(dx<0?1:-1))},{passive:true});
const pause=v=>{paused=v;sec.classList.toggle('paused',v);clearTimeout(tm);if(!v){const left=D*(1-(bar.getBoundingClientRect().width/(bar.parentNode.getBoundingClientRect().width||1)));tm=setTimeout(()=>go(i+1),Math.max(800,left))}};
sec.addEventListener('focusin',()=>pause(true));sec.addEventListener('focusout',e=>{if(!sec.contains(e.relatedTarget))pause(false)});
document.addEventListener('visibilitychange',()=>pause(document.hidden));
go(0)})();
