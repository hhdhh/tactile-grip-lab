#!/usr/bin/env node
// Paced stand-alone source. Synthetic signals only; no actuator model.
'use strict';
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {monotonic}=require('../src/sources');
const {frame}=require('../src/lab');
const Hand=require('../src/hand');
const args=process.argv.slice(2);
let mode='tour',num;
if(args.length===0){/* default to tour continuous stream */}
else if(args.length===1)mode=args[0];
else if(args.length===2 && args[0]==='--frames')num=args[1];
else if(args.length===2){mode=args[0];num=args[1];}
else if(args.length===3 && args[1]==='--frames'){mode=args[0];num=args[2];}
else throw new Error('Usage: node tools/synthetic.js [tour|pour|pressure|drift|fault|dexterous|inspire] [--frames N | N]');
const total=num===undefined?Infinity:(/^[1-9]\d*$/.test(num)?Number(num):NaN);
const handProfile=mode==='inspire'?'inspire_rh56':mode==='dexterous'?'shadow_5f':null;
const cfg=mode==='inspire'
  ? Hand.buildConfig('inspire_rh56',{mu:0.48,load_N:2.943})
  : mode==='dexterous'
  ? {model:'multifinger',fingers:[
      {id:'T',side:'a',share:1},{id:'I',side:'b',share:0.35},{id:'M',side:'b',share:0.3},
      {id:'R',side:'b',share:0.2},{id:'P',side:'b',share:0.15}
    ],mu:0.45,load_N:2.943,limit_N:8,limit_Pa:120000,rate_N_s:2,factor:1.4,
    contacts:{T:{},I:{limit_N:4},M:{limit_N:4},R:{limit_N:3},P:{limit_N:2.2}}}
  : {model:'pinch',mu:mode==='drift'?0.44:0.6,load_N:2.943,limit_N:8,
    limit_Pa:120000,rate_N_s:2,factor:1.4};
if(mode==='drift')cfg.motion_guard={speed_mm_s:10,utilization:0.8,dwell_ms:75};
async function emit(packet){
  if(!process.stdout.write(JSON.stringify(packet)+'\n'))await once(process.stdout,'drain');
}
async function main(){
  if(!['tour','pour','pressure','drift','fault','dexterous','inspire'].includes(mode) ||
    (num!==undefined && (!Number.isSafeInteger(total)||total<1)))throw new Error('Invalid scenario or frame count');
  let epoch=1,seq=0,start=monotonic();
  const header=()=>emit({epoch,clock:'monotonic',version:1,config:cfg,...(handProfile?{hand_profile:handProfile}:{})});
  await header();
  for(let i=0;i<total;i++){
    if(mode==='tour' && seq===280){
      // Explicitly separate trials; keep the pipe open throughout the gap.
      for(let k=0;k<8;k++){await delay(250);await emit({heartbeat:true});}
      epoch++;seq=0;await header();start=monotonic();
    }
    const stamp=monotonic(),t=stamp-start;
    const q=mode==='drift'?4:4+0.15*Math.sin(t/550);
    const f=frame(cfg,t,q,{pour:['pour','tour','dexterous','inspire'].includes(mode),normalOnly:mode==='pressure',drift:mode==='drift'});
    if(mode==='inspire'){
      const mid=f.pads.find(p=>p.id==='I_mid');
      if(mid){
        const rM=mid.p_Pa.length>>1,cM=mid.p_Pa[0].length>>1;
        const orig=mid.p_Pa.flat().reduce((s,v)=>s+v,0), target=104000, rest=orig-mid.p_Pa[rM][cM];
        if(rest>1e-3 && orig>target){
          const sc=(orig-target)/rest;
          mid.p_Pa=mid.p_Pa.map((row,r)=>row.map((v,c)=>r===rM&&c===cM?target:v*sc));
        }
      }
    }
    if(mode==='fault' && seq===120)f.pads[0].status='saturated';
    await emit({...f,t_ms:stamp,seq:seq++,epoch});
    await delay(25);
  }
}
process.stdout.on('error',err=>process.exit(err.code==='EPIPE'?0:1));
main().catch(err=>{console.error(err.message);process.exitCode=1;});
