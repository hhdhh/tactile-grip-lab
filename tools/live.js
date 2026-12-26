#!/usr/bin/env node
// Local read-only telemetry. No HTTP write API and no user-selected executable.
'use strict';
const http=require('node:http');
const fs=require('node:fs');
const {join}=require('node:path');
const {spawn}=require('node:child_process');
const {parseArgs}=require('node:util');
const {Monitor}=require('../src/monitor');
const {monotonic,readLines,replay}=require('../src/sources');
const {buildShowcaseHtml}=require('./showcase');
const root=join(__dirname,'..');
const assets=new Map([
  ['/',['web/live.html','text/html']],['/live.js',['web/live.js','text/javascript']],
  ['/live.css',['web/live.css','text/css']],['/offline',['demo.html','text/html']]
]);
function options(){
  const {values:v}=parseArgs({options:{port:{type:'string',default:'8765'},
    stdin:{type:'boolean'},file:{type:'string'},scenario:{type:'string'}}});
  if(!/^\d{1,5}$/.test(v.port)||Number(v.port)>65535 ||
    [v.stdin,v.file,v.scenario].filter(x=>x!==undefined).length>1 || v.file==='' ||
    !['tour','pour','drift','pressure','fault','dexterous','inspire'].includes(v.scenario??'tour'))
    throw new Error('Usage: node tools/live.js [--port 0..65535] [--stdin | --file PATH | --scenario tour|pour|drift|pressure|fault|dexterous|inspire]');
  return v;
}
function serve(v){
  const source=v.stdin?'stdin':v.file?'file':'synthetic';
  const monitor=new Monitor(source,monotonic());
  const clients=new Set(),shutdown=new AbortController();
  let authority,child,timer,closing=false,dropped=0,showcaseCache=null;
  const instance=require('node:crypto').randomUUID();
  const snapshot=()=>({...monitor.snapshot(monotonic()),instance,sent_ms:Date.now(),
    scenario:source==='synthetic'?v.scenario??'tour':null,skipped_writes:dropped});
  function send(res,message){
    // No per-client frame queue. The next tick sends a fresh snapshot after drain.
    if(res.writableNeedDrain){dropped++;return;}
    if(!res.destroyed)res.write(message);
  }
  function event(){return `data: ${JSON.stringify(snapshot())}\n\n`;}
  const server=http.createServer((req,res)=>{
    const path=req.url,headers=req.headers;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('X-Frame-Options','DENY');
    const done=(status,body='',type='text/plain')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8'});res.end(body);
    };
    if(req.method!=='GET')return done(405);
    if(headers.host!==authority || (headers.origin!==undefined && headers.origin!=='http://'+authority) ||
       (headers['sec-fetch-site'] && !['same-origin','none'].includes(headers['sec-fetch-site'])))return done(403);
    if(assets.has(path)){
      const [file,type]=assets.get(path);
      if(path!=='/offline')res.setHeader('Content-Security-Policy',
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
      return fs.readFile(join(root,file),(err,bytes)=>err?done(404):done(200,bytes,type));
    }
    if(path==='/events'){
      if(clients.size>=12)return done(503);
      res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no'});
      res.write('retry: 1000\n\n');clients.add(res);
      res.on('close',()=>clients.delete(res));res.on('error',()=>res.destroy());
      return send(res,event());
    }
    if(path==='/status.json')return done(200,JSON.stringify(snapshot()),'application/json');
    if(path==='/semantic.json'){
      monitor.tick(monotonic());
      if(monitor.health!=='LIVE' || !monitor.semantic)return done(404,'No live semantic telemetry');
      return done(200,JSON.stringify({
        instance,session:monitor.session,health:monitor.health,frame_no:monitor.count,
        t_ms:monitor.frame?.t_ms??null,array_health:monitor.array_health,worldmodel:monitor.worldmodel,semantic:monitor.semantic
      }),'application/json');
    }
    if(path==='/showcase'){
      res.setHeader('Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
      if(!showcaseCache)showcaseCache=buildShowcaseHtml();
      return done(200,showcaseCache,'text/html');
    }
    if(['/recording.json','/previous.json','/events.json'].includes(path)){
      monitor.tick(monotonic());
      const record=path==='/events.json'?{instance,events:monitor.events,risk:monitor.risk??null}:
        monitor.record(path==='/previous.json'?'previous':'current');
      if(!record)return done(404,'No recording');
      res.setHeader('Content-Disposition',`attachment; filename="tactile-${path.slice(1)}"`);
      return done(200,JSON.stringify(record),'application/json');
    }
    done(404);
  });
  function stop(){
    if(closing)return;
    closing=true;clearInterval(timer);shutdown.abort();child?.kill();
    if(v.stdin)process.stdin.destroy();
    for(const res of clients)res.destroy();
    server.close();server.closeAllConnections();
  }
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  server.on('error',e=>{console.error(e.code);process.exitCode=1;stop();});
  async function run(){
    const ingest=row=>monitor.ingest(row,monotonic());
    try {
      if(source==='file')await replay(v.file,ingest,undefined,shutdown.signal);
      else {
        if(source==='synthetic'){
          child=spawn(process.execPath,[join(__dirname,'synthetic.js'),v.scenario??'tour'],
            {stdio:['ignore','pipe','inherit']});
          child.on('error',()=>monitor.fail('PRODUCER',monotonic()));
        }
        await readLines(child?.stdout??process.stdin,ingest);
      }
      if(!closing)monitor.end(monotonic());
    } catch(e){
      if(!closing)monitor.fail(/^[A-Z_]+$/.test(e.message)?e.message:'SOURCE',monotonic());
      child?.kill();
    }
  }
  server.listen(Number(v.port),'127.0.0.1',()=>{
    authority='127.0.0.1:'+server.address().port;
    console.log('http://'+authority);
    let last='',lastSend=0;
    timer=setInterval(()=>{
      const now=monotonic();monitor.tick(now);
      const key=[monitor.session,monitor.count,monitor.health,monitor.reason].join(':');
      if(!clients.size || (last===key && now-lastSend<500))return;
      last=key;lastSend=now;
      const packet=event();for(const res of clients)send(res,packet);
    },20);
    run();
  });
}
try {serve(options());} catch(err){console.error(err.message);process.exitCode=1;}
