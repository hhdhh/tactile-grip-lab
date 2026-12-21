#!/usr/bin/env node
// Paced stand-alone source. Synthetic signals only; no actuator model.
'use strict';
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {monotonic}=require('../src/sources');
const {frame}=require('../src/lab');
const args=process.argv.slice(2);
const mode=args[0]??'tour';
let num;
if(args.length===1)num=undefined;
else if(args.length===2)num=args[1];
else if(args.length===3 && args[1]==='--frames')num=args[2];
else throw new Error('Usage: node tools/synthetic.js [tour|pour|pressure|drift|fault] [frames]');
const total=num===undefined?Infinity:Number(num);
const cfg={model:'pinch',mu:mode==='drift'?0.44:0.6,load_N:2.943,limit_N:8,
  limit_Pa:120000,rate_N_s:2,factor:1.4};
if(mode==='drift')cfg.motion_guard={speed_mm_s:10,utilization:0.8,dwell_ms:75};
async function emit(packet){
  if(!process.stdout.write(JSON.stringify(packet)+'\n'))await once(process.stdout,'drain');
}
async function main(){
  if(!['tour','pour','pressure','drift','fault'].includes(mode) ||
    (num!==undefined && (!Number.isSafeInteger(total)||total<1)))throw new Error('Invalid scenario or frame count');
  let epoch=1,seq=0,start=monotonic();
  const header=()=>emit({epoch,clock:'monotonic',version:1,config:cfg});
  await header();
  for(let i=0;i<total;i++){
    if(mode==='tour' && seq===280){
      // Explicitly separate trials; keep the pipe open throughout the gap.
      for(let k=0;k<8;k++){await delay(250);await emit({heartbeat:true});}
      epoch++;seq=0;await header();start=monotonic();
    }
    const stamp=monotonic(),t=stamp-start;
    const q=mode==='drift'?4:4+0.15*Math.sin(t/550);
    const f=frame(cfg,t,q,{pour:['pour','tour'].includes(mode),normalOnly:mode==='pressure',drift:mode==='drift'});
    if(mode==='fault' && seq===120)f.pads[0].status='saturated';
    await emit({...f,t_ms:stamp,seq:seq++,epoch});
    await delay(25);
  }
}
process.stdout.on('error',err=>process.exit(err.code==='EPIPE'?0:1));
main().catch(err=>{console.error(err.message);process.exitCode=1;});
