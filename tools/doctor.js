#!/usr/bin/env node
// Read-only calibration, timing and grasp-model diagnostics for v1 and taxels/1 recordings.
// Reports offline software checks only; never certifies physical hardware safety.
'use strict';
const fs=require('node:fs');
const Lab=require('../src/lab');

function median(arr){
  if(!arr.length)return null;
  const s=[...arr].sort((a,b)=>a-b), m=s.length>>1;
  return s.length%2 ? s[m] : (s[m-1]+s[m])/2;
}

function diagnose(data){
  const {recording,results}=Lab.open(data);
  const {config,frames}=recording;
  const rawFrames=data.frames;
  const layoutMap=new Map((data.layout||[]).map(spec=>[spec.id,spec]));
  const warnings=[];
  const warn=(code,detail)=>warnings.push({code,detail});

  // 1. Timing, sequence gaps and per-pad clock skew.
  const dts=[], seqGaps=[];
  let maxSkew=null;
  for(let i=0;i<frames.length;i++){
    const f=frames[i], raw=rawFrames[i];
    if(i>0)dts.push(f.t_ms-frames[i-1].t_ms);
    if(i>0 && Number.isSafeInteger(raw?.seq) && Number.isSafeInteger(rawFrames[i-1]?.seq)){
      const gap=raw.seq-rawFrames[i-1].seq-1;
      if(gap>0)seqGaps.push({frame_no:i+1,t_ms:f.t_ms,seq:raw.seq,missing:gap});
    }
    for(const p of f.pads){
      if(p.t_ms!==undefined){
        const skew=f.t_ms-p.t_ms;
        maxSkew=maxSkew===null?skew:Math.max(maxSkew,skew);
      }
    }
  }
  const duration_ms=frames.length>1 ? frames.at(-1).t_ms-frames[0].t_ms : 0;
  const hz=duration_ms>0 ? 1000*(frames.length-1)/duration_ms : null;
  const dtMax=dts.length?Math.max(...dts):null;
  if(dtMax!==null && dtMax>=80)warn('LOW_HEADROOM_DT',`max frame interval ${dtMax.toFixed(1)} ms approaches 100 ms timeout`);
  if(seqGaps.length)warn('SEQUENCE_GAP',`${seqGaps.length} sequence gap(s) detected`);

  // 2. Per-pad calibration, signal range, stuck cells and near-saturation checks.
  const pads=frames[0].pads.map((p0,idx)=>{
    const spec=layoutMap.get(p0.id);
    const rows=p0.p_Pa.length, cols=p0.p_Pa[0].length, totalCells=rows*cols;
    const minCell=Array(totalCells).fill(Infinity), maxCell=Array(totalCells).fill(-Infinity);
    let minN=Infinity, maxN=-Infinity, maxPeak=0, shearFrames=0, twistFrames=0, nearSat=0, baselineMaxPa=null;
    const limitPa=config.contacts?.[p0.id]?.limit_Pa ?? config.limit_Pa;
    const limitN=config.contacts?.[p0.id]?.limit_N ?? config.limit_N;

    for(let fi=0;fi<frames.length;fi++){
      const pad=frames[fi].pads[idx], info=results[fi].pads[idx];
      minN=Math.min(minN,info.normal_N);maxN=Math.max(maxN,info.normal_N);
      maxPeak=Math.max(maxPeak,info.peak_Pa);
      if(info.peak_Pa<1000)baselineMaxPa=baselineMaxPa===null?info.peak_Pa:Math.max(baselineMaxPa,info.peak_Pa);
      if(info.shear_N!==null)shearFrames++;
      if(info.twist_Nmm!==null)twistFrames++;
      let k=0;
      for(let r=0;r<rows;r++)for(let c=0;c<cols;c++,k++){
        const v=pad.p_Pa[r][c];
        if(v<minCell[k])minCell[k]=v;
        if(v>maxCell[k])maxCell[k]=v;
      }
      if(spec?.unit==='counts' && Array.isArray(rawFrames[fi]?.pads?.[idx]?.values)){
        const threshold=0.95*spec.full_scale;
        if(rawFrames[fi].pads[idx].values.some(v=>v>=threshold))nearSat++;
      }
    }

    let alwaysZero=0, stuckNonZero=0;
    const changing=frames.length>=3 && (maxN-minN)>1e-3;
    for(let k=0;k<totalCells;k++){
      if(maxCell[k]===0)alwaysZero++;
      else if(changing && maxCell[k]===minCell[k])stuckNonZero++;
    }
    const peakLimitRatio=maxPeak/limitPa;
    const forceLimitRatio=maxN/limitN;
    if(peakLimitRatio>=0.9)warn('HIGH_PEAK_UTILIZATION',`${p0.id} peak pressure reached ${(peakLimitRatio*100).toFixed(1)}% of limit_Pa`);
    if(nearSat>0)warn('NEAR_FULL_SCALE',`${p0.id} reached >=95% of ADC full_scale on ${nearSat} frame(s)`);
    if(stuckNonZero>0)warn('STUCK_NONZERO_TAXEL',`${p0.id} has ${stuckNonZero} non-zero cell(s) unchanged across varying load`);
    if(shearFrames<frames.length && config.model!=='observe')
      warn('SHEAR_MISSING',`${p0.id} missing shear on ${frames.length-shearFrames}/${frames.length} frame(s)`);

    return {
      id:p0.id,rows,cols,pitch_mm:p0.pitch_mm,
      unit:spec?.unit??'Pa',
      calibration:spec?.unit==='counts'?(spec.lut?'lut':'linear'):'physical',
      orientation:{flip_x:!!spec?.flip_x,flip_y:!!spec?.flip_y,rotate_deg:spec?.rotate_deg??0},
      normal_N:{min:Number(minN.toFixed(6)),max:Number(maxN.toFixed(6))},
      max_peak_Pa:Number(maxPeak.toFixed(3)),
      peak_limit_ratio:Number(peakLimitRatio.toFixed(4)),
      force_limit_ratio:Number(forceLimitRatio.toFixed(4)),
      shear_frames:shearFrames,twist_frames:twistFrames,
      always_zero_cells:alwaysZero,stuck_nonzero_cells:stuckNonZero,
      near_saturation_frames:nearSat,baseline_max_Pa:baselineMaxPa
    };
  });

  // 3. Force model states, load consistency and imbalance audit.
  const states={};
  let firstBlock=null, maxLoadErr=null, downwardShearFrames=0, maxImbalance=null;
  const shares=config.model==='pinch'?[1,1]:config.model==='tripod'?[1,0.5,0.5]:
    config.model==='multifinger'?config.fingers.map(f=>f.share):null;

  for(let i=0;i<results.length;i++){
    const r=results[i], f=frames[i];
    states[r.state]=(states[r.state]||0)+1;
    if(r.state==='BLOCK' && !firstBlock){
      firstBlock={frame_no:i+1,t_ms:f.t_ms,reason:r.reason,critical_pad:r.critical_pad??null};
    }
    if(shares && r.pads.every(p=>p.up_N!==null)){
      if(f.phase==='free' && r.load_N){
        if(r.pads.some(p=>p.up_N<0))downwardShearFrames++;
        const up=r.pads.reduce((s,p)=>s+p.up_N,0);
        const err=Math.abs(up-r.load_N)/r.load_N;
        maxLoadErr=maxLoadErr===null?err:Math.max(maxLoadErr,err);
      }
      const qs=r.pads.map((p,idx)=>p.normal_N/shares[idx]);
      const lo=Math.min(...qs), hi=Math.max(...qs);
      if(lo>0){
        const ratio=hi/lo;
        maxImbalance=maxImbalance===null?ratio:Math.max(maxImbalance,ratio);
      }
    }
  }
  if(firstBlock)warn('BLOCK_OCCURRED',`first BLOCK (${firstBlock.reason}) at frame ${firstBlock.frame_no}`);
  if(downwardShearFrames>0)warn('DOWNWARD_SHEAR',`downward vertical shear observed in free phase on ${downwardShearFrames} frame(s)`);

  return {
    ok:true,
    format:data.format??`v${data.version}`,
    model:config.model,
    frames:frames.length,
    timing:{
      duration_ms:Number(duration_ms.toFixed(3)),
      hz:hz===null?null:Number(hz.toFixed(2)),
      dt_ms:dts.length?{min:Math.min(...dts),median:median(dts),max:dtMax}:null,
      max_skew_ms_limit:config.max_skew_ms??null,
      max_observed_skew_ms:maxSkew,
      sequence_gaps:seqGaps
    },
    pads,
    decisions:{
      states,first_block:firstBlock,
      max_load_error_ratio:maxLoadErr===null?null:Number(maxLoadErr.toFixed(4)),
      downward_shear_frames:downwardShearFrames,
      max_imbalance_ratio:maxImbalance===null?null:Number(maxImbalance.toFixed(4))
    },
    warnings,
    readiness:{
      mode:config.model==='observe'?'observe_only':'model_checked_offline',
      hardware_validated:false
    }
  };
}

