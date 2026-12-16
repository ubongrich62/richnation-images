// ---- numbers count up each time they come into view
(function(){var red=function(){return matchMedia('(prefers-reduced-motion:reduce)').matches};
var io=('IntersectionObserver' in window)?new IntersectionObserver(function(es){es.forEach(function(x){var e=x.target;if(x.isIntersecting){if(!e._cu){e._cu=1;e._run&&e._run()}}else e._cu=0})},{threshold:.3}):null;
window.cuWatch=function(e,run){e._run=run;if(io&&!red()){e._cu=0;io.observe(e)}else run()};
window.cuAnim=function(e,n,fmt,ms){e._ct=(e._ct||0)+1;var id=e._ct,t0=performance.now(),d=ms||1600;if(red()){e.textContent=fmt(n);return}
var st=function(t){if(id!==e._ct)return;var r=Math.min((t-t0)/d,1),k=1-Math.pow(1-r,3);e.textContent=fmt(r<1?Math.round(n*k):n);if(r<1)requestAnimationFrame(st)};e.textContent=fmt(0);requestAnimationFrame(st)};
window.cuNum=function(e,n){cuWatch(e,function(){cuAnim(e,n,function(v){return Number(v).toLocaleString()})})};
window.cuMoney=function(e,n,fmt){cuWatch(e,function(){cuAnim(e,n,fmt)})}})();
