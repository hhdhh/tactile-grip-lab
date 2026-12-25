'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const {Advisor}=require('../src/grip');
const Lab=require('../src/lab');
const {Monitor}=require('../src/monitor');
const near=(x,y)=>a.ok(Math.abs(x-y)<1e-7,`${x} != ${y}`);
const root=path.resolve(__dirname,'..');

const fiveFingers=[
  {id:'T',side:'a',share:1},
  {id:'I',side:'b',share:0.35},
  {id:'M',side:'b',share:0.30},
  {id:'R',side:'b',share:0.20},
  {id:'P',side:'b',share:0.15}
];
const baseCfg={model:'multifinger',fingers:fiveFingers,load_N:2.943,mu:0.45,factor:1.4,
  limit_N:8,limit_Pa:120000,rate_N_s:2};

test('multifinger model balances arbitrary opposing sides and scales step rates by finger shares',()=>{
  const ctrl=new Advisor(baseCfg);
  const f0=Lab.frame(baseCfg,0,4);
  const r0=ctrl.step(f0,0);
  a.equal(r0.state,'RAISE');
  near(r0.pads.reduce((s,p,i)=>s+(fiveFingers[i].side==='a'?p.normal_N:0),0),4);
  near(r0.pads.reduce((s,p,i)=>s+(fiveFingers[i].side==='b'?p.normal_N:0),0),4);

  const f1=Lab.frame(baseCfg,50,4);
  const r1=ctrl.step(f1,50);
  a.equal(r1.state,'RAISE');
  // rate_N_s=2, dt=0.05s => delta q = 0.10 N per side, split by share [1, 0.35, 0.30, 0.20, 0.15]
  const expected=[4.1,1.435,1.23,0.82,0.615];
  r1.next_N.forEach((v,i)=>near(v,expected[i]));
  near(r1.next_N[0],r1.next_N.slice(1).reduce((s,x)=>s+x,0));

  // Two opposing pads on side A vs two on side B (e.g. thumb+palm vs index+middle).
  const dualCfg={...baseCfg,fingers:[
    {id:'T',side:'a',share:0.6},{id:'palm',side:'a',share:0.4},
    {id:'I',side:'b',share:0.55},{id:'M',side:'b',share:0.45}
  ]};
  const dual=new Advisor(dualCfg);
  dual.step(Lab.frame(dualCfg,0,4),0);
  const d1=dual.step(Lab.frame(dualCfg,50,4),50);
  a.equal(d1.state,'RAISE');
  near(d1.next_N[0]+d1.next_N[1],d1.next_N[2]+d1.next_N[3]);
});

test('multifinger enforces contact floor on smallest-share finger and per-finger contacts tightening',()=>{
  // Supported trim where pinky share (0.15) would drop below 0.05 N contact floor -> BLOCK/CONTACT_FLOOR.
  const trimCfg={...baseCfg,mu:0.6,load_N:0.2,rate_N_s:2};
  const ctrl=new Advisor(trimCfg);
  const f0=Lab.frame(trimCfg,0,4,{supported:true});
  const r0=ctrl.step(f0,0);
  a.equal(r0.state,'BLOCK');a.equal(r0.reason,'CONTACT_FLOOR');a.equal(r0.next_N,null);

  // Per-finger contacts tightening rejects infeasible pinky limit even when thumb has ample headroom.
  const tightCfg={...baseCfg,contacts:{T:{},I:{},M:{},R:{},P:{limit_N:0.65}}};
  const rTight=new Advisor(tightCfg).step(Lab.frame(tightCfg,0,4),0);
  a.equal(rTight.state,'BLOCK');a.equal(rTight.reason,'INFEASIBLE');a.equal(rTight.next_N,null);
});

