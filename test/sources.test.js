const test=require('node:test');
const a=require('node:assert/strict');
const {Readable}=require('node:stream');
const {readLines,replay}=require('../src/sources');
const {Monitor}=require('../src/monitor');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const Lab=require('../src/lab');
const file=join(__dirname,'../examples/mixed.jsonl');
const input=readFileSync(file,'utf8');

test('split UTF-8, CRLF, glued rows, final unterminated line; blank/oversize/bad JSON stop',async()=>{
  const run=async(chunks,max)=>{
    const out=[];await readLines(Readable.from(chunks),r=>out.push(r),max);return out;
  };
  const b=Buffer.from('{"tag":"测"}\r\n{"n":1}\n{"n":2}');
  a.deepEqual(await run([b.subarray(0,9),b.subarray(9)]),[{tag:'测'},{n:1},{n:2}]);
  for(const parts of [['{}\n\n'],['xxx'],[Buffer.of(0xff,0x0a)],['{"a":','123}']])
    await a.rejects(run(parts,6));
});
test('paced file replay keeps acquisition timestamps, outcomes and export identical',async()=>{
  let now=500,results=[];const m=new Monitor('file',now);
  await replay(file,r=>{const s=m.ingest(r,now);if(s.frame)results.push(s.result);},
    ms=>{now+=ms;});
  a.deepEqual(results,Lab.replay(Lab.parse(input)));a.equal(now,575);
  a.deepEqual(Lab.replay(m.record()),results);
});

test('independent producers emit finite sequences: normal-only, loaded and drift',()=>{
  const spawn=require('node:child_process').spawnSync;
  for(const [bin,args,n] of [['node',['tools/synthetic.js','pour','4'],4],['python3',['examples/live.py','--frames','4'],4]]){
    const p=spawn(bin,args,{cwd:join(__dirname,'..'),encoding:'utf8',timeout:3000});
    a.equal(p.status,0,p.stderr);const [h,...frames]=p.stdout.trim().split('\n').map(JSON.parse);
    a.equal(h.clock,'monotonic');a.equal(frames.length,n);
    a.ok(frames[3].t_ms>frames[0].t_ms+30);
    const m=new Monitor('synthetic',0);m.ingest(h,frames[0].t_ms);
    const states=frames.map(f=>m.ingest(f,f.t_ms).result.state);
    if(bin==='python3')a.ok(states.every(s=>s==='OBSERVE'));
    else a.ok(frames[0].load_N<frames[3].load_N);
  }
});

test('paced reader cancels immediately after shutdown, without processing the rest of a long file',async()=>{
  const ctrl=new AbortController();let seen=0;
  await replay(file,()=>{seen++;if(seen===2)ctrl.abort();},async()=>{},ctrl.signal);
  a.equal(seen,2);
});

test('synthetic producer defaults to tour with no args, supports --frames and rejects invalid args',async()=>{
  const {spawn,spawnSync}=require('node:child_process');
  const {once}=require('node:events');
  const root=join(__dirname,'..');
  const child=spawn(process.execPath,['tools/synthetic.js'],{cwd:root,stdio:['ignore','pipe','pipe']});
  let stderr='',buf='';
  child.stderr.on('data',d=>{stderr+=d;});
  const lines=[];
  try {
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error(`timeout waiting for default synthetic output; stderr=${stderr}`)),3000);
      child.stdout.on('data',chunk=>{
        buf+=chunk.toString('utf8');
        let nl;
        while((nl=buf.indexOf('\n'))!==-1){
          lines.push(JSON.parse(buf.slice(0,nl)));
          buf=buf.slice(nl+1);
          if(lines.length>=2){clearTimeout(timer);resolve();return;}
        }
      });
      child.once('exit',code=>{
        clearTimeout(timer);
        if(lines.length<2)reject(new Error(`exited early (${code}): ${stderr}`));
      });
    });
  } finally {
    if(child.exitCode===null && child.signalCode===null){
      const done=once(child,'close');child.kill();await done;
    }
  }
  a.equal(stderr,'');
  a.equal(lines[0].clock,'monotonic');a.equal(lines[0].version,1);a.equal(lines[0].config.model,'pinch');
  a.equal(lines[1].seq,0);a.equal(typeof lines[1].load_N,'number');

  for(const [args,n,normalOnly] of [
    [['tools/synthetic.js','pressure','--frames','3'],3,true],
    [['tools/synthetic.js','--frames','2'],2,false]
  ]){
    const p=spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',timeout:3000});
    a.equal(p.status,0,p.stderr);
    const out=p.stdout.trim().split('\n').map(JSON.parse);
    a.equal(out.length,n+1);
    if(normalOnly)a.equal(out[1].pads[0].shear_N,null);
    else a.equal(typeof out[1].load_N,'number');
  }

  for(const bad of [['unknown'],['pour','0'],['pour','-1'],['pour','1.5'],['pour','abc'],
    ['--frames'],['pour','--frames'],['pour','--bad','3'],['pour','2','extra']]){
    const p=spawnSync(process.execPath,['tools/synthetic.js',...bad],{cwd:root,encoding:'utf8',timeout:3000});
    a.notEqual(p.status,0,`expected failure for ${bad.join(' ')}`);
  }
});
