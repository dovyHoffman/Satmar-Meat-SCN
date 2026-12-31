/* Live calls page (owner, Dec 31 2026). Its own file: loaded by index.html only when someone opens Live calls.
   Dashboard = live numbers from the office phone system (server function phone-live, read only). Report = calls answered per user, by date.
   Nothing here is saved. It refreshes only while this page is open and visible on the screen. */
(function(){
const QS=["168","189","177"],BOX=[["sum","Totals"],["wait","Callers waiting"],["q168","168"],["q189","189"],["q177","177"],["missed","Missed today"],["first","First on today"]];
const CALLX=window.CALLX={tab:"dash",live:null,at:0,next:0,busy:0,err:"",login:0,off:0,cfg:{on:true,sec:10,names:{"168":"Orders","189":"Meals","177":"Catering"}},open:{},day:null,dayAt:0,dayBusy:0,dayErr:"",
 r:{from:"",to:"",pick:"today",q:"all",v:null,busy:0,err:"",who:""},set:{msg:"",err:"",busy:0,has:null}};
const css=`.lc{--g:#157f3b;--a:#b54708;--r:#b42318;--b:#1d5fd1}.lcbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}.lcbar .sp{margin-left:auto}
.lclive{display:inline-flex;align-items:center;gap:7px;font-size:13px;color:var(--mut)}.lclive i{width:9px;height:9px;border-radius:50%;background:var(--ok)}.lclive.bad i{background:var(--bad)}
.lcs{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px;margin-bottom:14px}.lcs>div{background:var(--card);border:1px solid var(--ln);border-radius:14px;padding:12px 14px;min-width:0}.lcs b{display:block;font-size:28px;line-height:1.15;font-variant-numeric:tabular-nums}.lcs span{font-size:13px;color:var(--mut)}
.lcs .hot{border-color:var(--bad)}.lcs .hot b{color:var(--bad)}
.lcg{display:grid;grid-template-columns:repeat(var(--c,3),minmax(0,1fr));gap:14px;align-items:start;margin-bottom:14px}
.lcq{background:var(--card);border:1px solid var(--ln);border-radius:16px;padding:16px;min-width:0;box-shadow:0 1px 2px rgba(16,24,40,.05),0 6px 18px -8px rgba(16,24,40,.12)}.lcq.hot{border-color:var(--bad)}
.lch{display:flex;align-items:center;gap:8px;padding-bottom:10px;border-bottom:1px solid var(--ln);margin-bottom:10px}.lch b{font-size:18px}.lch .n{font-size:13px;color:var(--mut)}.lch .w{margin-left:auto;text-align:right;line-height:1.1}.lch .w strong{font-size:26px;font-variant-numeric:tabular-nums}.lch .w span{display:block;font-size:12px;color:var(--mut)}
.lcm{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-bottom:10px;font-size:12px;color:var(--mut)}.lcm b{display:block;color:var(--tx);font-size:16px;font-variant-numeric:tabular-nums}
.lcwarn{background:color-mix(in srgb,var(--bad) 10%,var(--card));color:var(--bad);border-radius:10px;padding:8px 10px;font-weight:600;font-size:13.5px;margin-bottom:10px}
.lcp{display:flex;align-items:center;gap:9px;padding:8px 0;border-top:1px solid var(--ln);min-width:0}.lcp:first-of-type{border-top:0}.lcp .nm{font-weight:600;min-width:0;overflow-wrap:anywhere}.lcp .sub{font-size:12.5px;color:var(--mut);font-weight:400}.lcp .t{margin-left:auto;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;font-size:13px}
.lct{font-size:12px;font-weight:600;padding:2px 9px;border-radius:99px;white-space:nowrap;background:color-mix(in srgb,var(--mut) 14%,var(--card));color:var(--mut)}.lct.call{background:color-mix(in srgb,var(--ac) 15%,var(--card));color:var(--ac)}.lct.ring{background:#fef3c7;color:#92400e}.lct.free{background:#dcfce7;color:#166534}
.lcd{border:1px solid var(--ln);border-radius:12px;margin-top:10px;overflow:hidden}.lcd>button{width:100%;display:flex;align-items:center;gap:8px;border:0;border-radius:0;background:color-mix(in srgb,var(--mut) 6%,var(--card));padding:11px 13px;text-align:left}.lcd>button b{font-size:15px}.lcd>button .ar{margin-left:auto;font-size:18px;color:var(--mut);line-height:1}.lcd .in{padding:4px 13px 8px}
.lccard>.lcd{margin-top:0}.lccard{margin-bottom:14px}.lct2 td,.lct2 th{padding:9px 8px}.lct2 .num{text-align:right;font-variant-numeric:tabular-nums}.lct2 tr.tot td{font-weight:700;border-top:2px solid var(--ln)}
.lcbarx{height:6px;border-radius:4px;background:var(--ac);margin-top:4px}.lcshow{position:relative}.lcshow>div{position:absolute;right:0;top:calc(100% + 6px);z-index:30;background:var(--card);border:1px solid var(--ln);border-radius:12px;padding:12px 14px;box-shadow:0 12px 30px -10px rgba(0,0,0,.35);min-width:200px;display:grid;gap:9px}.lcshow label{display:flex;gap:8px;align-items:center;font-size:14px;color:var(--tx)}.lcshow input{width:auto;margin:0}
.lc a.c{color:var(--ac);text-decoration:none;font-weight:600}
@media(max-width:1000px){.lcg{grid-template-columns:1fr}.lcs{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:700px){.lcs{gap:8px}.lcs>div{padding:10px}.lcs b{font-size:23px}.lcs span{font-size:12px}.lct2 td,.lct2 th{padding:8px 6px;font-size:13px}}`;
const st=document.createElement("style");st.textContent=css;document.head.appendChild(st);

const own=()=>S.user&&S.user.role=="owner",nyd=d=>(d||new Date()).toLocaleDateString("en-CA",{timeZone:"America/New_York"});
const two=n=>String(n).padStart(2,"0"),clk=s=>{s=Math.max(0,Math.round(s));return s>=3600?Math.floor(s/3600)+":"+two(Math.floor(s/60)%60)+":"+two(s%60):Math.floor(s/60)+":"+two(s%60)};
const h12=t=>{const m=/^(\d\d):(\d\d)/.exec(t||"");return m?((+m[1]%12)||12)+":"+m[2]+(+m[1]<12?" AM":" PM"):""};
const tm=(s)=>`<span data-lcs="${s}">${clk(s+(Date.now()-CALLX.at)/1000)}</span>`;
const qn=q=>CALLX.cfg.names&&CALLX.cfg.names[q]?CALLX.cfg.names[q]:"Queue";
const fph=n=>{const d=String(n||"").replace(/\D/g,"").replace(/^1(?=\d{10}$)/,"");return d.length==10?d.slice(0,3)+"-"+d.slice(3,6)+"-"+d.slice(6):String(n||"No number")};
const hid=()=>{try{return (myPrefs().lc||{}).hide||{}}catch(e){return {}}},on=k=>!hid()[k];
/* caller = customer? by phone or cell, only for users who may open Customers; nothing is looked up on the server */
const OURS={"7189631100":1,"9292501110":1};/* our own lines are never a customer */
let CM={n:-1,t:0,m:new Map()};
function custOf(num){try{if(!upages(S.user).includes("customers"))return null;if(CM.n!=cust.length||Date.now()-CM.t>300000){const m=new Map();cust.forEach(c=>[c.phone,c.cell].forEach(p=>{const d=String(p||"").replace(/\D/g,"").slice(-10);if(d.length==10){const o=m.get(d);if(!o||(!o.active&&c.active))m.set(d,c)}}));CM={n:cust.length,t:Date.now(),m}}
 const d=String(num||"").replace(/\D/g,"").slice(-10);return d.length==10&&!OURS[d]?CM.m.get(d)||null:null}catch(e){return null}}
const who=(num,nm)=>{const c=custOf(num);return `<span class="nm">${c?`<a class="c" href="#" onclick="event.preventDefault();go('card',${Number(c.id)})">${esc(c.name)}</a>`:esc(nm||fph(num))}<div class="sub">${c||nm?esc(fph(num)):""}${c?" · customer":""}</div></span>`};
async function call(b){const {data:ss}=await sb.auth.getSession(),tok=ss&&ss.session&&ss.session.access_token;
 const r=await fetch(SB_URL+"/functions/v1/phone-live",{method:"POST",headers:{Authorization:"Bearer "+tok,apikey:SB_KEY,"Content-Type":"application/json"},body:JSON.stringify(b)});
 let j={};try{j=await r.json()}catch(e){}if(!r.ok||j.error){const e=new Error(j.error||("Error "+r.status));e.login=j.needLogin;throw e}return j}

async function pull(){if(CALLX.busy)return;CALLX.busy=1;
 try{const j=await call({action:"live"});if(j.cfg)CALLX.cfg=j.cfg;CALLX.off=!!j.off;CALLX.login=0;CALLX.err="";if(!j.off){CALLX.live=j;CALLX.at=Date.now()-(j.age||0)}}
 catch(e){CALLX.err=String(e.message||e);CALLX.login=e.login?1:0}
 CALLX.busy=0;CALLX.next=Date.now()+(CALLX.err?20:CALLX.off?60:CALLX.cfg.sec||10)*1000;if(CALLX.tab=="dash")paint()}
async function pullDay(){if(CALLX.dayBusy)return;CALLX.dayBusy=1;CALLX.dayAt=Date.now();const d=nyd();try{CALLX.day=await call({action:"report",from:d,to:d});CALLX.dayErr=""}catch(e){CALLX.dayErr=String(e.message||e)}CALLX.dayBusy=0;if(CALLX.tab=="dash")paint()}
setInterval(()=>{if(S.view!="calls"||!S.user||document.hidden)return;if(CALLX.tab!="dash")return;
 if(Date.now()>=CALLX.next)pull();if(CALLX.live&&!CALLX.err&&(on("missed")||on("first"))&&Date.now()-CALLX.dayAt>300000)pullDay();
 const n=Date.now();document.querySelectorAll("#lcroot [data-lcs]").forEach(e=>{e.textContent=clk(+e.dataset.lcs+(n-CALLX.at)/1000)});const a=document.getElementById("lcage");if(a&&CALLX.at)a.textContent=Math.max(0,Math.round((n-CALLX.at)/1000))+" s ago"},1000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&S.view=="calls"){CALLX.next=0}});

