#!/usr/bin/env node
// Repeatable zero-dependency headless Chrome E2E verification for live & offline workbenches.
// Uses Node.js 24 built-in WebSocket + local Chrome/Chromium CDP over loopback only.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {monotonic}=require('../src/sources');
const {locateEvent}=require('../src/monitor');
const Lab=require('../src/lab');

const root=path.resolve(__dirname,'..');
const config={model:'pinch',mu:0.6,load_N:2.943,limit_N:8,limit_Pa:120000,rate_N_s:2,factor:1.4};

function parseOptions(){
  const args=process.argv.slice(2);
  let shots=null,chrome=process.env.CHROME_BIN||null;
  for(let i=0;i<args.length;i++){
    if(args[i]==='--screenshots' && args[i+1]){shots=path.resolve(args[++i]);}
    else if(args[i]==='--chrome' && args[i+1]){chrome=args[++i];}
    else throw new Error('Usage: node tools/verify-browser.js [--screenshots DIR] [--chrome PATH]');
  }
  return {shots,chrome};
}

function findChrome(preferred){
  const candidates=[preferred,'google-chrome','chromium','chromium-browser',
    '/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].filter(Boolean);
  for(const bin of candidates){
    const r=spawnSync(bin,['--version'],{encoding:'utf8',timeout:3000});
    if(r.status===0)return {bin,version:(r.stdout||r.stderr).trim()};
  }
  throw new Error('No headless Chrome/Chromium executable found (set --chrome or CHROME_BIN)');
}

async function launchChrome(bin){
  const userData=fs.mkdtempSync(path.join(os.tmpdir(),'tactile-chrome-'));
  const child=spawn(bin,[
    '--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
    '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    `--user-data-dir=${userData}`,'about:blank'
  ],{stdio:['ignore','pipe','pipe']});
  let stderr='';
  const wsUrl=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error(`Chrome CDP timeout: ${stderr}`)),10000);
    const scan=chunk=>{
      stderr+=chunk.toString('utf8');
      const m=stderr.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s]+)/);
      if(m){clearTimeout(timer);resolve(m[1]);}
    };
    child.stderr.on('data',scan);
    child.once('exit',code=>{clearTimeout(timer);reject(new Error(`Chrome exited (${code}): ${stderr}`));});
  });
  const base=`http://${new URL(wsUrl).host}`;
  async function close(){
    if(child.exitCode===null && child.signalCode===null){
      const done=once(child,'close');child.kill();await done;
    }
    fs.rmSync(userData,{recursive:true,force:true});
  }
  return {base,close};
}

async function openTab(cdpBase){
  const res=await fetch(`${cdpBase}/json/new?about:blank`,{method:'PUT'});
  const target=await res.json();
  const ws=new WebSocket(target.webSocketDebuggerUrl);
  await once(ws,'open');
  let nextId=1;
  const pending=new Map(),errors=[];
  ws.addEventListener('message',ev=>{
    const msg=JSON.parse(ev.data);
    if(msg.id && pending.has(msg.id)){
      const {resolve,reject}=pending.get(msg.id);pending.delete(msg.id);
      if(msg.error)reject(new Error(`${msg.error.code}: ${msg.error.message}`));
      else resolve(msg.result);
    } else if(msg.method==='Runtime.exceptionThrown'){
      errors.push(msg.params.exceptionDetails.text||JSON.stringify(msg.params.exceptionDetails));
    } else if(msg.method==='Runtime.consoleAPICalled' && msg.params.type==='error'){
      errors.push(msg.params.args.map(a=>a.value??a.description).join(' '));
    }
  });
  function send(method,params={}){
    return new Promise((resolve,reject)=>{
      const id=nextId++;pending.set(id,{resolve,reject});
      ws.send(JSON.stringify({id,method,params}));
    });
  }
  await send('Page.enable');
  await send('Runtime.enable');
  async function evalJS(expression){
    const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw new Error(r.exceptionDetails.text||'JS exception');
    return r.result?.value;
  }
  async function setViewport(width,height){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
  }
  async function goto(url){
    await send('Page.navigate',{url});
    await waitFor(async()=>await evalJS('document.readyState==="complete"'),5000,'page load');
  }
  async function screenshot(file,full=false){
    if(!file)return;
    const {data}=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:full});
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,Buffer.from(data,'base64'));
  }
  async function close(){
    ws.close();
    await fetch(`${cdpBase}/json/close/${target.id}`).catch(()=>{});
  }
  return {send,evalJS,setViewport,goto,screenshot,errors,close};
}

async function waitFor(fn,timeoutMs,label){
  const deadline=monotonic()+timeoutMs;
  let last;
  while(monotonic()<deadline){
    last=await fn();
    if(last)return last;
    await delay(25);
  }
  throw new Error(`Timed out waiting for ${label} (last=${JSON.stringify(last)})`);
}

async function startLive(...args){
  const child=spawn(process.execPath,['tools/live.js','--port','0',...args],{cwd:root});
  let stderr='';child.stderr.on('data',d=>{stderr+=d;});
  const [chunk]=await once(child.stdout,'data',{signal:AbortSignal.timeout(4000)});
  const url=String(chunk).trim();
  const stop=async()=>{
    if(child.exitCode===null && child.signalCode===null){
      const done=once(child,'close');child.kill();await done;
    }
    return stderr;
  };
  return {child,url,stop};
}

