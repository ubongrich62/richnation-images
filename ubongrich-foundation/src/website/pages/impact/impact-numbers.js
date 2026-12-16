function countUp(el,n){el._t=(el._t||0)+1;const id=el._t,t0=performance.now(),red=matchMedia('(prefers-reduced-motion:reduce)').matches;
const step=t=>{if(id!==el._t)return;const r=red?1:Math.min((t-t0)/1400,1),e=1-Math.pow(1-r,3);el.textContent=Math.round(n*e).toLocaleString();if(r<1)requestAnimationFrame(step)};requestAnimationFrame(step)}
document.querySelectorAll('.ph b[data-n]').forEach(b=>b.textContent='0');
document.querySelectorAll('.ph b[data-n]').forEach(b=>cuNum(b,+b.dataset.n));