function paint(){const r=document.getElementById("lcroot");if(!r)return;const a=document.activeElement;if(a&&r.contains(a)&&/^(INPUT|SELECT)$/.test(a.tagName)&&a.type!="checkbox")return;r.innerHTML=body()}
CALLX.paint=paint;CALLX.html=()=>`<div class="lc" id="lcroot">${body()}</div>`;
CALLX.go=t=>{CALLX.tab=t;CALLX.showOpen=0;if(t=="dash")CALLX.next=0;if(t=="rep"&&!CALLX.r.v&&!CALLX.r.busy)setTimeout(()=>CALLX.pick("today"),0);if(t=="set"&&CALLX.set.has===null)setTimeout(stat,0);paint();try{urlSync()}catch(e){}};
CALLX.tog=k=>{CALLX.open[k]=!CALLX.open[k];paint()};
CALLX.show=()=>{CALLX.showOpen=!CALLX.showOpen;paint()};CALLX.box=(k,v)=>{const h=Object.assign({},hid());if(v)delete h[k];else h[k]=1;savePrefs({lc:{hide:h}});paint()};
document.addEventListener("click",e=>{if(CALLX.showOpen&&!(e.target.closest&&e.target.closest(".lcshow"))&&document.contains(e.target)){CALLX.showOpen=0;paint()}});
const drop=(k,t,note,inner)=>{const o=!!CALLX.open[k];return `<div class="lcd"><button onclick="CALLX.tog('${k}')" aria-expanded="${o}"><b>${t}</b><span class="note">${note||""}</span><span class="ar">${o?"▴":"▾"}</span></button>${o?`<div class="in">${inner()}</div>`:""}</div>`};

