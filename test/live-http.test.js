const test=require('node:test');
const a=require('node:assert/strict');
const {request}=require('node:http');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {spawn}=require('node:child_process');
const {join}=require('node:path');
const {monotonic}=require('../src/sources');
const {locateEvent}=require('../src/monitor');
const Lab=require('../src/lab');
const root=join(__dirname,'..');
const config={model:'pinch',mu:0.6,load_N:3,limit_N:8,limit_Pa:120000,rate_N_s:2,factor:1.4};
async function launch(t,...args){
  const child=spawn(process.execPath,['tools/live.js','--port','0',...args],{cwd:root});
  let errors='';child.stderr.on('data',b=>{ errors+=b; });
  t.after(async()=>{
    if(child.exitCode===null && child.signalCode===null){
      const close=once(child,'close');child.kill();await close;
    }
    a.equal(errors,'');
  });
  const [chunk]=await once(child.stdout,'data',{signal:AbortSignal.timeout(3500)});
  const url=String(chunk).trim();a.match(url,/^http:\/\/127\.0\.0\.1:\d+$/);
  const send=r=>child.stdin.write(JSON.stringify(r)+'\n');
  const read=async(path='/status.json')=>(await fetch(url+path)).json();
  async function until(condition){
    const deadline=monotonic()+2600;
    let s;
    do {s=await read();if(condition(s))return s;await delay(10);}while(monotonic()<deadline);
    a.fail(JSON.stringify([s.health,s.reason,s.count]));
  }
  return {child,url,send,read,until};
}
test('loopback server rejects alien origins, methods, hosts, and arbitrary paths',async t=>{
  const {url}=await launch(t,'--stdin');
  for(const [path,status,opts] of [['/src/grip.js',404],['/private',404],['/status.json',403,{headers:{Origin:'https://outside.invalid'}}],['/events',405,{method:'POST'}],['/recording.json',404],['/offline',200]]){
    const response=await fetch(url+path,opts);a.equal(response.status,status);await response.body?.cancel();
  }
  const status=await new Promise((resolve,reject)=>request(url+'/events.json',{headers:{Host:'outside.invalid'}},res=>{
    res.resume();resolve(res.statusCode);
  }).on('error',reject).end());
  a.equal(status,403);
});
test('independent watchdog sends stale event while pipe stays open; files remain replayable',async t=>{
  const {url,send,read,until}=await launch(t,'--stdin');
  const feed=await fetch(url+'/events',{signal:AbortSignal.timeout(3500)});
  a.equal(feed.headers.get('content-type'),'text/event-stream');
  send({version:1,config,clock:'monotonic'});
  const f=Lab.frame(config,monotonic(),4);send(f);
  a.ok((await until(s=>s.health==='LIVE')).result.next_N);
  send({heartbeat:true});
  let text='';
  for await(const bytes of feed.body){text+=Buffer.from(bytes).toString();if(text.includes('"health":"STALE"'))break;}
  const r=await read();a.equal(r.result,null);a.equal(r.count,1);a.ok(r.age_ms>100);
  const rec=await read('/recording.json');a.equal(rec.frames.length,1);
  a.deepEqual(Lab.replay(rec),Lab.replay({version:1,config,frames:[f]}));
  a.ok((await read('/events.json')).events.some(e=>e.reason==='SILENCE'));
  send({version:1,config,clock:'monotonic',epoch:2});send({...Lab.frame(config,monotonic(),4),epoch:2});
  const s=await until(x=>x.session===2 && x.count===1);a.equal(s.previous,true);
  a.equal((await read('/previous.json')).capture.session,1);
});
test('two clients, one unread, do not block a healthy stream',async t=>{
  const {url,until}=await launch(t,'--scenario','pour');
  const slow=await fetch(url+'/events');const fast=await fetch(url+'/events',{signal:AbortSignal.timeout(4000)});
  let text='';for await(const part of fast.body){text+=Buffer.from(part).toString();if(text.split('data: ').length>5)break;}
  a.ok(text.includes('"source":"synthetic"'));
  const s=await until(x=>x.count>18);a.equal(s.health,'LIVE');a.ok(s.result.load_N>2.943);
  await slow.body.cancel();
});
test('file reaches EOF and preserves original sample times; invalid input cannot remain live',async t=>{
  const f=await launch(t,'--file','examples/mixed.jsonl');
  const r=await f.until(s=>s.health==='EOF');a.equal(r.count,4);a.equal(r.result,null);
  const clip=await f.read('/recording.json');a.deepEqual(Lab.replay(clip),Lab.replay(require('../examples/mixed.json')));
  const x=await launch(t,'--stdin');x.child.stdin.write('bad json\n');
  a.equal((await x.until(s=>s.health==='FAULT')).reason,'JSON');
});

