'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const Lab=require('../src/lab');
const config={model:'observe',limit_N:10,limit_Pa:150000};
const layout={id:'palm',rows:2,cols:2,pitch_mm:5,unit:'kPa'};
const sample={id:'palm',status:'ok',values:[10,20,30,40]};
function record(spec={},readings={}) {
  return {format:'taxels/1',config,layout:[{...layout,...spec}],frames:[
    {t_ms:25,slip:false,phase:'free',pads:[{...sample,...readings}]}
  ]};
}
test('flat physical samples in Pa, kPa or newtons become the same v1 contact',()=>{
  for(const [unit,values] of [['Pa',[10000,20000,30000,40000]],['kPa',sample.values],['N',[0.25,0.5,0.75,1]]]){
    const {recording,results}=Lab.open(record({unit},{values}));
    a.equal(recording.version,1);
    a.deepEqual(recording.frames[0].pads[0].p_Pa,[[10000,20000],[30000,40000]]);
    a.equal(results[0].pads[0].normal_N,2.5);
    a.equal(results[0].state,'OBSERVE');
    a.deepEqual(Lab.replay(recording),results);
  }
});

const calibration={unit:'counts',zero:[10,11,12,13],Pa_per_count:[500,1000,250,125],full_scale:4095};
test('per-cell zero and gain preserve the physical scale; orientation only changes grid',()=>{
  const x=record({...calibration,flip_x:true},{values:[30,31,132,333],shear_N:[-1,0]});
  const out=Lab.open(x).recording.frames[0].pads[0];
  a.deepEqual(out.p_Pa,[[20000,10000],[40000,30000]]);
  a.deepEqual(out.shear_N,[-1,0]);
  a.deepEqual(Lab.open(record({flip_y:true})).recording.frames[0].pads[0].p_Pa,[[30000,40000],[10000,20000]]);
});
test('never guess calibration, accept clipped counts, or coerce invalid payloads',()=>{
  for(const [spec,reading,re] of [
    [{unit:'counts'},{},/CALIBRATION/],[{...calibration,zero:[0]},{},/CALIBRATION/],
    [{...calibration,Pa_per_count:-1},{},/CALIBRATION/],[calibration,{values:[10,15,15,4095]},/SATURATED/],
    [calibration,{values:[9,13,12,13]},/BELOW_ZERO/],[{unit:'kg'},{},/UNIT/],
    [{flip_y:1},{},/ORIENTATION/],[{zero:4},{},/CALIBRATION/],
    [{},{values:[1,0,NaN,2]},/VALUE/],[{},{values:[1,2]},/LENGTH/],
    [{},{status:'bad'},/SENSOR/],[{},{id:'other'},/PAD_ORDER/]
  ])a.throws(()=>Lab.open(record(spec,reading)),re);
});
test('timestamps cannot conceal stale or misaligned individual fingers',()=>{
  const x=record();x.layout.push({...layout,id:'b'});
  const f=x.frames[0];f.pads.push({...sample,id:'b'});
  f.pads[0].t_ms=21;
  a.throws(()=>Lab.open(x),/SYNC/);
  f.pads[1].t_ms=25;a.throws(()=>Lab.open(x),/SYNC/);
  x.config={...config,max_skew_ms:5}; const r=Lab.open(x).recording;
  a.equal(r.frames[0].pads[0].t_ms,21);a.equal(r.config.max_skew_ms,5);
  f.pads[0].t_ms=18;a.throws(()=>Lab.open(x),/SYNC/);
  f.pads[0].t_ms=26;a.throws(()=>Lab.open(x),/SYNC/);
  r.frames[0].pads[0].t_ms=17;a.throws(()=>Lab.replay(r),/SYNC/);
});