function body(){const t=CALLX.tab,B=(k,n)=>`<button class="${t==k?"pri":""}" onclick="CALLX.go('${k}')">${n}</button>`;
 const live=t!="dash"?"":CALLX.err?`<span class="lclive bad"><i></i>Not updating</span>`:CALLX.live&&!CALLX.off?`<span class="lclive"><i></i>Live · updated <span id="lcage">${Math.max(0,Math.round((Date.now()-CALLX.at)/1000))} s ago</span></span>`:"";
 return `<div class="lcbar">${B("dash","Dashboard")}${B("rep","Report")}${own()?B("set","Settings"):""}<span class="sp"></span>${live}${t=="dash"?`<span class="lcshow"><button onclick="CALLX.show()">Show / hide</button>${CALLX.showOpen?`<div>${BOX.map(x=>`<label><input type="checkbox" ${on(x[0])?"checked":""} onchange="CALLX.box('${x[0]}',this.checked)">${esc(/^q/.test(x[0])?x[1]+(CALLX.cfg.names[x[1]]?" · "+CALLX.cfg.names[x[1]]:""):x[1])}</label>`).join("")}</div>`:""}</span>`:""}</div>`+(t=="rep"?rep():t=="set"&&own()?sett():dash())}

/* phone state inside one queue */
const isOff=p=>/unavail|invalid|logged|unknown/i.test(p.state),isRing=p=>/ring/i.test(p.state),isFree=p=>/^not in use$/i.test(p.state),isCall=p=>!isOff(p)&&!isRing(p)&&!isFree(p)&&!/^paused$/i.test(p.state);
function dash(){
 if(CALLX.login)return `<div class="card"><b>The phone system login is needed.</b><p class="note" style="margin:6px 0 10px">${esc(CALLX.err)}</p>${own()?`<button class="pri" onclick="CALLX.go('set')">Type the login in Settings</button>`:`<span class="note">Ask the owner to type it in Live calls, Settings.</span>`}</div>`;
 if(CALLX.off)return `<div class="card"><b>Live calls is switched off.</b> <span class="note">${own()?"Turn it on in Settings.":"Ask the owner to turn it on."}</span></div>`;
 const L=CALLX.live;if(!L)return CALLX.err?`<div class="card"><p class="err" style="margin:0">${esc(CALLX.err)}</p><p class="note" style="margin:6px 0 0">Trying again every 20 seconds.</p></div>`:`<div class="card"><span class="note">Reading the phone system…</span></div>`;
 const vq=QS.filter(q=>on("q"+q)&&L.queues[q]),qs=vq.length?vq:QS.filter(q=>L.queues[q]),sum=k=>qs.reduce((a,q)=>a+L.queues[q][k],0),ph=L.phones.filter(p=>qs.some(q=>p.queues[q]));
 const W=L.waiting.filter(w=>qs.includes(w.q)).sort((a,b)=>b.wait-a.wait),nw=sum("waiting"),free=ph.filter(p=>isFree(p)&&qs.some(q=>p.queues[q]&&!p.queues[q].paused)).length,mis=sum("abandoned")+sum("noans");
 let h=CALLX.err?`<p class="err">${esc(CALLX.err)} The numbers below are from the last good update.</p>`:"";
 if(on("sum"))h+=`<div class="lcs"><div class="${nw&&!free?"hot":""}"><b>${nw}</b><span>Waiting now</span></div><div><b>${ph.filter(isCall).length}</b><span>On a call</span></div><div><b>${ph.filter(isRing).length}</b><span>Ringing</span></div><div class="${free?"":"hot"}"><b>${free}</b><span>Free</span></div><div><b>${sum("answered")}</b><span>Answered today</span></div><div><b>${mis}</b><span>Missed today</span></div></div>`;
 if(on("wait"))h+=`<div class="card"><div style="display:flex;gap:8px;align-items:baseline"><b style="font-size:17px">Callers waiting</b><span class="note">${W.length||"nobody"}</span></div>${W.map((w,i)=>`<div class="lcp"><span class="lct">${esc(qn(w.q))} ${esc(w.q)}</span>${who(w.num,w.name)}<span class="t"><b style="font-size:17px;${w.wait+(Date.now()-CALLX.at)/1000>=60?"color:var(--bad)":""}">${tm(w.wait)}</b><div class="sub">place ${w.pos}</div></span></div>`).join("")}</div>`;
 if(vq.length)h+=`<div class="lcg" style="--c:${vq.length}">${vq.map(q=>qcard(q,L)).join("")}</div>`;
 const D=CALLX.day,ds=D?D.missed.filter(m=>qs.includes(m.q)):[];
 if(on("missed"))h+=`<div class="lccard">${drop("missed","Missed today",D?ds.length+" · "+ds.filter(m=>!m.later).length+" not answered later":CALLX.dayErr?esc(CALLX.dayErr):"loading…",()=>D?missTable(ds,1):"")}</div>`;
 if(on("first"))h+=`<div class="lccard">${drop("first","First on today",D&&D.first&&D.first.length?esc(D.first[0].name)+" at "+h12(D.first[0].at):D?"nobody yet":"loading…",()=>firstList(D))}</div>`;
 return h}
