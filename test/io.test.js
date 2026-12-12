const test=require('node:test');
const a=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const call=(...args)=>spawnSync(process.execPath,args,{cwd:root,encoding:'utf8'});
test('portable viewer rebuild is deterministic',()=>{
  const x=call('tools/build.js','--check');a.equal(x.status,0,x.stderr);
  const text=fs.readFileSync(path.join(root,'demo.html'),'utf8');
  a.ok(text.includes('getContext(')); a.ok(!text.includes('<script src='));
});
test('CLI replays an included recording and rejects malformed inputs',()=>{
  const x=call('tools/replay.js','examples/pinch.json');a.equal(x.status,0,x.stderr);
  const states=x.stdout.trim().split('\n').map(s=>JSON.parse(s).state);
  a.deepEqual(states,['RAISE','RAISE','HOLD','BLOCK']);
  a.notEqual(call('tools/replay.js','test/io.test.js').status,0);
});
test('machine image is 16-bit grayscale, top-down, 10 Pa per code, never silently clipped',()=>{
  const {encode}=require('../tools/image');
  const png=encode([[0,10,20],[1000,655350,13.7]]);
  a.equal(png.readUInt32BE(16),3);a.equal(png.readUInt32BE(20),2);
  a.equal(png[24],16);a.equal(png[25],0);
  const len=png.readUInt32BE(33);
  const raw=require('node:zlib').inflateSync(png.subarray(41,41+len));
  a.deepEqual([...raw],[0,0,0,0,1,0,2,0,0,100,255,255,0,1]);
  a.throws(()=>encode([[655351]]));a.throws(()=>encode([[NaN]]));
});

