// In-page navigation helper for the dashboard: the one inline script it carries.
//
// The page is still rendered on the server and every control is still a plain link or a
// GET form, so it works with scripts off. The script only makes switching feel like
// novadesk's own window:
//   - a link or form keeps the scroll position: the target gets "&y=<scrollY>" and the new
//     page scrolls back there before it is painted;
//   - while the next page is on its way, the content below the filters turns into
//     skeleton cards, and novadesk's bird drops onto them and hops along (as novadesk's
//     loading skeletons do), unless novadesk's settings say "no bird" or reduce motion;
//   - forms are submitted by building the URL by hand, since the Windows frame (sandbox
//     without allow-forms) silently drops a real form submission.
// No fetch, no storage, no history API: none of them work in an opaque-origin sandbox.
import crypto from "node:crypto";
import fs from "node:fs";

export const NAV_JS = `(function(){
var d=document,r=d.documentElement,main=d.getElementById("mfh-main");
var y=Number(new URLSearchParams(location.search).get("y"));
if(y>0){var go=function(){scrollTo(0,y)};go();addEventListener("load",go)}
var calm=r.dataset.motion==="reduce"||matchMedia("(prefers-reduced-motion: reduce)").matches;
var noBird=r.dataset.bird==="off";
var busy=0;
function bird(){
  if(noBird||calm||!main)return;
  var bars=[].slice.call(main.querySelectorAll(".card")).filter(function(c){var q=c.getBoundingClientRect();return q.width>60&&q.top>8&&q.top<innerHeight-30});
  if(!bars.length)return;
  var b=d.createElement("div");b.className="sk-bird";b.setAttribute("aria-hidden","true");
  b.innerHTML='<svg viewBox="0 0 44 44"><use href="#bird" clip-path="url(#bird-body)"/><g class="tail"><use href="#bird" clip-path="url(#bird-tail)"/></g><g class="wing"><use href="#bird" clip-path="url(#bird-wing)"/></g></svg>';
  d.body.appendChild(b);
  var x=0,yy=0,f=1;
  function put(px,py,sx,sy,rot){x=px;yy=py;b.style.transform="translate("+px+"px,"+py+"px) rotate("+(rot||0)*f+"deg) scale("+f*(sx||1)+","+(sy||1)+")"}
  function spot(c){var q=c.getBoundingClientRect(),m=Math.min(14,q.width/3);return{x:q.left+m+Math.random()*Math.max(0,q.width-2*m),y:q.top}}
  function tween(ms,fn){return new Promise(function(ok){var t0=performance.now();function step(n){var t=Math.min(1,(n-t0)/ms);fn(t);t<1?requestAnimationFrame(step):ok()}requestAnimationFrame(step)})}
  var i=0,at=spot(bars[0]);
  put(at.x-24,at.y-40);
  var land=function(c){
    c.animate([{transform:"none"},{transform:"translateY(3px)",offset:.3},{transform:"translateY(-1.2px)",offset:.6},{transform:"none"}],{duration:520,easing:"ease-out"});
    return tween(130,function(e){put(x,at.y+3*e,1+.14*e,1-.18*e)}).then(function(){return tween(90,function(e){put(x,at.y+3*(1-e),1.14-.14*e,.82+.18*e)})});
  };
  var hop=function(){
    var c=bars[i];
    return land(c).then(function(){
      i=(i+1)%bars.length;
      var to=spot(bars[i]),fx=x,fy=yy,h=16+Math.min(40,Math.hypot(to.x-fx,to.y-fy)*.15);
      f=to.x>=fx?1:-1;
      return tween(340,function(t){put(fx+(to.x-fx)*t,fy+(to.y-fy)*t-h*4*t*(1-t),1-.06*Math.sin(Math.PI*t),1+.12*Math.sin(Math.PI*t),(t-.5)*20)});
    }).then(function(){at={x:x,y:yy};put(x,yy);return hop()});
  };
  var e0=function(t){return t*t*t};
  tween(300,function(t){put(at.x-24+24*t,at.y-40+40*e0(t),1-.05*t,1+.08*t)}).then(hop);
}
function leave(url){
  if(busy)return;busy=1;
  var u=new URL(url,location.href),p=u.searchParams;
  p.delete("y");if(scrollY>0)p.set("y",String(Math.round(scrollY)));
  u.search=p.toString();
  setTimeout(function(){if(main){main.classList.add("loading");if(calm)main.classList.add("calm")}},120);
  setTimeout(bird,450);
  location.href=u.href;
}
addEventListener("pageshow",function(e){if(e.persisted&&main){busy=0;main.classList.remove("loading","calm");[].forEach.call(d.querySelectorAll(".sk-bird"),function(n){n.remove()})}});
d.addEventListener("click",function(e){
  if(e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
  var t=e.target.closest&&e.target.closest("a[href],button[type=submit]");
  if(!t)return;
  if(t.tagName==="BUTTON"){
    var fm=t.form;if(!fm)return;
    e.preventDefault();leave("?"+new URLSearchParams(new FormData(fm)).toString());return;
  }
  var h=t.getAttribute("href");
  if(!h||h.charAt(0)!=="?"||t.target)return;
  e.preventDefault();
  var m=t.closest("details");if(m)m.open=false;
  leave(h);
});
d.addEventListener("submit",function(e){e.preventDefault();leave("?"+new URLSearchParams(new FormData(e.target)).toString())});
})();`;

export const NAV_HASH = `'sha256-${crypto.createHash("sha256").update(NAV_JS).digest("base64")}'`;

// novadesk's bird (MIT, (c) yetone; from novadesk's internal/gui/assets/index.html): the
// shape and the clip paths that cut it into body, tail and wing.
export const BIRD_DEFS = fs.readFileSync(new URL("./bird.svg", import.meta.url), "utf8").trim();

export const NAV_CSS = `
#mfh-main.loading .card{position:relative;overflow:hidden;background:linear-gradient(90deg,var(--card) 25%,var(--line-2) 45%,var(--card) 65%);background-size:240% 100%;animation:mfh-skel 1.4s ease-in-out infinite}
#mfh-main.loading .card>*,#mfh-main.loading .note,#mfh-main.loading .sec>*,#mfh-main.loading .pager,#mfh-main.loading .foot{visibility:hidden}
#mfh-main.loading.calm .card{animation:none}
@keyframes mfh-skel{from{background-position:100% 0}to{background-position:-100% 0}}
@media (prefers-reduced-motion:reduce){#mfh-main.loading .card{animation:none}}
.sk-bird{position:fixed;left:0;top:0;width:0;height:0;z-index:32;pointer-events:none}
.sk-bird svg{position:absolute;left:-13.2px;top:-19.6px;width:22px;height:22px;color:var(--fg);fill:currentColor;overflow:visible}
.sk-bird .tail{transform-box:view-box;transform-origin:14px 22px}
.sk-bird .wing{transform-box:view-box;transform-origin:30px 19.8px}
`;