function qcard(q,L){const Q=L.queues[q],P=L.phones.filter(p=>p.queues[q]),act=P.filter(p=>!p.queues[q].paused&&!isOff(p)),busyP=P.filter(p=>p.queues[q].paused&&!isOff(p)&&p.on==q&&(isCall(p)||isRing(p))),pz=P.filter(p=>p.queues[q].paused&&!isOff(p)&&!busyP.includes(p)),of=P.filter(isOff);
 const rk=p=>isCall(p)?0:isRing(p)?1:2,A=act.concat(busyP).sort((a,b)=>rk(a)-rk(b)||a.name.localeCompare(b.name)),fr=act.filter(isFree).length;
 const tag=p=>isRing(p)?`<span class="lct ring">Ringing</span>`:isFree(p)?`<span class="lct free">Free</span>`:`<span class="lct call">${/non queue/i.test(p.state)?"Other call":/hold/i.test(p.state)?"On hold":"On a call"}</span>`;
 const row=p=>`<div class="lcp">${tag(p)}<span class="nm">${esc(p.name)}<div class="sub">${!isFree(p)&&p.caller?(c=>c?esc(c.name)+" · ":"")(custOf(p.caller))+esc(fph(p.caller))+(p.on&&p.on!=q?" · queue "+esc(p.on):""):isFree(p)&&p.last!=null&&p.last<600?"last call "+(p.last?p.last+" min ago":"just now"):""}</div></span><span class="t">${isFree(p)?"":tm(p.dur)}<div class="sub">${p.queues[q].calls} today</div></span></div>`;
 return `<div class="lcq${Q.waiting&&!fr?" hot":""}"><div class="lch"><b>${esc(qn(q))}</b><span class="n">${q}</span><span class="w"><strong style="${Q.waiting?"color:var(--bad)":""}">${Q.waiting}</strong><span>waiting</span></span></div>
 <div class="lcm"><span><b>${Q.answered}</b>answered</span><span><b>${Q.abandoned+Q.noans}</b>missed</span><span><b>${clk(Q.avgWait)}</b>avg wait</span><span><b>${clk(Q.avgTalk)}</b>avg call</span></div>
 ${!act.length?`<div class="lcwarn">Nobody is on this queue</div>`:!fr?`<div class="lcwarn">Nobody is free right now</div>`:""}${A.map(row).join("")}
 ${drop("p"+q,"Paused",String(pz.length),()=>pz.length?pz.map(p=>`<div class="lcp"><span class="nm">${esc(p.name)}${isCall(p)||isRing(p)?`<div class="sub">${isRing(p)?"ringing":"on another call"}</div>`:""}</span><span class="t sub">${p.last==null?"no calls":p.last<600?"last call "+p.last+" min ago":"last call "+(p.last<2880?Math.round(p.last/60)+" h":Math.round(p.last/1440)+" days")+" ago"}</span></div>`).join(""):`<p class="note">Nobody is paused.</p>`)}
 ${of.length?drop("o"+q,"Offline",String(of.length),()=>of.map(p=>`<div class="lcp"><span class="nm">${esc(p.name)}</span></div>`).join("")):""}</div>`}