async function verifyLiveLifecycle(cdpBase,viewport,shotsDir){
  const tag=viewport.width>=1000?'desktop':'narrow';
  const tab=await openTab(cdpBase);
  const srv=await startLive('--stdin');
  const sendRow=row=>srv.child.stdin.write(JSON.stringify(row)+'\n');
  let keepAlive=true;
  try {
    await tab.setViewport(viewport.width,viewport.height);
    await tab.goto(srv.url+'/');

    // 1. Session 1: feed frame 1 (seq 4) + frame 2 (seq 7, gap=2), keep alive briefly to inspect LIVE UI.
    sendRow({version:1,config,clock:'monotonic'});
    const t0=monotonic();
    sendRow({...Lab.frame(config,t0,4),seq:4});
    await delay(25);
    const t1=monotonic();
    sendRow({...Lab.frame(config,t1,4),seq:7});
    let seq=8,lastFrameAt=t1;
    const feeder=(async()=>{
      while(keepAlive){
        await delay(25);
        if(!keepAlive)break;
        lastFrameAt=monotonic();
        sendRow({...Lab.frame(config,lastFrameAt,4),seq:seq++});
      }
    })();

    const liveState=await waitFor(()=>tab.evalJS(`(()=>{
      const sig=document.getElementById('signal')?.dataset.state;
      const adv=document.getElementById('advice')?.textContent?.trim();
      const log=[...document.querySelectorAll('#log li')].map(li=>li.textContent);
      const canvases=[...document.querySelectorAll('#maps canvas')];
      const drawn=Number(document.getElementById('drawn')?.textContent||'0');
      const hLive=document.getElementById('hLive')?.textContent?.trim()||'';
      const wmLive=document.getElementById('wmLive')?.textContent?.trim()||'';
      const vlaLive=document.getElementById('vlaLive')?.textContent?.trim()||'';
      if(sig!=='LIVE' || !adv || adv==='—' || canvases.length<2 || drawn<2 || !hLive.includes('100分') || !wmLive.includes('200ms') || !vlaLive.includes('<STATE:') || !vlaLive.includes('<PRED:')) return null;
      const px=canvases[0].getContext('2d').getImageData(0,0,canvases[0].width,canvases[0].height).data;
      let nonWhite=0;for(let i=0;i<px.length;i+=4)if(px[i]<240||px[i+1]<240||px[i+2]<240)nonWhite++;
      return {sig,adv,log,hLive,vlaLive,nonWhite,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),4000,`${tag} LIVE state`);

    assert.equal(liveState.overflow,false,`horizontal overflow on ${tag} live page`);
    assert.ok(liveState.nonWhite>100,`canvas should render heatmap on ${tag}`);
    assert.ok(liveState.log.some(line=>line.includes('#1 · 第 2 帧') && line.includes('源序号 7') && line.includes('缺失 2 帧')),
      `missing expected gap event in UI log: ${JSON.stringify(liveState.log)}`);
    if(shotsDir)await tab.screenshot(path.join(shotsDir,`live-${tag}-active.png`));

    // Cross-check /events.json vs /recording.json.
    const ev1=await (await fetch(srv.url+'/events.json')).json();
    const rec1=await (await fetch(srv.url+'/recording.json')).json();
    const gapEv=ev1.events.find(e=>e.reason==='MISSING_SEQUENCE');
    assert.ok(gapEv);
    const loc1=locateEvent(rec1,gapEv);
    assert.equal(loc1.locatable,true);assert.equal(loc1.index,1);assert.equal(loc1.frame_no,2);

    // 2. Stop frames, send heartbeat only -> must enter STALE and withdraw advice.
    keepAlive=false;await feeder;
    sendRow({heartbeat:true});
    const staleState=await waitFor(()=>tab.evalJS(`(()=>{
      const sig=document.getElementById('signal')?.dataset.state;
      const adv=document.getElementById('advice')?.textContent?.trim();
      const hist=!document.getElementById('history')?.hidden;
      const vla=document.getElementById('vlaLive')?.textContent?.trim();
      const wm=document.getElementById('wmLive')?.textContent?.trim();
      return sig==='STALE' && adv==='—' && hist && vla==='—' && wm==='短视界预测：—' ? {sig,adv,hist,vla,wm} : null;
    })()`),3000,`${tag} STALE state`);
    const staleMs=monotonic()-lastFrameAt;
    assert.equal(staleState.adv,'—');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,`live-${tag}-stale.png`));

    // 3. Reconnect with Session 2 -> LIVE restored, /previous.json visible, Session 1 gap explicitly marked non-locatable in Session 2.
    sendRow({version:1,config,clock:'monotonic',epoch:2});
    let keep2=true,seq2=1;
    const feeder2=(async()=>{
      while(keep2){
        sendRow({...Lab.frame(config,monotonic(),4),epoch:2,seq:seq2++});
        await delay(25);
      }
    })();
    const recovState=await waitFor(()=>tab.evalJS(`(()=>{
      const sig=document.getElementById('signal')?.dataset.state;
      const adv=document.getElementById('advice')?.textContent?.trim();
      const prevVisible=!document.getElementById('previous')?.hidden;
      const trial=document.getElementById('trial')?.textContent||'';
      const log=[...document.querySelectorAll('#log li')].map(li=>li.textContent);
      return sig==='LIVE' && adv && adv!=='—' && prevVisible && trial.includes('会话 2')
        ? {sig,adv,prevVisible,trial,log} : null;
    })()`),3000,`${tag} Session 2 recovery`);
    keep2=false;await feeder2;
    assert.ok(recovState.log.some(line=>line.includes('#1 · 第 2 帧') && line.includes('已转入上一段') && line.includes('不可定位')),
      `session 1 event must be marked non-locatable in session 2: ${JSON.stringify(recovState.log)}`);

    // 4. Stop server -> DISCONNECTED and advice withdrawn.
    const srvErr=await srv.stop();
    assert.equal(srvErr,'');
    const discState=await waitFor(()=>tab.evalJS(`(()=>{
      const sig=document.getElementById('signal')?.dataset.state;
      const adv=document.getElementById('advice')?.textContent?.trim();
      return sig==='DISCONNECTED' && adv==='—' ? {sig,adv} : null;
    })()`),3500,`${tag} DISCONNECTED state`);
    assert.equal(discState.sig,'DISCONNECTED');
    assert.deepEqual(tab.errors,[],`unexpected browser errors on ${tag} live page`);
    return {viewport:`${viewport.width}x${viewport.height}`,stale_ms:Number(staleMs.toFixed(1)),live:true,gap_aligned:true,stale:true,recovered:true,disconnected:true,overflow:false};
  } finally {
    keepAlive=false;
    await srv.stop().catch(()=>{});
    await tab.close();
  }
}

async function verifyDriftAndOfflineReplay(cdpBase,shotsDir){
  const tab=await openTab(cdpBase);
  const srv=await startLive('--scenario','drift');
  try {
    await tab.setViewport(1440,900);
    // Wait until drift scenario triggers MOTION_RISK.
    const status=await waitFor(async()=>{
      const s=await (await fetch(srv.url+'/status.json')).json();
      return s.risk && s.result?.reason==='MOTION_RISK' ? s : null;
    },4500,'drift MOTION_RISK');
    const eventsDoc=await (await fetch(srv.url+'/events.json')).json();
    const recDoc=await (await fetch(srv.url+'/recording.json')).json();
    const firstRisk=eventsDoc.events.find(e=>e.reason==='MOTION_RISK');
    assert.ok(firstRisk,'expected MOTION_RISK event in /events.json');
    const located=locateEvent(recDoc,firstRisk);
    assert.equal(located.locatable,true);

    // Open offline demo.html at /offline, import exported recording, click "首个拦截" and verify match.
    await tab.goto(srv.url+'/offline');
    const payload=JSON.stringify(recDoc);
    await tab.evalJS(`(()=>{
      const input=document.getElementById('file');
      const dt=new DataTransfer();
      dt.items.add(new File([${JSON.stringify(payload)}],'tactile-recording.json',{type:'application/json'}));
      input.files=dt.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    await waitFor(()=>tab.evalJS(`!document.getElementById('replay').hidden && !document.getElementById('event').disabled`),
      3000,'offline replay loaded');
    await tab.evalJS(`document.getElementById('event').click(); true`);
    const replayInfo=await waitFor(()=>tab.evalJS(`(()=>{
      const state=document.getElementById('decision')?.dataset.state;
      if(state!=='BLOCK')return null;
      return {
        state,
        pos:document.getElementById('pos')?.textContent,
        meta:document.getElementById('meta')?.textContent,
        weak:document.getElementById('weak')?.textContent,
        clock:document.getElementById('clock')?.textContent,
        why:document.getElementById('why')?.textContent,
        overflow:document.documentElement.scrollWidth>window.innerWidth
      };
    })()`),3000,'offline first block jump');

    assert.equal(replayInfo.overflow,false,'horizontal overflow on offline replay');
    assert.ok(replayInfo.weak.includes(status.risk.pad),`expected pad ${status.risk.pad}, got ${replayInfo.weak}`);
    assert.ok(replayInfo.pos.startsWith(`${located.clip_frame_no} /`),
      `expected frame ${located.clip_frame_no}, got ${replayInfo.pos}`);
    assert.ok(replayInfo.clock.includes((located.t_ms/1000).toFixed(3)),
      `expected t_ms ${(located.t_ms/1000).toFixed(3)} s in ${replayInfo.clock}`);
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-drift-first-block.png'));

    // Also verify narrow offline layout overflow.
    await tab.setViewport(390,844);
    await delay(100);
    const narrowOverflow=await tab.evalJS('document.documentElement.scrollWidth>window.innerWidth');
    assert.equal(narrowOverflow,false,'horizontal overflow on narrow offline page');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-narrow.png'));

    assert.deepEqual(tab.errors,[],'unexpected browser errors on offline page');
    const srvErr=await srv.stop();
    assert.equal(srvErr,'');
    return {pad:status.risk.pad,frame_no:located.frame_no,t_ms:Number(located.t_ms.toFixed(3)),
      pos:replayInfo.pos,desktop_overflow:false,narrow_overflow:false};
  } finally {
    await srv.stop().catch(()=>{});
    await tab.close();
  }
}

async function verifyDexterousWorkbenches(cdpBase,shotsDir){
  const tab=await openTab(cdpBase);
  const srv=await startLive('--scenario','dexterous');
  try {
    await tab.setViewport(1440,900);
    await tab.goto(srv.url+'/');
    const live5=await waitFor(()=>tab.evalJS(`(()=>{
      const sig=document.getElementById('signal')?.dataset.state;
      const adv=document.getElementById('advice')?.textContent?.trim();
      const maps=document.querySelectorAll('#maps canvas').length;
      const trial=document.getElementById('trial')?.textContent||'';
      return sig==='LIVE' && maps===5 && adv && adv!=='—' && trial.includes('5 个触面')
        ? {sig,maps,adv,trial,overflow:document.documentElement.scrollWidth>window.innerWidth} : null;
    })()`),4000,'dexterous 5-finger LIVE');
    assert.equal(live5.overflow,false,'horizontal overflow on desktop dexterous live page');
    assert.equal(live5.maps,5);
    // Toggle live 2.5D terrain on 5-finger real-time stream & check 3D wrench/incipient live bar.
    await tab.evalJS(`document.getElementById('mode3d').click(); true`);
    const live5_3d=await waitFor(()=>tab.evalJS(`(()=>{
      const p=document.getElementById('mode3d')?.getAttribute('aria-pressed');
      const w=document.getElementById('wLive')?.textContent||'';
      const i=document.getElementById('iLive')?.textContent||'';
      return p==='true' && w.includes('轴') && i.includes('剥离') ? {w,i} : null;
    })()`),3000,'live 2.5D terrain and 3D bar');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'live-dexterous-25d.png'),true);

    await tab.setViewport(390,844);
    await delay(100);
    const live5NarrowOverflow=await tab.evalJS('document.documentElement.scrollWidth>window.innerWidth');
    assert.equal(live5NarrowOverflow,false,'horizontal overflow on narrow dexterous live page');

    // Verify offline 5-finger preset AND importing examples/dexterous.json.
    await tab.setViewport(1440,900);
    await tab.goto(srv.url+'/offline');
    await tab.evalJS(`document.querySelector('button[data-scene="9"]').click(); true`);
    const preset5=await waitFor(()=>tab.evalJS(`(()=>{
      const canvases=document.querySelectorAll('#maps canvas').length;
      const dims=document.getElementById('dims')?.textContent||'';
      return canvases===5 && dims.includes('5 个触面')
        ? {canvases,dims,overflow:document.documentElement.scrollWidth>window.innerWidth} : null;
    })()`),3000,'offline 5-finger preset');
    assert.equal(preset5.overflow,false,'horizontal overflow on offline 5-finger preset');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-dexterous-preset.png'));

    const dexText=fs.readFileSync(path.join(root,'examples/dexterous.json'),'utf8');
    await tab.evalJS(`(()=>{
      const input=document.getElementById('file');
      const dt=new DataTransfer();
      dt.items.add(new File([${JSON.stringify(dexText)}],'dexterous.json',{type:'application/json'}));
      input.files=dt.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    await waitFor(()=>tab.evalJS(`!document.getElementById('replay').hidden && !document.getElementById('event').disabled`),
      3000,'dexterous.json replay loaded');
    await tab.evalJS(`document.getElementById('event').click(); true`);
    const dexBlock=await waitFor(()=>tab.evalJS(`(()=>{
      const state=document.getElementById('decision')?.dataset.state;
      if(state!=='BLOCK')return null;
      return {
        pos:document.getElementById('pos')?.textContent,
        weak:document.getElementById('weak')?.textContent,
        canvases:document.querySelectorAll('#maps canvas').length,
        overflow:document.documentElement.scrollWidth>window.innerWidth
      };
    })()`),3000,'dexterous.json first block');
    assert.equal(dexBlock.canvases,5);
    assert.equal(dexBlock.pos,'4 / 4');
    assert.ok(dexBlock.weak.includes('P'),`expected critical pad P, got ${dexBlock.weak}`);
    assert.equal(dexBlock.overflow,false);
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-replay-timeline.png'));
    // Verify clicking the left end of #replayTrack jumps cleanly back to frame 1 / 4!
    await tab.evalJS(`(()=>{
      const cv=document.getElementById('replayTrack');
      const r=cv.getBoundingClientRect();
      cv.dispatchEvent(new PointerEvent('pointerdown',{clientX:r.left+4,clientY:r.top+10,bubbles:true}));
      return true;
    })()`);
    const jumpedPos=await waitFor(()=>tab.evalJS(`document.getElementById('pos')?.textContent==='1 / 4'?'1 / 4':null`),2000,'replayTrack jump to frame 1');
    assert.equal(jumpedPos,'1 / 4');

    // Verify 2.5D isometric terrain toggle + 30 mm eccentric 3D tipping preset + friction cone radars.
    await tab.evalJS(`document.querySelector('button[data-scene="11"]').click(); document.getElementById('mode3d').click(); true`);
    const mode3dState=await waitFor(()=>tab.evalJS(`(()=>{
      const pressed=document.getElementById('mode3d')?.getAttribute('aria-pressed');
      const wStatus=document.getElementById('wStatus')?.textContent||'';
      const wTorque=document.getElementById('wTorque')?.textContent||'';
      const cv=document.querySelector('#maps canvas');
      if(pressed!=='true' || !wStatus.includes('倾覆') || !cv)return null;
      const px=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
      let ink=0;for(let i=0;i<px.length;i+=4)if(px[i]<220||px[i+1]<220||px[i+2]<220)ink++;
      return ink>200 ? {wStatus,wTorque,ink,overflow:document.documentElement.scrollWidth>window.innerWidth} : null;
    })()`),3000,'2.5D terrain and 3D eccentric tipping');
    assert.equal(mode3dState.overflow,false,'horizontal overflow in 2.5D eccentric mode');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-25d-eccentric.png'),true);

    // Also verify Dexterous Hand Studio preset (Inspire RH56 7 zones + anatomical hand map + tendon conflict)!
    await tab.evalJS(`document.querySelector('button[data-scene="12"]').click(); true`);
    const handStudio=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('handPanel');
      const conflict=document.getElementById('hConflict');
      const tax=document.getElementById('hTaxonomy')?.textContent||'';
      const maps=document.querySelectorAll('#maps canvas').length;
      if(!panel || panel.hidden || !conflict || conflict.hidden || maps!==7)return null;
      return {maps,tax,conflict:conflict.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),3000,'dexterous hand studio and tendon conflict');
    assert.equal(handStudio.overflow,false,'horizontal overflow in dexterous hand studio');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-dexterous-hand-studio.png'),true);

    // Verify Physics Closed-Loop Sandbox preset (13): open-loop slips/drops vs advisor_plus_incipient catches!
    await tab.evalJS(`document.querySelector('button[data-scene="13"]').click(); true`);
    await waitFor(()=>tab.evalJS(`!document.getElementById('physicsPanel').hidden`),3000,'physics panel visible');
    await tab.evalJS(`(()=>{
      const sel=document.getElementById('physMode');
      sel.value='open_loop';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const openSlip=await waitFor(()=>tab.evalJS(`(()=>{
      const st=document.getElementById('pState')?.textContent||'';
      const sl=document.getElementById('pSlip')?.textContent||'';
      return st.includes('DROPPED') || st.includes('SLIP') ? {st,sl,overflow:document.documentElement.scrollWidth>window.innerWidth} : null;
    })()`),4500,'physics open-loop slip/drop');
    assert.equal(openSlip.overflow,false,'horizontal overflow in physics sandbox');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-physics-open-drop.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('physMode');
      sel.value='advisor_plus_incipient';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const closedCatch=await waitFor(()=>tab.evalJS(`(()=>{
      const clk=document.getElementById('clock')?.textContent||'';
      const m=clk.match(/t = ([0-9.]+)/);
      if(!m || Number(m[1])<1.7)return null;
      const st=document.getElementById('pState')?.textContent||'';
      const sl=document.getElementById('pSlip')?.textContent||'';
      const lead=document.getElementById('pLead')?.textContent||'';
      return {t:Number(m[1]),st,sl,lead,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'physics closed-loop catch');
    assert.ok(!closedCatch.st.includes('DROPPED'),`closed-loop should catch cup, got ${closedCatch.st}`);
    assert.equal(closedCatch.overflow,false,'horizontal overflow in physics closed-loop');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-physics-closed-catch.png'),true);

    // Verify Compliance & Anti-Crush preset (14): paper-cup buckling detection + strawberry soft classification!
    await tab.evalJS(`document.querySelector('button[data-scene="14"]').click(); true`);
    const cupBuckle=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('compliancePanel');
      const cls=document.getElementById('cClass')?.textContent||'';
      const guard=document.getElementById('cGuard')?.textContent||'';
      if(!panel || panel.hidden || !cls.includes('屈曲'))return null;
      return {cls,guard,comp:document.getElementById('cComp')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'paper-cup buckling detection');
    assert.equal(cupBuckle.overflow,false,'horizontal overflow in compliance paper-cup');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-compliance-papercup.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('compObject');
      sel.value='strawberry';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      document.getElementById('compGuard').checked=true;
      document.getElementById('compGuard').dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const berrySoft=await waitFor(()=>tab.evalJS(`(()=>{
      const cls=document.getElementById('cClass')?.textContent||'';
      const guard=document.getElementById('cGuard')?.textContent||'';
      const compTxt=document.getElementById('cComp')?.textContent||'';
      const m=compTxt.match(/([0-9.]+)/);
      if(!cls.includes('高柔顺') || !m || Number(m[1])<1.8)return null;
      return {cls,guard,comp:compTxt,limPa:document.getElementById('cLimPa')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),4500,'strawberry soft compliance detection');
    assert.equal(berrySoft.overflow,false,'horizontal overflow in compliance strawberry');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-compliance-strawberry.png'),true);

    // Verify In-Hand Manipulation & Spectral Texture preset (15): controlled pivot arrest + FFT spectrum!
    await tab.evalJS(`document.querySelector('button[data-scene="15"]').click(); true`);
    const manipState=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('manipPanel');
      const st=document.getElementById('mState')?.textContent||'';
      const sig=document.getElementById('tSig')?.textContent||'';
      if(!panel || panel.hidden || !st.includes('制动到位') || !sig.includes('周期'))return null;
      return {st,sig,angle:document.getElementById('mAngle')?.textContent,gait:document.getElementById('mGait')?.textContent,
        overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'in-hand pivot arrest and periodic texture FFT');
    assert.equal(manipState.overflow,false,'horizontal overflow in manipulation studio');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-manipulation-pivot-fft.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('texKind');
      sel.value='micro_slip';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const slipFft=await waitFor(()=>tab.evalJS(`(()=>{
      const sig=document.getElementById('tSig')?.textContent||'';
      return sig.includes('微滑颤振') ? {sig,freq:document.getElementById('tFreq')?.textContent} : null;
    })()`),3000,'micro-slip FFT chatter detection');

    // Verify Bimanual Handover & VLA Semantic Tokens preset (16): nominal release + slip abort!
    await tab.evalJS(`document.querySelector('button[data-scene="16"]').click(); true`);
    const bimanOk=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('bimanPanel');
      const ph=document.getElementById('bPhase')?.textContent||'';
      const tok=document.getElementById('vlaTokens')?.textContent||'';
      if(!panel || panel.hidden || !ph.includes('允许放手') || !tok.includes('<DONOR_RELEASE_READY>'))return null;
      return {ph,tok,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'bimanual nominal handover secured');
    assert.equal(bimanOk.overflow,false,'horizontal overflow in bimanual nominal handover');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-bimanual-handover-ok.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('bimanMode');
      sel.value='receiver_slip_abort';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const bimanAbort=await waitFor(()=>tab.evalJS(`(()=>{
      const ph=document.getElementById('bPhase')?.textContent||'';
      const tok=document.getElementById('vlaTokens')?.textContent||'';
      if(!ph.includes('中止') || !tok.includes('<HANDOVER:HANDOVER_ABORT_HOLD>'))return null;
      return {ph,tok,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),4500,'bimanual receiver slip abort');
    assert.equal(bimanAbort.overflow,false,'horizontal overflow in bimanual slip abort');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-bimanual-handover-abort.png'),true);

    // Verify Sensor Health & Dead-Taxel Repair preset (17): repairable faults + fail-closed degraded mode!
    await tab.evalJS(`document.querySelector('button[data-scene="17"]').click(); true`);
    const healthRepair=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('healthPanel');
      const st=document.getElementById('hlStatus')?.textContent||'';
      if(!panel || panel.hidden || !st.includes('可修复'))return null;
      return {st,score:document.getElementById('hlScore')?.textContent,force:document.getElementById('hlForce')?.textContent,
        overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),3000,'sensor health repairable faults');
    assert.equal(healthRepair.overflow,false,'horizontal overflow in health repair studio');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-health-repair.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('healthFaultMode');
      sel.value='severe_degraded';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const healthDegraded=await waitFor(()=>tab.evalJS(`(()=>{
      const st=document.getElementById('hlStatus')?.textContent||'';
      return st.includes('强制降级') ? {st,repair:document.getElementById('hlRepair')?.textContent} : null;
    })()`),3000,'sensor health severe degraded fail-closed');

    // Verify Visuo-Tactile Occlusion & Conflict Fusion preset (18)!
    await tab.evalJS(`document.querySelector('button[data-scene="18"]').click(); true`);
    const vtOcc=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('vtPanel');
      const st=document.getElementById('vtStatus')?.textContent||'';
      if(!panel || panel.hidden || !st.includes('触觉平滑主导'))return null;
      return {st,w:document.getElementById('vtWeight')?.textContent,
        overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'visuo-tactile occlusion takeover');
    assert.equal(vtOcc.overflow,false,'horizontal overflow in visuo-tactile studio');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-visuotactile-occlusion.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('vtMode');
      sel.value='stale_vision_conflict';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const vtConflict=await waitFor(()=>tab.evalJS(`(()=>{
      const st=document.getElementById('vtStatus')?.textContent||'';
      return st.includes('冲突') ? {st,maha:document.getElementById('vtMaha')?.textContent} : null;
    })()`),4500,'visuo-tactile Mahalanobis conflict');

    // Verify Precision Peg-in-Hole Assembly preset (19): compliant search seats cleanly vs blind push wedges!
    await tab.evalJS(`document.querySelector('button[data-scene="19"]').click(); true`);
    const asmSeat=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('asmPanel');
      const ph=document.getElementById('asmPhase')?.textContent||'';
      if(!panel || panel.hidden || !ph.includes('插装到位'))return null;
      return {ph,axial:document.getElementById('asmAxial')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'assembly compliant seated');
    assert.equal(asmSeat.overflow,false,'horizontal overflow in assembly seated');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-assembly-seated.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('asmMode');
      sel.value='blind_position_push';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const asmWedge=await waitFor(()=>tab.evalJS(`(()=>{
      const ph=document.getElementById('asmPhase')?.textContent||'';
      return ph.includes('楔紧自锁') ? {ph,axial:document.getElementById('asmAxial')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth} : null;
    })()`),4500,'assembly blind push wedging lock');
    assert.equal(asmWedge.overflow,false,'horizontal overflow in assembly wedged');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-assembly-wedged.png'),true);

    // Verify Online Unknown-Object Estimator preset (20): bayesian_adaptive saves soapy glass vs static_nominal drops it!
    await tab.evalJS(`document.querySelector('button[data-scene="20"]').click(); true`);
    const estAdapt=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('estPanel');
      const st=document.getElementById('estStatus')?.textContent||'';
      const sl=document.getElementById('estSlip')?.textContent||'';
      const mu=document.getElementById('estMu')?.textContent||'';
      const mass=document.getElementById('estMass')?.textContent||'';
      const muVal=parseFloat(mu);
      if(!panel || panel.hidden || !st.includes('稳握') || !sl.includes('稳握') || mass.startsWith('0 g') || !(muVal<0.35))return null;
      return {st,mu,safe:document.getElementById('estSafe')?.textContent,mass,sl,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'estimator adaptive saves soapy glass');
    assert.equal(estAdapt.overflow,false,'horizontal overflow in estimator adaptive');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-estimator-adaptive.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('estMode');
      sel.value='static_nominal';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const estDrop=await waitFor(()=>tab.evalJS(`(()=>{
      const st=document.getElementById('estStatus')?.textContent||'';
      return st.includes('滑脱') ? {st,sl:document.getElementById('estSlip')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth} : null;
    })()`),5000,'estimator static nominal drops soapy glass');
    assert.equal(estDrop.overflow,false,'horizontal overflow in estimator static drop');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-estimator-static-drop.png'),true);

    // Verify DLO Cable Tactile Following preset (21): tactile PD completes S-curve vs blind pull loses cable!
    await tab.evalJS(`document.querySelector('button[data-scene="21"]').click(); true`);
    const cableFollow=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('cablePanel');
      const st=document.getElementById('cbState')?.textContent||'';
      if(!panel || panel.hidden || !st.includes('完成 S 弯'))return null;
      return {st,prog:document.getElementById('cbProgress')?.textContent,off:document.getElementById('cbOffset')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),6500,'cable tactile PD completes S-curve');
    assert.equal(cableFollow.overflow,false,'horizontal overflow in cable follow');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-cable-follow.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('cableMode');
      sel.value='blind_straight_pull';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const cableLost=await waitFor(()=>tab.evalJS(`(()=>{
      const st=document.getElementById('cbState')?.textContent||'';
      return st.includes('脱出指面') ? {st,prog:document.getElementById('cbProgress')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth} : null;
    })()`),5000,'cable blind pull loses wire');
    assert.equal(cableLost.overflow,false,'horizontal overflow in cable blind lost');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-cable-blind-lost.png'),true);

    // Verify CBF Safety Shield preset (22): shielded 100.0% compliance vs unshielded violations!
    await tab.evalJS(`document.querySelector('button[data-scene="22"]').click(); true`);
    const shSafe=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('shieldPanel');
      const comp=document.getElementById('shCompliance')?.textContent||'';
      const drops=document.getElementById('shDrops')?.textContent||'';
      const tok=document.getElementById('shTokens')?.textContent||'';
      if(!panel || panel.hidden || !comp.includes('100.0%') || !comp.includes('120/120'))return null;
      return {comp,drops,tok,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),6500,'shield preset 100% shielded');
    assert.equal(shSafe.overflow,false,'horizontal overflow in shield preset');
    assert.equal(shSafe.drops,'0 掉落 / 0 过压');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-shield-safe.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('shieldMode');
      sel.value='unshielded_vla';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const shRaw=await waitFor(()=>tab.evalJS(`(()=>{
      const st=document.getElementById('shStatus')?.textContent||'';
      const comp=document.getElementById('shCompliance')?.textContent||'';
      if(!st.includes('安全违规') || !comp.includes('/120'))return null;
      return {st,comp,drops:document.getElementById('shDrops')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),6500,'shield preset unshielded violations');
    assert.equal(shRaw.overflow,false,'horizontal overflow in unshielded preset');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-shield-unshielded.png'),true);

    // Verify Thermal-Tactile Material Effusivity & Burn Hazard preset (23): aluminum + hot coffee cup!
    await tab.evalJS(`document.querySelector('button[data-scene="23"]').click(); true`);
    const thAl=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('thermalPanel');
      const br=document.getElementById('thBracket')?.textContent||'';
      const eff=document.getElementById('thEff')?.textContent||'';
      if(!panel || panel.hidden || !br.includes('高导热金属') || !eff.includes('W'))return null;
      return {br,eff,temp:document.getElementById('thTemp')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'thermal preset aluminum bracket');
    assert.equal(thAl.overflow,false,'horizontal overflow in thermal aluminum');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-thermal-aluminum.png'),true);

    await tab.evalJS(`(()=>{
      const sel=document.getElementById('thermalScenario');
      sel.value='hot_coffee_cup';
      sel.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`);
    const thHot=await waitFor(()=>tab.evalJS(`(()=>{
      const br=document.getElementById('thBracket')?.textContent||'';
      const sh=document.getElementById('thShield')?.textContent||'';
      if(!br.includes('高温表面烫伤') || !sh.includes('THERMAL_BURN_HAZARD'))return null;
      return {br,sh,temp:document.getElementById('thTemp')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'thermal preset hot coffee burn hazard');
    assert.equal(thHot.overflow,false,'horizontal overflow in thermal hot hazard');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-thermal-hot.png'),true);

    // Verify Active Tactile Exploration preset (24): GP-NBV converges to RMSE < 1.0 mm on mug_with_handle!
    await tab.evalJS(`document.querySelector('button[data-scene="24"]').click(); true`);
    const expDone=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('explorePanel');
      const st=document.getElementById('exStatus')?.textContent||'';
      const rmse=parseFloat(document.getElementById('exRmse')?.textContent||'99');
      const grasp=document.getElementById('exGrasp')?.textContent||'';
      if(!panel || panel.hidden || !st.includes('探索完成') || !(rmse<1.0))return null;
      return {st,rmse,grasp,unc:document.getElementById('exUnc')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'active exploration preset GP-NBV completes');
    assert.equal(expDone.overflow,false,'horizontal overflow in active exploration preset');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-explore-nbv.png'),true);

    // Verify Short-Horizon Predictive World Model & Smith-Predictor MPC preset (25): completes 75ms delay with 0 drops & 0 crush!
    await tab.evalJS(`document.querySelector('button[data-scene="25"]').click(); true`);
    const wmDone=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('wmPanel');
      const st=document.getElementById('wmStatus')?.textContent||'';
      const tok=document.getElementById('wmTokens')?.textContent||'';
      const out=document.getElementById('wmOutcome')?.textContent||'';
      if(!panel || panel.hidden || !st.includes('零掉落零过压通过') || !tok.includes('<PRED:'))return null;
      return {st,tok,out,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5500,'worldmodel MPC preset completes with zero drops and zero crush');
    assert.equal(wmDone.overflow,false,'horizontal overflow in worldmodel MPC preset');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-worldmodel-mpc.png'),true);

    // Verify Cross-Sensor Area-Conserving Transfer & Recalibration preset (26): 0 error & <XFER:...> token!
    await tab.evalJS(`document.querySelector('button[data-scene="26"]').click(); true`);
    const xferOk=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('xferPanel');
      const st=document.getElementById('xfStatus')?.textContent||'';
      const tok=document.getElementById('xfTokens')?.textContent||'';
      const agree=document.getElementById('xfAgree')?.textContent||'';
      if(!panel || panel.hidden || !agree.includes('策略一致') || !tok.includes('<XFER:'))return null;
      return {st,tok,agree,consErr:document.getElementById('xfConsErr')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),4000,'cross-sensor transfer preset calibrated');
    assert.equal(xferOk.overflow,false,'horizontal overflow in cross-sensor transfer preset');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-transfer-recal.png'),true);

    // Verify Manipulation Lifecycle Contact-Phase FSM & Anti-Midair-Release preset (27)!
    await tab.evalJS(`document.querySelector('button[data-scene="27"]').click(); true`);
    const lcOk=await waitFor(()=>tab.evalJS(`(()=>{
      const panel=document.getElementById('lcPanel');
      const out=document.getElementById('lcOutcome')?.textContent||'';
      const tok=document.getElementById('lcTokens')?.textContent||'';
      if(!panel || panel.hidden || !out.includes('SAFE_PLACE') || !tok.includes('<PHASE:'))return null;
      return {out,tok,vetoes:document.getElementById('lcVetoes')?.textContent,overflow:document.documentElement.scrollWidth>window.innerWidth};
    })()`),5000,'manipulation lifecycle FSM preset completed');
    assert.equal(lcOk.overflow,false,'horizontal overflow in manipulation lifecycle preset');
    if(shotsDir)await tab.screenshot(path.join(shotsDir,'offline-lifecycle-fsm.png'),true);

    assert.deepEqual(tab.errors,[],'unexpected browser errors on all 28 offline presets');
    const srvErr=await srv.stop();
    assert.equal(srvErr,'');

    // Verify Live Workbench 40 Hz Anatomical Hand Map on --scenario inspire!
    const srvInspire=await startLive('--scenario','inspire');
    try {
      await tab.setViewport(1440,900);
      await tab.goto(srvInspire.url);
      const liveHand=await waitFor(()=>tab.evalJS(`(()=>{
        const sig=document.getElementById('signal')?.dataset.state;
        const panel=document.getElementById('liveHandPanel');
        const conflict=document.getElementById('lhConflict');
        const maps=document.querySelectorAll('#maps figure').length;
        const cv=document.getElementById('liveHandCanvas');
        if(sig!=='LIVE' || !panel || panel.hidden || !conflict || conflict.hidden || maps!==7 || !cv)return null;
        return {maps,dof:document.getElementById('lhDof')?.textContent,conflict:conflict.textContent,
          overflow:document.documentElement.scrollWidth>window.innerWidth};
      })()`),4500,'live 40Hz anatomical hand map');
      assert.equal(liveHand.overflow,false,'horizontal overflow on live inspire hand workbench');
      if(shotsDir)await tab.screenshot(path.join(shotsDir,'live-inspire-hand.png'),true);
      await tab.setViewport(390,844);
      const liveHandNarrowOverflow=await tab.evalJS('document.documentElement.scrollWidth>window.innerWidth');
      assert.equal(liveHandNarrowOverflow,false,'horizontal overflow on narrow live inspire hand page');
      assert.deepEqual(tab.errors,[],'unexpected browser errors on live inspire hand page');
      const inspErr=await srvInspire.stop();
      assert.equal(inspErr,'');
      return {live_maps:5,live_narrow_overflow:false,offline_preset_maps:5,replay_first_block:dexBlock.pos,
        critical_pad:'P',terrain_25d:true,eccentric_3d_status:mode3dState.wStatus,eccentric_3d_torque:mode3dState.wTorque,
        hand_studio_zones:handStudio.maps,hand_studio_taxonomy:handStudio.tax,tendon_conflict_detected:true,
        physics_open_state:openSlip.st,physics_closed_state:closedCatch.st,physics_closed_slip:closedCatch.sl,
        compliance_papercup:cupBuckle.cls,compliance_strawberry:berrySoft.cls,
        manip_pivot:manipState.st,manip_gait:manipState.gait,texture_chatter:slipFft.sig,
        bimanual_ok:bimanOk.ph,bimanual_abort:bimanAbort.ph,
        health_repair:healthRepair.st,health_degraded:healthDegraded.st,
        vt_occluded:vtOcc.st,vt_conflict:vtConflict.st,
        assembly_seated:asmSeat.ph,assembly_wedged:asmWedge.ph,
        estimator_adaptive:estAdapt.st,estimator_static_drop:estDrop.st,
        cable_follow:cableFollow.st,cable_blind_lost:cableLost.st,
        shield_safe:shSafe.comp,shield_unshielded:shRaw.comp,
        thermal_aluminum:thAl.br,thermal_hot:thHot.br,
        explore_nbv_rmse:expDone.rmse,explore_nbv_grasp:expDone.grasp,
        worldmodel_mpc_status:wmDone.st,worldmodel_mpc_outcome:wmDone.out,
        transfer_status:xferOk.st,transfer_cons_err:xferOk.consErr,
        lifecycle_outcome:lcOk.out,lifecycle_vetoes:lcOk.vetoes,
        live_hand_zones:liveHand.maps,live_hand_conflict:true,live_hand_narrow_overflow:false};
    } finally {
      await srvInspire.stop().catch(()=>{});
    }
  } finally {
    await srv.stop().catch(()=>{});
    await tab.close();
  }
}

async function main(){
  const opts=parseOptions();
  const {bin,version}=findChrome(opts.chrome);
  const chrome=await launchChrome(bin);
  try {
    const desktop=await verifyLiveLifecycle(chrome.base,{width:1440,height:900},opts.shots);
    const narrow=await verifyLiveLifecycle(chrome.base,{width:390,height:844},opts.shots);
    const drift=await verifyDriftAndOfflineReplay(chrome.base,opts.shots);
    const dexterous=await verifyDexterousWorkbenches(chrome.base,opts.shots);
    console.log(JSON.stringify({ok:true,browser:version,desktop,narrow,drift_replay:drift,dexterous},null,2));
  } finally {
    await chrome.close();
  }
}

main().catch(err=>{console.error('verify-browser failed:',err.stack||err.message);process.exitCode=1;});
