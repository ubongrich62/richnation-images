document.querySelectorAll('.pre button').forEach(b=>b.onclick=()=>{$('#amt').value=b.dataset.a;document.querySelectorAll('.pre button').forEach(x=>x.classList.toggle('on',x===b))});
$('#copy').onclick=async()=>{try{await navigator.clipboard.writeText($('#acct').textContent.trim());$('#cs').textContent='Copied.'}catch(_){$('#cs').textContent='Copy failed. Select the number and copy it manually.'}};

const f=$('#f'),st=$('#status');
const msg=(t)=>{st.textContent=t;st.className='show'};
f.addEventListener('submit',async e=>{e.preventDefault();
f.querySelectorAll('.err').forEach(x=>x.remove());let bad=null;
['n','e','s','m'].forEach(id=>{const i=$('#'+id);const v=i.value.trim();let m='';
if(!v)m='This field is required.';else if(id==='e'&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v))m='Enter a valid email address.';
i.setAttribute('aria-invalid',!!m);if(m){const d=document.createElement('div');d.className='err';d.id=id+'x';d.textContent=m;i.setAttribute('aria-describedby',d.id);i.parentNode.appendChild(d);bad=bad||i}});
if(bad){bad.focus();return}
if(f.elements.website.value)return;
if(FIREBASE_CONFIG){const d=await fb();if(d){try{await FS.push(FS.ref(d,'messages'),{name:f.elements.name.value.trim(),email:f.elements.email.value.trim(),phone:f.elements.phone.value.trim(),country:f.elements.country.value.trim(),subject:f.elements.subject.value.trim(),message:f.elements.message.value.trim(),createdAt:FS.serverTimestamp()});if(f.elements.updates&&f.elements.updates.checked&&window.ubNewsSub)ubNewsSub({email:f.elements.email.value.trim(),name:f.elements.name.value.trim(),source:'contact'});msg('Thank you. Your message has been sent.');f.reset();fetch(API+'/api/notify/contact',{method:'POST'}).catch(()=>{})}catch(_){msg('Your message could not be sent. Please email info@ubongrichfoundation.com.')}return}}
if(!CONFIG.ENDPOINT){location.href='mailto:info@ubongrichfoundation.com?subject='+encodeURIComponent(f.elements.subject.value)+'&body='+encodeURIComponent(f.elements.message.value+'\n\n'+f.elements.name.value+'\n'+f.elements.email.value+'\n'+f.elements.phone.value+'\n'+f.elements.country.value);msg('Your email app should open with your message ready. Press send there to deliver it. If nothing opened, write to info@ubongrichfoundation.com.');return}
try{const r=await fetch(CONFIG.ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name:f.elements.name.value,email:f.elements.email.value,phone:f.elements.phone.value,subject:f.elements.subject.value,message:f.elements.message.value})});
if(!r.ok)throw 0;msg('Thank you. Your message has been sent.');f.reset()}catch(_){msg('Your message could not be sent. Please check your connection and try again.')}});