function missTable(M,today){if(!M.length)return `<p class="note">No missed calls.</p>`;const lim=CALLX.missAll?M.length:50;return `<div class="wrap"><table class="lct2"><tr><th>When</th><th>Queue</th><th>Caller</th><th class="num">Waited</th><th>What happened</th><th>Called again</th></tr>${M.slice(0,lim).map(m=>`<tr><td>${today?"":esc(m.at.slice(5,7)+"/"+m.at.slice(8,10))+" "}${h12(m.at.slice(11))}</td><td>${esc(m.q)}</td><td>${who(m.num,"")}</td><td class="num">${clk(m.wait)}</td><td>${esc(m.why)}</td><td>${m.later?`<span class="ok">Answered ${h12(m.later)}</span>`:`<span class="no">Not answered</span>`}</td></tr>`).join("")}</table></div>${M.length>lim?`<button style="margin-top:8px" onclick="CALLX.missAll=1;CALLX.paint()">Show all ${M.length}</button>`:""}`}
function firstList(D){if(!D||!D.first)return "";return (D.first.length?D.first.map(f=>`<div class="lcp"><span class="nm">${esc(f.name)}</span><span class="t">${h12(f.at)}<div class="sub">${esc(f.q)}</div></span></div>`).join(""):`<p class="note">Nobody took off pause yet today.</p>`)+`<p class="note" style="margin:6px 0 0">First time each person took off pause today. Updated every 5 minutes.</p>`}