const {spawnSync}=require('node:child_process');
function pipe(lines){
  return spawnSync(process.execPath,['tools/stream.js'],{
    input:lines.map(row=>JSON.stringify(row)).join('\n')+'\n',encoding:'utf8'
  });
}
test('stream emits one result per line and stops at bad input, never emits a stale decision',()=>{
  const {frames,...header}=record();
  const one=frames[0],two={...one,t_ms:35};
  const ok=pipe([header,one,two]);a.equal(ok.status,0,ok.stderr);
  const values=ok.stdout.trim().split('\n').map(x=>JSON.parse(x));
  a.deepEqual(values.map(x=>x.t_ms),[25,35]);a.equal(values[0].pads[0].normal_N,2.5);
  for(const invalid of [one,{...two,pads:[]},false]){
    const failed=pipe([header,one,invalid,two]);a.notEqual(failed.status,0);
    a.equal(failed.stdout.trim().split('\n').length,1);a.match(failed.stderr,/line 3/);
  }
  a.notEqual(pipe([header]).status,0);
});
test('a bad packet latches the reusable decoder until a new session',()=>{
  const x=record(),s=new Lab.Session(x);
  const f=x.frames[0];
  a.equal(s.push(f,25).result.state,'OBSERVE');
  a.throws(()=>s.push({...f,pads:[]},26),/PAD_COUNT/);
  a.throws(()=>s.push({...f,t_ms:40},40),/PAD_COUNT/);
  a.throws(()=>new Lab.Session(x).push(f,126),/TIME/);
});
test('per-pad skew and repeated pad clock cannot slip through a new aggregate timestamp',()=>{
  const x=record();x.config={...config,max_skew_ms:10};
  x.frames[0].pads[0].t_ms=24;x.frames.push({...x.frames[0],t_ms:27});
  a.throws(()=>Lab.replay(x),/SYNC/);
  a.throws(()=>new Lab.Session(x).push(x.frames[0],125),/SYNC/);
});

test('one mixed sensor example works through file, pipe and PNG paths',t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const log=fs.readFileSync('examples/mixed.jsonl','utf8');
  const cli=spawnSync(process.execPath,['tools/replay.js','examples/mixed.json'],{encoding:'utf8'});
  const piped=pipe(log.trim().split('\n').map(s=>JSON.parse(s)));
  a.equal(cli.status,0,cli.stderr);a.equal(piped.status,0,piped.stderr);a.equal(cli.stdout,piped.stdout);
  const rows=cli.stdout.trim().split('\n').map(x=>JSON.parse(x));
  a.deepEqual(rows.map(r=>r.state),['RAISE','RAISE','RAISE','BLOCK']);
  a.equal(rows[0].critical_pad,'L');a.equal(rows.at(-1).reason,'CONE');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tactile-test-'));
  const dest=path.join(dir,'left.png');
  t.after(()=>{if(fs.existsSync(dest))fs.unlinkSync(dest);fs.rmdirSync(dir);});
  const png=spawnSync(process.execPath,['tools/image.js','examples/mixed.json','0','L',dest],{encoding:'utf8'});
  a.equal(png.status,0,png.stderr);a.equal(fs.readFileSync(dest).readUInt32BE(16),2);
});

test('recording parser round-trips both formats; invalid, ambiguous and oversized logs stop',()=>{
  const fs=require('node:fs');
  const text=fs.readFileSync('examples/mixed.jsonl','utf8');
  const log=Lab.parse(text);
  a.deepEqual(log,Lab.parse(fs.readFileSync('examples/mixed.json','utf8')));
  a.deepEqual(log,Lab.parse(text.trim().replaceAll('\n','\r\n')));
  a.throws(()=>Lab.parse(text+'{bad}'),/line 6/);
  a.throws(()=>Lab.parse(text.replace('\n','\n\n')),/line 2/);
  a.throws(()=>Lab.parse('{}\n'.repeat(5002)),/RECORDING/);
  const r=spawnSync(process.execPath,['tools/replay.js','examples/mixed.jsonl'],{encoding:'utf8'});
  a.equal(r.status,0,r.stderr);a.equal(r.stdout.trim().split('\n').length,4);
});
