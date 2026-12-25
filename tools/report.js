#!/usr/bin/env node
// Zero-dependency standalone HTML research report generator:
// renders Multi-Strategy Grasp Benchmark SVG charts + Cross-Sensor Tactile Fingerprint 2D PCA.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {runBenchmark}=require('./benchmark');
const Lab=require('../src/lab');
const Fingerprint=require('../src/fingerprint');

const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

function synthPad(rows,cols,pitch_mm,shape,rot=0){
  const cx=(cols*pitch_mm)/2,cy=(rows*pitch_mm)/2;
  let sum=0;
  const raw=Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>{
    const dx=(c+0.5)*pitch_mm-cx,dy=(r+0.5)*pitch_mm-cy;
    const rx=dx*Math.cos(rot)-dy*Math.sin(rot),ry=dx*Math.sin(rot)+dy*Math.cos(rot);
    const v=shape==='spot'?Math.exp(-0.5*((rx/2.0)**2+(ry/2.0)**2)):
      shape==='band'?Math.exp(-0.5*((rx/7.0)**2+(ry/1.4)**2)):
      Math.exp(-0.5*(((Math.hypot(rx,ry)-5.5)/1.3)**2));
    sum+=v;return v;
  }));
  const scale=4.0*1e6/(sum*pitch_mm*pitch_mm);
  return {t_ms:0,phase:'free',slip:false,pads:[{id:'p',status:'ok',pitch_mm,p_Pa:raw.map(row=>row.map(v=>v*scale)),shear_N:null}]};
}