/* ===== Report ===== */
CALLX.pick=p=>{const d=new Date(nyd()+"T12:00:00"),f=x=>x.getFullYear()+"-"+two(x.getMonth()+1)+"-"+two(x.getDate()),a=new Date(d),b=new Date(d);
 if(p=="yest"){a.setDate(a.getDate()-1);b.setDate(b.getDate()-1)}else if(p=="week")a.setDate(a.getDate()-a.getDay());else if(p=="month")a.setDate(1);else if(p=="lmonth"){a.setDate(1);a.setMonth(a.getMonth()-1);b.setDate(0)}
 CALLX.r.pick=p;CALLX.r.from=f(a);CALLX.r.to=f(b);run()};
CALLX.dates=()=>{const a=document.getElementById("lc_f").value,b=document.getElementById("lc_t").value;CALLX.r.pick="";CALLX.r.from=a;CALLX.r.to=b;if(!a||!b||a>b){CALLX.r.err="Pick a from date and a to date.";document.activeElement&&document.activeElement.blur();paint();return}document.activeElement&&document.activeElement.blur();run()};
CALLX.rq=q=>{CALLX.r.q=q;paint()};CALLX.who=n=>{CALLX.r.who=CALLX.r.who==n?"":n;paint()};
async function run(){const R=CALLX.r,k=R.from+R.to;R.busy=1;R.err="";R.key=k;paint();try{const v=await call({action:"report",from:R.from,to:R.to});if(R.key!=k)return;R.v=v}catch(e){if(R.key!=k)return;R.v=null;R.err=String(e.message||e)}R.busy=0;paint()}
CALLX.run=run;
function rep(){const R=CALLX.r,v=R.v,qs=R.q=="all"?QS:[R.q],B=(k,n)=>`<button class="${R.pick==k?"on":""}" onclick="CALLX.pick('${k}')">${n}</button>`;
 let h=`<div class="card"><div class="lcbar" style="margin-bottom:10px">${B("today","Today")}${B("yest","Yesterday")}${B("week","This week")}${B("month","This month")}${B("lmonth","Last month")}</div>
 <div class="lcbar" style="margin:0"><label style="display:flex;align-items:center;gap:6px">From <input type="date" id="lc_f" value="${esc(R.from)}" style="width:auto;margin:0"></label><label style="display:flex;align-items:center;gap:6px">To <input type="date" id="lc_t" value="${esc(R.to)}" style="width:auto;margin:0"></label><button class="pri" onclick="CALLX.dates()">Show</button><span class="sp"></span>${["all"].concat(QS).map(q=>`<button class="${R.q==q?"on":""}" onclick="CALLX.rq('${q}')">${q=="all"?"All queues":esc(q+(CALLX.cfg.names[q]?" · "+CALLX.cfg.names[q]:""))}</button>`).join("")}</div></div>`;
 if(R.err)h+=`<p class="err">${esc(R.err)}</p>`;if(R.busy)return h+`<div class="card"><span class="note">Making the report…</span></div>`;if(!v)return h;
 const T={rec:0,ans:0,mis:0,wait:0,talk:0};qs.forEach(q=>{const x=v.queues[q];if(x){T.rec+=x.rec;T.ans+=x.ans;T.mis+=x.hung+x.noans;T.wait+=x.wait;T.talk+=x.talk}});
 const one=v.from==v.to,U=Object.keys(v.users).map(n=>{const o={n,c:0,talk:0,wait:0,q:v.users[n].q,days:v.users[n].days};qs.forEach(q=>{const s=o.q[q];if(s){o.c+=s.n;o.talk+=s.talk;o.wait+=s.wait}});return o}).filter(o=>o.c).sort((a,b)=>b.c-a.c),mx=U.length?U[0].c:1,fo=n=>{const f=(v.first||[]).find(x=>x.name==n);return f?h12(f.at):""};
 h+=`<div class="lcs" style="--c:5"><div><b>${T.rec}</b><span>Calls</span></div><div><b>${T.ans}</b><span>Answered</span></div><div><b>${T.mis}</b><span>Missed${T.rec?" ("+Math.round(T.mis/T.rec*100)+"%)":""}</span></div><div><b>${clk(T.rec?T.wait/T.rec:0)}</b><span>Avg wait</span></div><div><b>${clk(T.ans?T.talk/T.ans:0)}</b><span>Avg call</span></div><div><b>${U.length}</b><span>Users answered</span></div></div>`;
 h+=`<div class="card"><b style="font-size:17px">Answered by user</b> <span class="note">${esc(v.from==v.to?v.from:v.from+" to "+v.to)}</span>${U.length?`<div class="wrap" style="margin-top:8px"><table class="lct2"><tr><th>User</th><th class="num">Answered</th>${qs.length>1?qs.map(q=>`<th class="num">${esc(CALLX.cfg.names[q]||"")} ${q}</th>`).join(""):""}<th class="num">Share</th><th class="num">Talk time</th><th class="num">Avg call</th><th class="num">Caller waited</th>${one?`<th class="num">First on</th>`:""}</tr>
 ${U.map((o,i)=>`<tr${one?"":` class="row" onclick="CALLX.who(CALLX._u[${i}])"`}><td style="min-width:130px"><b>${esc(o.n)}</b><div class="lcbarx" style="width:${Math.max(3,Math.round(o.c/mx*100))}%"></div></td><td class="num"><b>${o.c}</b></td>${qs.length>1?qs.map(q=>`<td class="num">${o.q[q]?o.q[q].n:"–"}</td>`).join(""):""}<td class="num">${Math.round(o.c/T.ans*100)}%</td><td class="num">${clk(o.talk)}</td><td class="num">${clk(o.talk/o.c)}</td><td class="num">${clk(o.wait/o.c)}</td>${one?`<td class="num">${fo(o.n)}</td>`:""}</tr>${!one&&R.who==o.n?`<tr><td colspan="9" style="white-space:normal;background:var(--bg)"><b>By day</b> <span class="note">(all queues)</span><div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${Object.keys(o.days).sort().map(d=>`<span class="tag">${+d.slice(5,7)}/${+d.slice(8)} · <b>${o.days[d]}</b></span>`).join("")}</div></td></tr>`:""}`).join("")}
 <tr class="tot"><td>Total</td><td class="num">${T.ans}</td>${qs.length>1?qs.map(q=>`<td class="num">${v.queues[q]?v.queues[q].ans:0}</td>`).join(""):""}<td></td><td class="num">${clk(T.talk)}</td><td class="num">${clk(T.ans?T.talk/T.ans:0)}</td><td></td>${one?"<td></td>":""}</tr></table></div>${one?"":`<p class="note" style="margin:8px 0 0">Click a user to see each day.</p>`}`:`<p class="note">No answered calls in these dates.</p>`}</div>`;
 CALLX._u=U.map(o=>o.n);
 const M=v.missed.filter(m=>qs.includes(m.q)),HH={};qs.forEach(q=>{const x=v.hours[q]||{};Object.keys(x).forEach(k=>{(HH[k]=HH[k]||[0,0])[0]+=x[k][0];HH[k][1]+=x[k][1]})});
 h+=`<div class="lccard">${drop("rh","By hour","answered and missed",()=>`<div class="wrap"><table class="lct2"><tr><th>Hour</th><th class="num">Answered</th><th class="num">Missed</th><th class="num">Missed %</th></tr>${Object.keys(HH).sort().map(k=>`<tr><td>${h12(k+":00")}</td><td class="num">${HH[k][0]}</td><td class="num">${HH[k][1]}</td><td class="num">${Math.round(HH[k][1]/(HH[k][0]+HH[k][1])*100)}%</td></tr>`).join("")}</table></div>`)}</div>`;
 h+=`<div class="lccard">${drop("rm","Missed calls",String(T.mis),()=>(v.missedAll>v.missed.length?`<p class="note">Showing the latest ${v.missed.length} missed calls of all queues.</p>`:"")+missTable(M,one))}</div>`;
 return h}

