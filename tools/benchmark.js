#!/usr/bin/env node
// Controlled synthetic grasp-policy benchmark comparing Fixed-Force, Normal-Only,
// and Tactile Advisor + 3D Wrench Guard across 6 challenging scenarios.
// Software ablation only — does NOT measure physical hardware grasp success rate.
'use strict';
const {Advisor}=require('../src/grip');
const Lab=require('../src/lab');
const Wrench=require('../src/wrench');
const {IncipientDetector}=require('../src/incipient');

const fiveFingers=[
  {id:'T',side:'a',share:1},{id:'I',side:'b',share:0.35},{id:'M',side:'b',share:0.30},
  {id:'R',side:'b',share:0.20},{id:'P',side:'b',share:0.15}
];

const SCENARIOS=[
  {id:'pouring',label:'杯中加水 (2.94→4.44 N)',steps:120,q0:4.0,com:[0,0,0],
    cfg:{model:'pinch',load_N:2.943,mu:0.55,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2},
    opts:{pour:true}},
  {id:'wet_drop',label:'湿滑低摩擦 (μ=0.38)',steps:120,q0:4.0,com:[0,0,0],
    cfg:{model:'pinch',load_N:2.943,mu:0.38,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2},
    opts:{}},
  {id:'rim_spot',label:'杯沿局部过压 (spot)',steps:80,q0:1.4,com:[0,0,0],
    cfg:{model:'pinch',load_N:1.2,mu:0.55,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2},
    opts:{spot:true}},
  {id:'dexterous_5f',label:'五指灵巧手加水',steps:120,q0:4.0,com:[0,0,0],
    cfg:{model:'multifinger',fingers:fiveFingers,load_N:2.943,mu:0.45,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2,
      contacts:{T:{},I:{limit_N:4},M:{limit_N:4},R:{limit_N:3},P:{limit_N:2.6}}},
    opts:{pour:true}},
  {id:'eccentric_30mm',label:'30 mm 偏心倾覆',steps:60,q0:4.0,com:[0,30,0],
    cfg:{model:'pinch',load_N:2.943,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2},
    opts:{}},
  {id:'supported_place',label:'有支撑放置减力',steps:120,q0:5.5,com:[0,0,0],
    cfg:{model:'pinch',load_N:2.943,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2},
    opts:{supported:true}}
];

function evaluatePolicy(scenario,policy){
  const {cfg,opts,steps,q0,com}=scenario;
  const adv=new Advisor(cfg);
  const det=new IncipientDetector();
  let q=policy==='fixed_6N'?6.0:policy==='normal_only_4N'?4.0:q0;
  let forceSum=0, maxPeakPa=0, coneViolations=0, overpressureFrames=0, blockFrames=0, tippingAlerts=0, preSlipFrames=0;

  for(let k=0;k<steps;k++){
    const t=k*25;
    const f=Lab.frame(cfg,t,q,opts);
    const res=adv.step(f,t);
    const w=Wrench.fromPlanarFrame(f,res,cfg,{com_offset_mm:com});
    const inc=det.step(f,res);

    forceSum+=q;
    const peak=Math.max(...res.pads.map(p=>p.peak_Pa));
    if(peak>maxPeakPa)maxPeakPa=peak;
    if(peak>=cfg.limit_Pa)overpressureFrames++;
    if(res.pads.some(p=>p.reserve_N!==undefined && p.reserve_N<=0))coneViolations++;
    if(res.state==='BLOCK')blockFrames++;
    if(policy==='tactile_advisor_3d' && w.status==='TIPPING_RISK')tippingAlerts++;
    if(policy==='tactile_advisor_3d' && inc.stage!=='STABLE')preSlipFrames++;

    // Closed-loop update per policy:
    if(policy==='tactile_advisor_3d' && res.next_N){
      const b0=cfg.model==='multifinger'?cfg.fingers[0].share:1;
      q=res.next_N[0]/b0;
    }
  }
  return {
    policy,
    mean_unilateral_N:Number((forceSum/steps).toFixed(2)),
    max_peak_kPa:Number((maxPeakPa/1000).toFixed(1)),
    overpressure_frames:overpressureFrames,
    cone_violations:coneViolations,
    block_frames:blockFrames,
    tipping_3d_alerts:tippingAlerts,
    pre_slip_alerts:preSlipFrames
  };
}

function runBenchmark(){
  const policies=['fixed_6N','normal_only_4N','tactile_advisor_3d'];
  const scenarios=SCENARIOS.map(sc=>{
    const results=Object.fromEntries(policies.map(p=>[p,evaluatePolicy(sc,p)]));
    const fixedMean=results.fixed_6N.mean_unilateral_N;
    const advMean=results.tactile_advisor_3d.mean_unilateral_N;
    const forceSavingPct=Number(((fixedMean-advMean)/fixedMean*100).toFixed(1));
    return {id:sc.id,label:sc.label,steps:sc.steps,force_saving_vs_fixed_pct:forceSavingPct,results};
  });
  return {
    software_only:true,
    note:'Synthetic virtual-feedback ablation; does not measure real hardware grasp success rate.',
    scenarios
  };
}

function formatMarkdown(report){
  const lines=[
    '# Tactile Grip Lab · 多策略抓握基准评测（合成软件对照）',
    '',
    '> 仅限合成虚拟反馈软件消融，不代表真机抓握成功率或玻璃容器安全阈值。',
    '',
    '| 场景 | 策略 | 平均单侧力 (N) | 最高峰压 (kPa) | 过压帧 | 摩擦锥越界帧 | 3D 倾覆告警 | 相对固定 6 N 省力 |',
    '|---|---|---:|---:|---:|---:|---:|---:|'
  ];
  const names={fixed_6N:'固定高夹力 (6 N)',normal_only_4N:'仅法向恒力 (4 N)',tactile_advisor_3d:'触觉余量 + 3D 力旋量'};
  for(const sc of report.scenarios){
    for(const key of ['fixed_6N','normal_only_4N','tactile_advisor_3d']){
      const r=sc.results[key];
      const save=key==='tactile_advisor_3d'?`${sc.force_saving_vs_fixed_pct>0?'+':''}${sc.force_saving_vs_fixed_pct}%`:'—';
      lines.push(`| ${sc.label} | ${names[key]} | ${r.mean_unilateral_N.toFixed(2)} | ${r.max_peak_kPa.toFixed(1)} | ${r.overpressure_frames} | ${r.cone_violations} | ${r.tipping_3d_alerts} | ${save} |`);
    }
  }
  return lines.join('\n');
}

if(require.main===module){
  const report=runBenchmark();
  console.log(process.argv.includes('--json')?JSON.stringify(report,null,2):formatMarkdown(report));
}
module.exports={runBenchmark,formatMarkdown};