test('multifinger rejects invalid finger specs, wrong pad order, and post-construction mutation',()=>{
  const copy=structuredClone(fiveFingers);
  const ctrl=new Advisor({...baseCfg,fingers:copy});
  copy[0].share=0.5;copy[4].id='MUTATED';
  a.equal(ctrl.step(Lab.frame(baseCfg,0,4),0).state,'RAISE');

  const reversed=Lab.frame(baseCfg,0,4);reversed.pads.reverse();
  a.equal(new Advisor(baseCfg).step(reversed,0).state,'FAULT');

  for(const bad of [
    {...baseCfg,fingers:undefined},
    {...baseCfg,fingers:[{id:'T',side:'a',share:1}]},
    {...baseCfg,fingers:[{id:'T',side:'a',share:0.5},{id:'I',side:'a',share:0.5}]},
    {...baseCfg,fingers:[{id:'T',side:'a',share:0.9},{id:'I',side:'b',share:1}]},
    {...baseCfg,fingers:[{id:'T',side:'a',share:1},{id:'I',side:'b',share:0.6},{id:'M',side:'b',share:0.5}]},
    {...baseCfg,fingers:[{id:'T',side:'a',share:1},{id:'T',side:'b',share:1}]},
    {...baseCfg,fingers:[{id:'T',side:'c',share:1},{id:'I',side:'b',share:1}]},
    {...baseCfg,fingers:[{id:'T',side:'a',share:1,extra:1},{id:'I',side:'b',share:1}]},
    {model:'pinch',fingers:fiveFingers,load_N:3,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2},
    {model:'observe',fingers:fiveFingers,limit_N:8,limit_Pa:120000}
  ])a.throws(()=>new Advisor(bad),/FINGERS/);
});

test('dexterous 5-finger example replays cleanly across Lab, CLI and Monitor continuation rotation',()=>{
  const dex=require('../examples/dexterous.json');
  const {recording,results}=Lab.open(dex);
  a.deepEqual(results.map(r=>r.state),['RAISE','RAISE','HOLD','BLOCK']);
  a.equal(results[0].critical_pad,'P');
  a.equal(results[3].reason,'CONE');a.equal(results[3].critical_pad,'P');
  // Rotated 2x3 kPa pads I and M become 3x2 grids in v1 output.
  a.equal(recording.frames[0].pads[1].p_Pa.length,3);
  a.equal(recording.frames[0].pads[1].p_Pa[0].length,2);
  a.deepEqual(Lab.replay(recording),results);

  const cli=spawnSync(process.execPath,['tools/replay.js','examples/dexterous.json'],{cwd:root,encoding:'utf8'});
  a.equal(cli.status,0,cli.stderr);
  a.equal(cli.stdout.trim().split('\n').length,4);

  // Monitor continuation rotation downgrades multifinger -> observe and drops fingers so replay stays valid.
  const {frames,...header}=dex;
  const m=new Monitor('stdin',0,{maxFrames:2});
  m.ingest({...header,clock:'monotonic'},0);
  for(const f of frames)m.ingest(f,f.t_ms);
  const prior=m.record('previous'), cont=m.record();
  a.equal(prior.config.model,'multifinger');a.equal(prior.config.fingers.length,5);
  a.equal(cont.config.model,'observe');a.equal(cont.config.fingers,undefined);
  a.deepEqual(Lab.replay(prior),results.slice(0,2));
  a.ok(Lab.replay(cont).every(r=>r.state==='OBSERVE' && r.next_N===null));
});

test('multifinger parametric sweep upholds safety invariants across opposing hand topologies',()=>{
  const topologies=[
    [{id:'T',side:'a',share:1},{id:'I',side:'b',share:0.5},{id:'M',side:'b',share:0.3},{id:'R',side:'b',share:0.2}],
    fiveFingers
  ];
  for(const fingers of topologies)
    for(const mu of [0.25,0.45,0.65])
      for(const q of [1,3,5,8.2])
        for(const opts of [{},{spot:true},{slip:true},{normalOnly:true},{supported:true}]){
          const cfg={model:'multifinger',fingers,load_N:2.943,mu,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
          const adv=new Advisor(cfg);
          adv.step(Lab.frame(cfg,0,q,opts),0);
          const r=adv.step(Lab.frame(cfg,25,q,opts),25);
          a.notEqual(r.state,'FAULT');
          if(opts.slip || opts.normalOnly || q>8)a.equal(r.next_N,null);
          if(r.next_N){
            let sumA=0,sumB=0;
            r.next_N.forEach((v,i)=>{
              const f=r.pads[i].normal_N;
              a.ok(Number.isFinite(v) && v>=0.05 && v<8);
              a.ok(r.pads[i].reserve_N>0);
              a.ok(Math.abs(v-f)<=0.05*fingers[i].share+1e-9);
              if(!opts.supported)a.ok(v+1e-10>=f);
              if(fingers[i].side==='a')sumA+=v;else sumB+=v;
            });
            near(sumA,sumB);
          }
        }
});