/* ===== Settings (owner) ===== */
async function stat(){try{const j=await call({action:"status"});CALLX.cfg=j.cfg;CALLX.set.has=j.hasLogin}catch(e){CALLX.set.err=String(e.message||e)}paint()}
CALLX.saveLogin=async()=>{const u=document.getElementById("lc_u"),p=document.getElementById("lc_p"),a=u.value.trim(),b=p.value;CALLX.set.msg="";CALLX.set.err="";if(!a||!b){CALLX.set.err="Type the user and the password.";document.activeElement.blur();paint();return}
 document.activeElement&&document.activeElement.blur();CALLX.set.busy=1;paint();try{await call({action:"setlogin",user:a,pass:b});CALLX.set.has=true;CALLX.set.msg="Connected. The login is saved on the server and cannot be seen again.";CALLX.next=0;CALLX.err="";CALLX.login=0;CALLX.dayAt=0}catch(e){CALLX.set.err=String(e.message||e)}CALLX.set.busy=0;paint()};
CALLX.saveCfg=async()=>{const g=i=>document.getElementById(i),c={on:g("lc_on").checked,sec:+g("lc_s").value,names:{}};QS.forEach(q=>c.names[q]=g("lc_n"+q).value.trim());CALLX.set.msg="";CALLX.set.err="";document.activeElement&&document.activeElement.blur();
 try{const j=await call({action:"setcfg",cfg:c});CALLX.cfg=j.cfg;CALLX.set.msg="Saved.";CALLX.next=0}catch(e){CALLX.set.err=String(e.message||e)}paint()};