test('live assets share an origin; offline build is unchanged and independent',async t=>{
  const {url}=await launch(t,'--stdin');
  for(const path of ['/','/live.js','/live.css','/offline']){
    const res=await fetch(url+path);a.equal(res.status,200);
    const body=await res.text();a.ok(body.length>300);
    if(path==='/')a.match(res.headers.get('content-security-policy'),/connect-src 'self'/);
    if(path==='/offline')a.ok(!body.includes('EventSource('));
  }
});

test('HTTP events and recordings align sequence gaps to the exact 1-based frame across reconnect',async t=>{
  const {send,read,until}=await launch(t,'--stdin');
  send({version:1,config,clock:'monotonic'});
  const t0=monotonic();
  send({...Lab.frame(config,t0,4),seq:4});
  await until(s=>s.count===1 && s.health==='LIVE');
  await delay(25);
  const t1=monotonic();
  send({...Lab.frame(config,t1,4),seq:7});
  const s1=await until(s=>s.count===2 && s.lost===2);
  a.equal(s1.first_frame_no,1);
  const ev1=await read('/events.json');
  const gap=ev1.events.find(e=>e.reason==='MISSING_SEQUENCE');
  a.ok(gap);a.equal(gap.frame_no,2);a.equal(gap.seq,7);a.equal(gap.missing,2);
  const rec1=await read('/recording.json');
  a.equal(rec1.capture.first_frame_no,1);
  a.deepEqual(locateEvent(rec1,gap),{locatable:true,index:1,clip_frame_no:2,frame_no:2,t_ms:rec1.frames[1].t_ms});

  await until(s=>s.health==='STALE');
  send({version:1,config,clock:'monotonic',epoch:2});
  send({...Lab.frame(config,monotonic(),4),epoch:2,seq:1});
  const s2=await until(s=>s.session===2 && s.count===1 && s.health==='LIVE');
  a.deepEqual(s2.previous_range,{session:1,first_frame_no:1,last_frame_no:2});
  const rec2=await read('/recording.json'), prev=await read('/previous.json');
  a.deepEqual(locateEvent(rec2,gap),{locatable:false,reason:'SESSION_MISMATCH'});
  a.deepEqual(locateEvent(prev,gap),{locatable:true,index:1,clip_frame_no:2,frame_no:2,t_ms:prev.frames[1].t_ms});
});

test('read-only /semantic.json respects live lease and /showcase serves zero-script CSP portal',async t=>{
  const {url,send,until}=await launch(t,'--stdin');
  const pre=await fetch(url+'/semantic.json');
  a.equal(pre.status,404);
  const shPost=await fetch(url+'/showcase',{method:'POST'});
  a.equal(shPost.status,405);
  const shAlien=await fetch(url+'/showcase',{headers:{Origin:'https://evil.invalid'}});
  a.equal(shAlien.status,403);
  const sh=await fetch(url+'/showcase');
  a.equal(sh.status,200);
  a.match(sh.headers.get('content-security-policy'),/default-src 'none'/);
  const shBody=await sh.text();
  a.ok(shBody.includes('Tactile Grip Lab') && !shBody.includes('<script'));

  send({version:1,config,clock:'monotonic'});
  send(Lab.frame(config,monotonic(),4));
  await until(s=>s.health==='LIVE' && s.semantic && s.array_health);
  const semRes=await fetch(url+'/semantic.json');
  a.equal(semRes.status,200);
  const sem=await semRes.json();
  a.equal(sem.health,'LIVE');
  a.ok(sem.semantic.token_string.includes('<STATE:'));
  a.ok(sem.semantic.token_string.includes('<HEALTH:'));
  a.ok(sem.semantic.token_string.includes('<PRED:'));
  a.ok(sem.worldmodel && typeof sem.worldmodel.status==='string');
  a.equal(sem.array_health.health_score,100);

  await until(s=>s.health==='STALE');
  const staleSem=await fetch(url+'/semantic.json');
  a.equal(staleSem.status,404,'stale session must not serve live semantic tokens');
});
