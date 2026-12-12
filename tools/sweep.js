const {Advisor}=require('../src/grip');
const {frame}=require('../src/lab');
const assert=require('node:assert/strict');
let counts={},total=0;
for(const model of ['pinch','tripod']) for(const mu of [0.15,0.25,0.4,0.6,0.9])
 for(const mass of [50,100,300,450,650]) for(const q of [0.5,1,2,3,4,5,7.9,8.1,9])
  for(const p of [{},{spot:true},{slip:true},{normalOnly:true},{supported:true}]) {
    const c={model,load_N:mass*9.81/1000,mu,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
    const x=new Advisor(c);x.step(frame(c,0,q,p),0);const r=x.step(frame(c,25,q,p),25);
    counts[r.state]=(counts[r.state]||0)+1;total++;
    assert.notEqual(r.state,'FAULT');
    if(p.slip || p.normalOnly || q>8)assert.equal(r.next_N,null);
    if(r.next_N)r.next_N.forEach((v,i)=>{
      const f=r.pads[i].normal_N;
      assert.ok(Number.isFinite(v)&&v>=0.05&&v<8);
      assert.ok(r.pads[i].reserve_N>0);
      assert.ok(Math.abs(v-f)<=0.05+1e-9);
      if(!p.supported)assert.ok(v+1e-10>=f);
    });
  }
console.log('sweep',total,counts);