function sett(){const s=CALLX.set,c=CALLX.cfg;if(s.has===null&&!s.err)return `<div class="card"><span class="note">Checking…</span></div>`;
 return `${s.msg?`<p class="msg">${esc(s.msg)}</p>`:""}${s.err?`<p class="err">${esc(s.err)}</p>`:""}
 <div class="card"><h2 style="margin:0 0 4px">Phone system login</h2><p class="note" style="margin:0 0 10px">${s.has?"Saved. Type a new one only to replace it.":"Not saved yet. Type the user and password of the phone dashboard."} It is kept on the server and never shown again. The phone dashboard is not a secure (https) page, so use a password that is not used anywhere else.</p>
 <div class="bar" style="flex-wrap:wrap"><input id="lc_u" placeholder="User" autocomplete="off" style="max-width:220px"><input id="lc_p" type="password" placeholder="Password" autocomplete="new-password" style="max-width:220px"><button class="pri" onclick="CALLX.saveLogin()" ${s.busy?"disabled":""}>${s.busy?"Checking…":"Save login"}</button></div></div>
 <div class="card"><h2 style="margin:0 0 10px">Live calls</h2><label style="display:flex;gap:8px;align-items:center;font-size:15px;color:var(--tx)"><input type="checkbox" id="lc_on" style="width:auto;margin:0" ${c.on?"checked":""}> On</label>
 <label style="max-width:240px;margin-top:10px">Refresh every<select id="lc_s">${[5,10,30].map(n=>`<option value="${n}"${n==c.sec?" selected":""}>${n} seconds</option>`).join("")}</select></label>
 <div class="grid" style="margin-top:10px;max-width:700px">${QS.map(q=>`<label>Name for ${q}<input id="lc_n${q}" maxlength="30" value="${esc(c.names[q]||"")}"></label>`).join("")}</div><button class="pri" style="margin-top:12px" onclick="CALLX.saveCfg()">Save</button></div>`}
if(LC_TAB0){const t0=LC_TAB0;LC_TAB0="";CALLX.go(t0)}
if(S.view=="calls")render();
})();
