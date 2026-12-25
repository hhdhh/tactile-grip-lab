#!/usr/bin/env node
// Benchtop tactile calibration fitter: turns noisy/hysteretic (count, Pa) or (count, force_N)
// measurements into a strictly monotonic taxels/1 piecewise-linear LUT via Pool Adjacent Violators (PAVA).
'use strict';
const fs=require('node:fs');
const Taxels=require('../src/input');

// Pool Adjacent Violators Algorithm (weighted isotonic regression, non-decreasing).
function isotonic(points){
  const blocks=[];
  for(const {c,p,w} of points){
    blocks.push({cs:[c],sumW:w,mean:p});
    while(blocks.length>=2 && blocks[blocks.length-2].mean>blocks[blocks.length-1].mean){
      const b=blocks.pop(), a=blocks[blocks.length-1];
      const total=a.sumW+b.sumW;
      a.mean=(a.mean*a.sumW+b.mean*b.sumW)/total;
      a.sumW=total;a.cs.push(...b.cs);
    }
  }
  const out=[];
  for(const b of blocks)for(const c of b.cs)out.push([c,b.mean]);
  return out;
}

// Greedy max-error knot reduction preserving endpoints and strict count ordering.
function reduceKnots(lut,maxKnots){
  if(lut.length<=maxKnots)return lut;
  const keep=new Set([0,lut.length-1]);
  while(keep.size<maxKnots){
    const idx=[...keep].sort((a,b)=>a-b);
    let bestI=-1, bestErr=-1;
    for(let s=0;s<idx.length-1;s++){
      const i0=idx[s], i1=idx[s+1];
      const [c0,p0]=lut[i0],[c1,p1]=lut[i1];
      for(let k=i0+1;k<i1;k++){
        const [ck,pk]=lut[k];
        const pred=p0+(ck-c0)*(p1-p0)/(c1-c0);
        const err=Math.abs(pk-pred);
        if(err>bestErr){bestErr=err;bestI=k;}
      }
    }
    if(bestI<0)break;
    keep.add(bestI);
  }
  return [...keep].sort((a,b)=>a-b).map(i=>lut[i]);
}

function evalLut(lut,c){
  let lo=0,hi=lut.length-1;
  while(hi-lo>1){const m=(lo+hi)>>1;if(lut[m][0]<=c)lo=m;else hi=m;}
  const [c0,p0]=lut[lo],[c1,p1]=lut[hi];
  return p0+(c-c0)*(p1-p0)/(c1-c0);
}

function fitLut(samples,{full_scale=4095,max_knots=16}={}){
  if(!Array.isArray(samples) || samples.length<2)throw new Error('Need at least 2 calibration samples');
  if(!Number.isSafeInteger(full_scale) || full_scale<2)throw new Error('Invalid full_scale');
  if(!Number.isInteger(max_knots) || max_knots<2 || max_knots>256)throw new Error('Invalid max_knots');

  const grouped=new Map();
  let maxSpread=0;
  for(const row of samples){
    const c=Array.isArray(row)?row[0]:row.count;
    const p=Array.isArray(row)?row[1]:row.Pa;
    if(!Number.isFinite(c) || c<0 || c>=full_scale || !Number.isFinite(p) || p<0 || p>1e9)
      throw new Error(`Invalid calibration sample: (${c}, ${p})`);
    if(!grouped.has(c))grouped.set(c,[]);
    grouped.get(c).push(p);
  }
  if(grouped.size<2)throw new Error('Need at least 2 distinct count values');

  const sorted=[...grouped.entries()].sort((a,b)=>a[0]-b[0]).map(([c,ps])=>{
    const lo=Math.min(...ps), hi=Math.max(...ps);
    if(hi-lo>maxSpread)maxSpread=hi-lo;
    return {c,p:ps.reduce((s,x)=>s+x,0)/ps.length,w:ps.length};
  });

  const mono=isotonic(sorted);
  const reduced=reduceKnots(mono,max_knots).map(([c,p])=>[c,Number(p.toFixed(3))]);

  // Verify the fitted LUT passes Taxels.adapter validation verbatim.
  Taxels.adapter({
    format:'taxels/1',
    layout:[{id:'cal',rows:1,cols:1,pitch_mm:5,unit:'counts',full_scale,lut:reduced}]
  });

  let sqErr=0, maxErr=0;
  for(const row of samples){
    const c=Array.isArray(row)?row[0]:row.count;
    const p=Array.isArray(row)?row[1]:row.Pa;
    const err=Math.abs(evalLut(reduced,c)-p);
    sqErr+=err*err;if(err>maxErr)maxErr=err;
  }
  return {
    full_scale,
    knots:reduced.length,
    samples:samples.length,
    distinct_counts:grouped.size,
    rmse_Pa:Number(Math.sqrt(sqErr/samples.length).toFixed(3)),
    max_abs_err_Pa:Number(maxErr.toFixed(3)),
    max_repeat_spread_Pa:Number(maxSpread.toFixed(3)),
    lut:reduced
  };
}

function parseInput(text,areaMm2){
  const trimmed=text.trim();
  if(trimmed.startsWith('[') || trimmed.startsWith('{')){
    const raw=JSON.parse(trimmed);
    const list=Array.isArray(raw)?raw:raw.samples;
    return list.map(x=>Array.isArray(x)?x:{count:x.count,Pa:x.Pa??(x.force_N!=null&&areaMm2?x.force_N*1e6/areaMm2:NaN)});
  }
  const lines=trimmed.split(/\r?\n/).map(s=>s.trim()).filter(s=>s && !s.startsWith('#'));
  const out=[];
  for(let i=0;i<lines.length;i++){
    const parts=lines[i].split(',').map(s=>s.trim());
    if(i===0 && /[a-zA-Z]/.test(parts[0]))continue; // skip CSV header
    const c=Number(parts[0]), v=Number(parts[1]);
    out.push([c,areaMm2 ? v*1e6/areaMm2 : v]);
  }
  return out;
}

function main(){
  const args=process.argv.slice(2);
  let file=null, fullScale=4095, maxKnots=16, areaMm2=null;
  for(let i=0;i<args.length;i++){
    if(args[i]==='--full-scale' && args[i+1])fullScale=Number(args[++i]);
    else if(args[i]==='--knots' && args[i+1])maxKnots=Number(args[++i]);
    else if(args[i]==='--area-mm2' && args[i+1])areaMm2=Number(args[++i]);
    else if(!args[i].startsWith('-') && !file)file=args[i];
    else throw new Error('Usage: node tools/calibrate.js <samples.csv|json> [--full-scale 4095] [--knots 16] [--area-mm2 AREA]');
  }
  if(!file || !fs.statSync(file).isFile())throw new Error('Expected calibration CSV/JSON file');
  const samples=parseInput(fs.readFileSync(file,'utf8'),areaMm2);
  console.log(JSON.stringify(fitLut(samples,{full_scale:fullScale,max_knots:maxKnots}),null,2));
}

if(require.main===module){
  try {main();}
  catch(err){console.error('Calibrate failed:',err.message);process.exitCode=1;}
}
module.exports={fitLut,isotonic,parseInput};
