const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, '..', 'page-alarm.user.js');
// Fixed test hours, so editing your own hours in the script never breaks the tests
const HOURS = /const LECTURES = \[[\s\S]*?\n  \];/;
const raw = fs.readFileSync(file, 'utf8');
if (!HOURS.test(raw)) throw Error('LECTURES block not found');
const src0 = raw.replace(HOURS, `const LECTURES = [
    { day: 3, start: '09:20', end: '11:40' },
    { day: 4, start: '09:20', end: '11:40' },
  ];`);
const WAIT = `<header>Guest Not signed in Keep awake</header><main><h1><span style="text-transform:uppercase">Waiting</span> <span>for lect’s presentation to</span> <span>Start<i id=d></i></span></h1></main>
<script>window.iv=setInterval(()=>{const d=document.getElementById('d');if(d)d.textContent=d.textContent.length>2?'':d.textContent+'.'},300)</script>`;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let bad=0; const ok=(n,c,x)=>{ if(!c)bad++; console.log(c?'PASS':'FAIL',n,c?'':JSON.stringify(x)); };
(async()=>{
 const b=await chromium.launch();
 async function mk({src=src0,body=WAIT,time='2027-01-06T10:00:00',path='/lect',topic='t'}={}){
  const ctx=await b.newContext({timezoneId:'Asia/Jerusalem'}); const p=await ctx.newPage();
  const log=[]; const st={fail:false,body,loads:0,dialogs:0,store:{topic}};
  p.on('dialog',d=>{st.dialogs++;st.answer===null?d.dismiss():d.accept(st.answer)}); p.on('pageerror',e=>{log.push({err:e.message})});
  await p.clock.install({time:new Date(time+'+02:00')});
  await ctx.route('**/*',r=>{st.loads++;r.fulfill({contentType:'text/html; charset=utf-8',body:'<body>'+st.body+'</body>'})});
  await p.exposeFunction('__send',o=>{log.push({...o,failed:st.fail});return st.fail?0:200});
  await p.exposeFunction('__set',(k,v)=>{st.store[k]=v});
  const run=async()=>{ await p.evaluate(([s,store])=>{ window.GM_getValue=(k,d)=>store[k]||d; window.GM_setValue=(k,v)=>window.__set(k,v);
    window.__menu={}; window.GM_registerMenuCommand=(n,f)=>window.__menu[n]=f;
    window.GM_xmlhttpRequest=o=>window.__send({m:o.method,u:o.url,h:o.headers,d:o.data}).then(c=>c?o.onload({status:c}):o.onerror());
    (0,eval)(s)},[src,st.store]).catch(e=>{ if(!/context was destroyed|navigation/i.test(e.message)) throw e;}); };
  p.on('load',()=>run().catch(e=>log.push({err:e.message})));
  await p.goto('https://pe.app'+path); await sleep(200);
  const adv=async s=>{ for(let i=0;i<s;i+=5){ await p.clock.runFor(5000); await sleep(15);} await sleep(80); };
  const set=h=>p.evaluate(h=>{document.querySelector('main').innerHTML=h},h);
  const titles=()=>log.filter(l=>!l.failed&&l.h&&l.h.Title&&!l.h.In).map(l=>l.h.Title);
  return {p,log,st,adv,set,titles,ctx};
 }
 const Q=(q,n)=>`<h2>${q}</h2><p>alpha beta gamma</p><p id=c>${n} responses</p><p>Responding as Guest</p>`;
 let t=await mk(); await t.adv(30);
 ok('armed + lecture start only',JSON.stringify(t.titles())==='["Poll alarm armed","Lecture watch started"]',t.log);
 await t.set(Q('What is the Fourier transform of a box?',0)); await t.adv(5);
 ok('question urgent',t.titles().at(-1)==='Poll question open'&&t.log.at(-1).h.Priority==='urgent',t.titles());
 let n=t.titles().length; for(let i=1;i<10;i++){await t.set(Q('What is the Fourier transform of a box?',i));await t.adv(5);} 
 ok('counter does not repeat',t.titles().length===n,t.titles());
 await t.set(Q('Which system here is causal and stable today?',0)); await t.adv(5);
 ok('next question alerts',t.titles().length===n+1&&t.titles().at(-1)==='Poll question open',t.titles());
 await t.set(Q('Which system here is causal and stable today?',0).replace(/Which.*today\?/,'שאלה חדשה לגמרי בנושא אחר ומערכות')); await t.adv(5);
 ok('Hebrew question alerts',t.titles().length===n+2,t.titles());
 await t.set('<h1>Waiting for lect’s presentation to Start</h1>'); await t.adv(5);
 await t.set(Q('שאלה חדשה לגמרי בנושא אחר ומערכות',0)); await t.adv(5);
 ok('same question reopened alerts',t.titles().length===n+3,t.titles()); ok('no page errors',!t.log.some(l=>l.err),t.log.filter(l=>l.err));

 t=await mk(); await t.adv(10); await t.set('<h2>Enter your name</h2>'); await t.adv(10);
 ok('guest screen -> probably open',t.titles().at(-1)==='Poll probably open',t.titles());
 t=await mk(); await t.adv(10); await t.set(''); await t.adv(30); n=t.titles().length; await t.adv(30);
 ok('blank page -> problem once',n===2&&t.titles().length===3&&t.titles().at(-1)==='Check the poll tab',t.titles()); await t.adv(120); ok('problem not repeated',t.titles().length===3,t.titles());
 t=await mk(); await t.adv(10); t.st.fail=true; await t.set(Q('Lost network question',0)); await t.adv(60); t.st.fail=false; await t.adv(120);
 ok('retry delivers exactly once',t.titles().filter(x=>x==='Poll question open').length===1,t.log);
 t=await mk(); await t.adv(1500);
 ok('refreshes while waiting',t.st.loads>=3,t.st); ok('refresh adds no alerts',t.titles().length===2,t.titles());
 let beats=t.log.filter(l=>l.h&&l.h.In); ok('heartbeats ~every 3 min',beats.length>=8&&beats.length<=10&&beats[0].u.endsWith('/t/watcher-heartbeat'),beats.length);
 t.st.body=`<main>${Q('Opened during refresh',0)}</main>`; await t.p.reload(); await t.adv(10);
 ok('question present at load alerts',t.titles().at(-1)==='Poll question open',t.titles()); n=t.titles().length; await t.p.reload(); await t.adv(10); ok('reload does not repeat it',t.titles().length===n,t.titles());
 t=await mk({time:'2027-01-06T11:38:00'}); await t.adv(300);
 ok('heartbeat cancelled at end',t.log.some(l=>l.m==='DELETE')&&t.log.at(-1).m==='DELETE',t.log);
 t=await mk({time:'2027-01-05T10:00:00'}); await t.adv(60); ok('no heartbeat on Tuesday',!t.log.some(l=>l.h&&l.h.In),t.log);
 t=await mk({time:'2027-01-07T09:18:00'}); await t.adv(180); ok('starts itself Thursday 09:20',t.titles().includes('Lecture watch started'),t.titles());
 t=await mk({path:'/'}); await t.adv(60); ok('home page ignored',t.log.length===0,t.log);
 t=await mk({topic:''}); await t.adv(10); ok('first run makes random topic',t.st.dialogs===1&&/^poll-[0-9a-f]{24}$/.test(t.st.store.topic),t.st.store);
 t=await mk({topic:'old'}); await t.adv(10);
 const ch=async a=>{t.st.answer=a; await t.p.evaluate(()=>window.__menu['Change my ntfy topic']()); await sleep(100);};
 await ch(null); await ch('bad topic!'); ok('cancel/invalid keep topic',t.st.store.topic==='old',t.st.store);
 await ch('  new-topic_123 '); ok('topic changed and stored',t.st.store.topic==='new-topic_123',t.st.store);
 ok('old heartbeat cancelled',t.log.some(l=>l.m==='DELETE'&&l.u==='https://ntfy.sh/old/watcher-heartbeat'),t.log);
 ok('new heartbeat + confirmation on new topic',t.log.some(l=>l.h&&l.h.In&&l.u.includes('/new-topic_123/'))&&t.log.some(l=>l.h&&l.h.Title==='Topic changed'&&l.u.endsWith('/new-topic_123')),t.log);
 const k=t.log.length; await t.set(Q('After the change question',0)); await t.adv(5); ok('alerts use new topic',t.log.length>k&&t.log.slice(k).every(l=>l.u.includes('/new-topic_123')),t.log.slice(k));
 console.log(bad?bad+' FAILED':'ALL PASS'); await b.close(); process.exit(bad?1:0);
})().catch(e=>{console.error(e);process.exit(1)});