function buildCrossSensorPca(){
  const bank=new Fingerprint.CrossSensorBank();
  const cfg={model:'pinch',load_N:2.943,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
  bank.learn('光学 24×16 · 点压',{...synthPad(24,16,1.25,'spot',0)},{group:'点压'});
  bank.learn('粗阵列 8×8 旋65° · 点压',{...synthPad(8,8,2.5,'spot',1.13)},{group:'点压'});
  bank.learn('光学 24×16 · 线带',{...synthPad(24,16,1.25,'band',0)},{group:'线带'});
  bank.learn('粗阵列 8×8 旋65° · 线带',{...synthPad(8,8,2.5,'band',1.13)},{group:'线带'});
  bank.learn('光学 24×16 · 空心环',{...synthPad(24,16,1.25,'ring',0)},{group:'空心环'});
  bank.learn('粗阵列 8×8 旋65° · 空心环',{...synthPad(8,8,2.5,'ring',1.13)},{group:'空心环'});
  bank.learn('双指夹杯 24×16',Lab.frame(cfg,0,4),{group:'宽斑'});
  const dex=Lab.open(require('../examples/dexterous.json')).recording.frames[0];
  bank.learn('五指灵巧手 (混合传感器)',dex,{group:'宽斑'});
  return bank.project2D();
}

function renderBenchmarkSvg(bench){
  const W=860,H=290,padL=60,padR=24,padT=34,padB=62;
  const plotW=W-padL-padR,plotH=H-padT-padB;
  const maxKpa=460;
  const y=v=>padT+plotH*(1-Math.min(maxKpa,v)/maxKpa);
  const colors={fixed_6N:'#c95b3c',normal_only_4N:'#d99b38',tactile_advisor_3d:'#147a72'};
  const groupW=plotW/bench.scenarios.length;
  const barW=Math.min(24,(groupW-24)/3);
  let bars='';
  bench.scenarios.forEach((sc,i)=>{
    const gx=padL+i*groupW+12;
    ['fixed_6N','normal_only_4N','tactile_advisor_3d'].forEach((k,j)=>{
      const val=sc.results[k].max_peak_kPa;
      const bx=gx+j*(barW+4), by=y(val), bh=padT+plotH-by;
      bars+=`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${colors[k]}"><title>${esc(sc.label)} · ${k}: ${val} kPa</title></rect>`;
    });
    const short=sc.label.replace(/\s*\(.*\)/,'');
    bars+=`<text x="${(gx+barW*1.5+4).toFixed(1)}" y="${H-34}" text-anchor="middle" font-size="11" fill="#354d4f">${esc(short)}</text>`;
    bars+=`<text x="${(gx+barW*1.5+4).toFixed(1)}" y="${H-18}" text-anchor="middle" font-size="10" fill="#147a72">省力 ${sc.force_saving_vs_fixed_pct>0?'+':''}${sc.force_saving_vs_fixed_pct}%</text>`;
  });
  let grid='';
  for(const tick of [0,120,240,360,450]){
    const ty=y(tick);
    const isLim=tick===120;
    grid+=`<line x1="${padL}" y1="${ty.toFixed(1)}" x2="${W-padR}" y2="${ty.toFixed(1)}" stroke="${isLim?'#b93c28':'#e2e8e6'}" stroke-dasharray="${isLim?'6 4':''}" stroke-width="${isLim?1.6:1}"/>`;
    grid+=`<text x="${padL-8}" y="${(ty+4).toFixed(1)}" text-anchor="end" font-size="11" fill="${isLim?'#b93c28':'#5a7070'}">${tick}${isLim?' 限值':''}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="最高峰压对比与 120 kPa 安全限值">
    ${grid}${bars}
    <g font-size="11" fill="#2c4446">
      <rect x="${padL}" y="8" width="12" height="12" rx="2" fill="#c95b3c"/><text x="${padL+18}" y="18">固定高夹力 6 N</text>
      <rect x="${padL+130}" y="8" width="12" height="12" rx="2" fill="#d99b38"/><text x="${padL+148}" y="18">仅法向恒力 4 N</text>
      <rect x="${padL+265}" y="8" width="12" height="12" rx="2" fill="#147a72"/><text x="${padL+283}" y="18">触觉余量 + 3D 力旋量</text>
    </g></svg>`;
}

function renderPcaSvg(pca){
  const W=860,H=300,padL=54,padR=28,padT=28,padB=36;
  const sx=x=>padL+(x+1.18)/2.36*(W-padL-padR);
  const sy=y=>H-padB-(y+1.18)/2.36*(H-padT-padB);
  const palette={'点压':'#147a72','线带':'#c95b3c','空心环':'#3d5a99','宽斑':'#7d5396'};
  let pts='';
  const placed=[];
  for(const pt of pca.points){
    const cx=sx(pt.x),cy=sy(pt.y),col=palette[pt.meta.group]||'#2a4d4c';
    const anchor=cx>W-210?'end':'start';
    const tx=anchor==='end'?cx-10:cx+10;
    let ty=cy+4, step=1;
    while(placed.some(p=>Math.abs(tx-p.tx)<190 && Math.abs(ty-p.ty)<16) && step<10){
      ty=cy+4+(step%2?1:-1)*Math.ceil(step/2)*16;
      step++;
    }
    ty=Math.max(padT+14,Math.min(H-padB-6,ty));
    placed.push({tx,ty});
    if(Math.abs(ty-(cy+4))>5){
      pts+=`<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${tx.toFixed(1)}" y2="${(ty-3).toFixed(1)}" stroke="#aabbb8" stroke-width="1"/>`;
    }
    pts+=`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6.5" fill="${col}" stroke="#fff" stroke-width="1.8"/>`;
    pts+=`<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" font-size="11.5" fill="#1b3436">${esc(pt.label)}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="跨传感器触觉指纹 2D PCA 投影">
    <rect x="${padL}" y="${padT}" width="${W-padL-padR}" height="${H-padT-padB}" fill="#fafbf8" stroke="#dce5e2"/>
    <line x1="${padL}" y1="${sy(0).toFixed(1)}" x2="${W-padR}" y2="${sy(0).toFixed(1)}" stroke="#dce5e2" stroke-dasharray="4 4"/>
    <line x1="${sx(0).toFixed(1)}" y1="${padT}" x2="${sx(0).toFixed(1)}" y2="${H-padB}" stroke="#dce5e2" stroke-dasharray="4 4"/>
    ${pts}
    <text x="${W/2}" y="${H-10}" text-anchor="middle" font-size="11" fill="#516868">PC1（方差解释 ${(pca.variance_explained[0]*100).toFixed(1)}%）</text>
    <text x="16" y="${H/2}" text-anchor="middle" font-size="11" fill="#516868" transform="rotate(-90 16 ${H/2})">PC2（${(pca.variance_explained[1]*100).toFixed(1)}%）</text>
  </svg>`;
}

function generateReportHtml(){
  const bench=runBenchmark();
  const pca=buildCrossSensorPca();
  const rows=bench.scenarios.map(sc=>{
    const f=sc.results.fixed_6N, n=sc.results.normal_only_4N, a=sc.results.tactile_advisor_3d;
    return `<tr><td>${esc(sc.label)}</td><td>${f.max_peak_kPa} kPa (${f.overpressure_frames} 过压)</td>
      <td>${n.cone_violations} 越界 / ${n.overpressure_frames} 过压</td>
      <td><strong>${a.mean_unilateral_N.toFixed(2)} N</strong> · ${a.max_peak_kPa} kPa · <strong>${a.overpressure_frames}</strong> 过压 · <strong>${a.cone_violations}</strong> 越界 · 3D 告警 ${a.tipping_3d_alerts}</td>
      <td class="pos">${sc.force_saving_vs_fixed_pct>0?'+':''}${sc.force_saving_vs_fixed_pct}%</td></tr>`;
  }).join('\n');

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>Tactile Grip Lab · 多策略抓握基准与跨传感器触觉指纹报告</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f6f2;color:#172c30;font:14px/1.6 "Helvetica Neue",Arial,"Noto Sans CJK SC",sans-serif}
main{width:min(980px,94%);margin:24px auto 48px}header{border-bottom:1px solid #d7deda;padding-bottom:14px;margin-bottom:20px}
h1{margin:0 0 6px;font-size:26px;letter-spacing:-.6px}h2{margin:0 0 10px;font-size:17px;color:#113d40}
.meta{color:#506464;font-size:13px}section{background:#fff;border:1px solid #e6eae8;border-radius:10px;padding:20px;margin-bottom:18px}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:14px}th,td{padding:8px 10px;border-top:1px solid #e8ecea;text-align:left}
th{background:#f3f6f4;color:#274446;font-weight:600}.pos{color:#147a72;font-weight:700;font-family:Consolas,monospace}
.banner{background:#fff3e0;color:#7a4512;padding:10px 14px;border-radius:6px;font-size:13px;margin-bottom:16px}
</style></head><body><main>
<header><h1>Tactile Grip Lab · 触觉智能与抓握策略可视化报告</h1>
<div class="meta">零第三方依赖离线单文件报告 · 涵盖 6 场景多策略抓握消融与异构传感器 2D PCA 物理指纹投影</div></header>
<div class="banner"><strong>边界声明：</strong>本报告基于合成虚拟反馈与标准化物理模型生成，仅用于算法对照与跨传感器几何分析，不代表真机抓握成功率或玻璃容器安全阈值。</div>
<section><h2>1. 多策略最高峰压对比（红虚线 = 120 kPa 限值）与相对省力</h2>
${renderBenchmarkSvg(bench)}
<table><thead><tr><th>场景</th><th>固定高夹力 (6 N)</th><th>仅法向恒力 (4 N)</th><th>触觉余量 + 3D 力旋量</th><th>省力</th></tr></thead><tbody>${rows}</tbody></table></section>
<section><h2>2. 跨传感器物理触觉指纹 2D PCA 空间投影</h2>
<p class="meta">同一物理接触几何（点压、线带、空心环）分别在 <strong>24×16 @ 1.25 mm 光学阵列</strong> 与 <strong>旋转 65° 的 8×8 @ 2.5 mm 粗阵列</strong> 上采样，并在同一 10 维物理指纹空间中自然聚类（同色紧邻）。仅描述空间接触几何相似性，不构成物体材质或身份证明。</p>
${renderPcaSvg(pca)}</section>
</main></body></html>`;
}

function main(){
  const args=process.argv.slice(2);
  let out=null, force=false;
  for(let i=0;i<args.length;i++){
    if(args[i]==='--out' && args[i+1])out=path.resolve(args[++i]);
    else if(args[i]==='--force')force=true;
    else throw new Error('Usage: node tools/report.js --out <report.html> [--force]');
  }
  if(!out)throw new Error('Usage: node tools/report.js --out <report.html> [--force]');
  if(fs.existsSync(out) && !force)throw new Error(`Refusing to overwrite existing file: ${out} (pass --force to overwrite)`);
  fs.mkdirSync(path.dirname(out),{recursive:true});
  const html=generateReportHtml();
  fs.writeFileSync(out,html,'utf8');
  console.log(`generated ${out} (${Buffer.byteLength(html)} bytes)`);
}

if(require.main===module){
  try {main();}
  catch(err){console.error('Report failed:',err.message);process.exitCode=1;}
}
module.exports={generateReportHtml,buildCrossSensorPca};
