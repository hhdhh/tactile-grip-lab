'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const Fingerprint=require('../src/fingerprint');
const Lab=require('../src/lab');

// Synthesize the same physical Gaussian spot/band/ring onto DIFFERENT sensor grids (pitch & resolution).
function synthPhysicalPad(rows, cols, pitch_mm, shape, rot=0){
  const cx=(cols*pitch_mm)/2, cy=(rows*pitch_mm)/2;
  let sum=0;
  const raw=Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>{
    const dx=(c+0.5)*pitch_mm-cx, dy=(r+0.5)*pitch_mm-cy;
    const rx=dx*Math.cos(rot)-dy*Math.sin(rot), ry=dx*Math.sin(rot)+dy*Math.cos(rot);
    let v=0;
    if(shape==='spot')v=Math.exp(-0.5*((rx/2.0)**2+(ry/2.0)**2));
    else if(shape==='band')v=Math.exp(-0.5*((rx/7.0)**2+(ry/1.4)**2));
    else if(shape==='ring')v=Math.exp(-0.5*(((Math.hypot(rx,ry)-5.5)/1.3)**2));
    sum+=v;return v;
  }));
  const scale=4.0*1e6/(sum*pitch_mm*pitch_mm);
  return {t_ms:0,phase:'free',slip:false,pads:[{id:'p',status:'ok',pitch_mm,p_Pa:raw.map(row=>row.map(v=>v*scale)),shear_N:null}]};
}

test('cross-sensor tactile fingerprint matches same physical shape across different resolutions and rotations',()=>{
  const bank=new Fingerprint.CrossSensorBank();
  // Learn on a high-res 24x16 @ 1.25mm optical-like sensor.
  bank.learn('点压/球面',synthPhysicalPad(24,16,1.25,'spot',0));
  bank.learn('杯沿/线带',synthPhysicalPad(24,16,1.25,'band',0));
  bank.learn('空心环/杯底',synthPhysicalPad(24,16,1.25,'ring',0));

  // Query with a DIFFERENT sensor: coarse 8x8 @ 2.5mm rotated by 65 degrees!
  const qSpot=bank.match(synthPhysicalPad(8,8,2.5,'spot',1.1));
  const qBand=bank.match(synthPhysicalPad(8,8,2.5,'band',1.1));
  const qRing=bank.match(synthPhysicalPad(8,8,2.5,'ring',1.1));
  a.equal(qSpot.label,'点压/球面');a.equal(qSpot.cross_sensor,true);
  a.equal(qBand.label,'杯沿/线带');
  a.equal(qRing.label,'空心环/杯底');
  a.equal(qSpot.note,'spatial_imprint_similarity_not_object_identity');
});

test('2D PCA projects multi-sensor samples cleanly and rejects empty/no-contact/ambiguous inputs',()=>{
  const bank=new Fingerprint.CrossSensorBank();
  a.equal(bank.match(synthPhysicalPad(8,8,2.5,'spot')).reason,'EMPTY');
  const emptyFrame={t_ms:0,phase:'free',slip:false,pads:[{id:'p',status:'ok',pitch_mm:5,p_Pa:[[0,0],[0,0]],shear_N:null}]};
  a.throws(()=>bank.learn('zero',emptyFrame),/NO_CONTACT/);

  const cfg={model:'pinch',load_N:3,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
  bank.learn('双指宽斑',Lab.frame(cfg,0,4));
  bank.learn('局部过压',Lab.frame(cfg,0,4,{spot:true}));
  bank.learn('线带接触',synthPhysicalPad(16,16,1.5,'band',0.4));
  bank.learn('环状接触',synthPhysicalPad(16,16,1.5,'ring',0));

  const pca=bank.project2D(synthPhysicalPad(8,8,2.5,'band',1.2));
  a.equal(pca.points.length,5);
  a.equal(pca.points.at(-1).is_probe,true);
  a.ok(pca.variance_explained[0]+pca.variance_explained[1] > 0.6);
  for(const pt of pca.points){a.ok(Math.abs(pt.x)<=1.0001 && Math.abs(pt.y)<=1.0001);}

  // Duplicate identical label under another name triggers AMBIGUOUS rejection.
  bank.learn('局部过压-副本',Lab.frame(cfg,0,4,{spot:true}));
  a.equal(bank.match(Lab.frame(cfg,0,4,{spot:true})).reason,'AMBIGUOUS');
});
