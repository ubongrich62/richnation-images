// ================= receipt check: the QR code on every PDF receipt opens /?verify=REF =================
(function(){const RX=/^(URF|UBK)-[0-9A-Z]{16}$/;
const ic=(ok)=>'<svg width="54" height="54" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(ok?'<circle cx="12" cy="12" r="10"/><path d="m7.5 12.5 3 3 6-7"/>':'<circle cx="12" cy="12" r="10"/><path d="M12 7v6M12 16.5v.5"/>')+'</svg>';
async function check(ref){const b=$('#rckb');if(!b)return;if(!RX.test(ref)){b.innerHTML='<p class="rckno">That does not look like a receipt reference. It starts with URF- or UBK- followed by 16 letters and numbers.</p>';return}
b.innerHTML='<p>Checking '+dE(ref)+'...</p>';
try{const r=await fetch(API+'/api/receipts/check?ref='+encodeURIComponent(ref)),j=await r.json();
if(r.ok&&j.valid){b.innerHTML='<div class="rckc ok"><div class="rcki">'+ic(1)+'</div><div><b>Genuine receipt</b><p>This receipt was issued by the UbongRich Foundation and the payment is confirmed.</p><dl class="dl"><dt>Receipt number</dt><dd>'+dE(j.receiptNumber)+'</dd><dt>'+(j.kind==='book'?'Bought by':'Given by')+'</dt><dd>'+dE(j.name)+'</dd><dt>Amount</dt><dd>'+dE(j.amount)+'</dd><dt>For</dt><dd>'+dE(j.what)+'</dd><dt>Date</dt><dd>'+dE(j.date)+'</dd></dl></div></div>'}
else if(r.ok){b.innerHTML='<div class="rckc no"><div class="rcki">'+ic(0)+'</div><div><b>We could not confirm this receipt</b><p>No confirmed payment has this reference. If you think this is a mistake, please <a href="#contact">contact us</a>.</p></div></div>'}
else b.innerHTML='<p class="rckno">'+dE(j.error||'Please try again.')+'</p>'}catch(_){b.innerHTML='<p class="rckno">We could not reach the server. Please check your internet connection and try again.</p>'}}
function fromHash(){const m=location.hash.match(/^#verify\/([A-Z0-9-]+)$/);if(m){const i=$('#rcki');if(i)i.value=m[1];check(m[1])}}
const q=new URLSearchParams(location.search),v=(q.get('verify')||'').toUpperCase();if(v){history.replaceState(null,'',location.pathname+'#verify/'+encodeURIComponent(v));if(typeof route==='function')route()}
addEventListener('hashchange',fromHash);fromHash();
const f=$('#rckf');if(f)f.onsubmit=e=>{e.preventDefault();const x=$('#rcki').value.trim().toUpperCase();location.hash='#verify/'+x}})();