function formatText(report){
  const lines=[
    `Tactile Grip Lab Doctor · ${report.format} · model=${report.model} · ${report.frames} frames`,
    `Timing: duration=${report.timing.duration_ms} ms`+
      (report.timing.hz!==null?`, hz=${report.timing.hz}`:'')+
      (report.timing.dt_ms?`, dt=[${report.timing.dt_ms.min}, ${report.timing.dt_ms.median}, ${report.timing.dt_ms.max}] ms`:'')+
      (report.timing.max_observed_skew_ms!==null?`, max_skew=${report.timing.max_observed_skew_ms} ms`:''),
    `States: ${Object.entries(report.decisions.states).map(([k,v])=>`${k}=${v}`).join(', ')}`+
      (report.decisions.first_block?` (first BLOCK: frame ${report.decisions.first_block.frame_no}, ${report.decisions.first_block.reason})`:''),
    'Pads:'
  ];
  for(const p of report.pads){
    lines.push(`  - ${p.id}: ${p.rows}x${p.cols} @ ${p.pitch_mm}mm (${p.unit}/${p.calibration}, rot=${p.orientation.rotate_deg}°), `+
      `N=[${p.normal_N.min.toFixed(2)}, ${p.normal_N.max.toFixed(2)}] N, peak=${(p.max_peak_Pa/1000).toFixed(1)} kPa (${(p.peak_limit_ratio*100).toFixed(0)}%), `+
      `shear=${p.shear_frames}/${report.frames}`);
  }
  lines.push(report.warnings.length
    ? `Warnings (${report.warnings.length}):\n`+report.warnings.map(w=>`  ! [${w.code}] ${w.detail}`).join('\n')
    : 'Warnings: none');
  lines.push('Note: Offline software diagnostics only; does not certify hardware or glassware safety.');
  return lines.join('\n');
}

function main(){
  const args=process.argv.slice(2);
  let json=false, file=null;
  for(const arg of args){
    if(arg==='--json')json=true;
    else if(!arg.startsWith('-') && !file)file=arg;
    else throw new Error('Usage: node tools/doctor.js [--json] <recording.json|recording.jsonl>');
  }
  if(!file || !fs.statSync(file).isFile() || fs.statSync(file).size>10*1024*1024)
    throw new Error('Expected a JSON/JSONL recording up to 10 MiB');
  const data=Lab.parse(fs.readFileSync(file,'utf8'));
  const report=diagnose(data);
  console.log(json?JSON.stringify(report,null,2):formatText(report));
}

if(require.main===module){
  try {main();}
  catch(err){console.error('Doctor failed:',err.message);process.exitCode=1;}
}
module.exports={diagnose,formatText};
