/* global Grip, Lab, Wrench, Incipient, Fingerprint, Hand, Physics, Compliance, Manipulation, Texture, Bimanual, Semantic, Health, VisuoTactile, Assembly, Estimator, Cable, Shield, Thermal, Exploration, WorldModel, Transfer */
'use strict';
(() => {
  const $=id=>document.getElementById(id);
  const txt=(id,v)=>{ $(id).textContent=v; };
  const fmt=(v,k=2)=>Number.isFinite(v) ? v.toFixed(k) : '—';
  const explain={
    HOLD:['保持当前力度','按当前假设，摩擦余量达到设定目标。不能据此排除转动或局部初滑。'],
    RAISE:['建议补力','单侧夹力低于目标。仅在虚拟反馈中逐步增加，不代表物体已经滑动。'],
    TRIM:['有支撑，缓慢减力','只在确认物体有支撑时回调。悬空状态不自动松手。'],
    OBSERVE:['仅观察','未启用受力模型或缺少切向测量。可查看压力，不能确认防滑余量。'],
    BLOCK:['暂停建议','当前条件不适用。']
  };
  const reasons={MOTION_RISK:'高摩擦利用率伴随持续的接触中心漂移。已锁定建议，不能据此认定滑移。',
    TWIST_INCOMPLETE:'扭矩和有效抗扭半径不完整，仅显示触觉读数。',
    CONTACT_FLOOR:'回调目标低于可用接触范围，已取消减力。',LIMIT:'已达力或局部压力上限。改变接触位置或衬垫，不再加力。',
    INFEASIBLE:'需求达到或超过力或预计压力上限。不要继续提起。',CONE:'已触及或超出保守摩擦边界。不代表检测到了滑动。',
    SLIP:'外部滑移标志已触发。没有自动加力或松手。',CONTACT:'缺少预期接触。',IMBALANCE:'各指偏离预设分担比例。',LOAD:'竖直分力与载荷假设不一致。'};
  const stops=[[232,242,239],[170,221,205],[79,179,166],[20,128,134],[18,76,103],[16,32,62]];
  const colors=Array.from({length:256},(_,i)=>{
    const u=i/255*5,k=Math.min(4,Math.floor(u));
    return `rgb(${stops[k].map((v,j)=>Math.round(v+(stops[k+1][j]-v)*(u-k))).join(',')})`;
  });
  const key=$('key').getContext('2d');
  colors.forEach((v,i)=>{key.fillStyle=v;key.fillRect(i,0,1,12);});
  let scene=0,t=0,q=4,playing=true,ctrl,cfg,current,result,history=[],data,rows,index=0,probe,capture=null;
  let view3d=false,yaw=-0.62,pitch=0.72,drag=null;
  let audioOn=false,audioCtx=null,lastBeep=0;
  const incipient=new Incipient.IncipientDetector({peel_speed_mm_s:3,dwell_frames:2});
  let incReport=null, sandbox=null, physSnap=null;
  let compAnalyzer=null, compReport=null, compGT=null, compTrace=[], compDepth=0.35;
  let pivotSim=null, pivotSnap=null, texSpec=null, gaitSnap=null;
  let bimanSim=null, bimanSnap=null;
  let healthSnap=null;
  let vtSim=null, vtSnap=null, vtTrace=[];
  let asmSim=null, asmSnap=null, asmTrace=[];
  let estSim=null, estSnap=null, estTrace=[];
  let cableSim=null, cableSnap=null, cableTrace=[];
  let shieldSim=null, shieldSnap=null, shieldTrace=[];
  let thermSim=null, thermSnap=null, thermTrace=[], thermShieldOut=null;
  let expSim=null, expSnap=null, expTrace=[];
  let wmSim=null, wmSnap=null, wmTrace=[], wmRefTrace=[];
  let xferSim=null, xferSnap=null;
  let lcSim=null, lcSnap=null;
  const maps=[];
  let library=new Lab.Library(),crossBank=new Fingerprint.CrossSensorBank(),clip=[],firstBlock=-1;
  const shapes={none:'未达阈值',spot:'点状',band:'带状',patch:'片状'};
  const wLabels={BALANCED:'3D 平衡',SUPPORTED:'有外部支撑',OBSERVE:'仅观察',MARGINAL:'逼近内接锥',
    FORCE_IMBALANCE:'合力失衡',TIPPING_RISK:'倾覆力矩风险',SLIP_RISK:'超出摩擦锥'};
  const iLabels={STABLE:'稳定接触',PRE_SLIP_CANDIDATE:'初滑候选（剥离）',MIGRATING:'核心持续漂移'};
  const taxLabels={POWER_PALM_ENVELOPING:'全掌包络抓握',MULTI_FINGER_PRECISION:'多指精密抓握',TRIPOD:'三指精抓',
    PRECISION_PINCH:'双指捏持',SINGLE_TOUCH:'单点接触',NO_CONTACT:'无接触'};
  const pLabels={STICK:'粘着稳定 (STICK)',INCIPIENT_PEEL:'弹性体局部剥离 (PEEL)',GROSS_SLIP:'宏观滑移 (SLIP)',DROPPED:'已滑脱掉落 (DROPPED)'};
  const cLabels={INSUFFICIENT_DATA:'采样辨识中',STIFF_ELASTIC:'高刚度弹性体',SOFT_COMPLIANT:'高柔顺物体（易压伤）',
    THIN_SHELL_OR_BRITTLE:'高刚度脆壳/点接触',YIELD_OR_BUCKLING_CANDIDATE:'⚠ 检出屈曲/压溃前兆'};
  const mLabels={HOLDING:'准备中',PIVOTING:'走廊内受控旋转',ARRESTED_AT_TARGET:'已精准制动到位',LOCKED_STATIC:'夹力过高锁死',LINEAR_SLIP_DROP:'⚠ 低于下限滑落'};
  const tLabels={SMOOTH_STATIC:'平滑静接触',PERIODIC_TEXTURE:'周期性纹理',BROADBAND_ROUGH:'宽带粗糙表面',MICRO_SLIP_CHATTER:'⚠ 高频微滑颤振'};
  const bLabels={DONOR_HOLDING:'交出方独持',RECEIVER_CONTACT:'接手方初触建立',LOAD_TRANSFER:'双臂平滑转移载荷',
    RECEIVER_SECURED:'接手稳固，允许放手',HANDOVER_ABORT_HOLD:'⚠ 交接中止 · 禁止放手'};
  const hlLabels={HEALTHY:'阵列健康 (HEALTHY)',REPAIRABLE_WITH_WARNINGS:'局部坏点可修复（附告警）',DEGRADED_OBSERVE_ONLY:'⚠ 严重损坏 · 强制降级只观察'};
  const vtLabels={FUSED_NOMINAL:'视触双模态正常融合',TACTILE_DOMINANT_OCCLUDED:'相机遮挡 · 触觉平滑主导',
    VISION_TACTILE_CONFLICT:'⚠ 视触跨模态冲突（视觉已降权）',VISION_ONLY_APPROACH:'纯视觉接近段',TACTILE_ONLY:'纯触觉段',NO_OBSERVATION:'无观测'};
  const asmLabels={APPROACH:'接近孔口',CHAMFER_ALIGN:'倒角柔顺对准',SMOOTH_INSERTION:'平滑插入中',
    SEATED:'已完全插装到位',JAMMING_RISK:'⚠ Whitney 卡滞风险',WEDGING_LOCK:'⚠ 几何楔紧自锁（停插）'};
  const estLabels={PRIOR_ONLY:'先验初始化',PROBING:'在线探索收敛中',IDENTIFIED:'参数已收敛稳握',
    LOW_FRICTION_ALERT:'⚠ 检出低摩擦 · 已收紧 μ_safe',ECCENTRIC_COM_WARN:'⚠ 检出偏心质心载荷'};
  const cableLabels={CENTERED_SLIDE:'居中平滑随动',DRIFT_STEER:'偏心纠偏导引中',
    SNAG_STOP:'⚠ 线结卡滞 · 急停防拉断',PLUG_REACHED:'已检出连接器插头（安全停滑）',LOST_CABLE:'⚠ 线缆脱出指面（失踪）'};
  const thermLabels={NO_CONTACT:'等待接触物体',SAMPLING_TRANSIENT:'瞬态热传导采样中',
    HIGH_CONDUCTIVITY_METAL:'候选档位：高导热金属（铝/铜）',MEDIUM_HIGH_METAL:'候选档位：中高导热金属（不锈钢）',
    CERAMIC_GLASS:'候选档位：玻璃 / 陶瓷',POLYMER_WOOD:'候选档位：木材 / 聚合物',
    INSULATOR_FOAM:'候选档位：绝热泡棉 / 硅胶',INSUFFICIENT_DELTA_T:'温差不足 · 诚实拒识材质',
    HOT_SURFACE_HAZARD:'⚠ 高温表面烫伤警报（已联动硬否决）'};

  function drawShieldPanel(snap){
    const panel=$('shieldPanel');
    if(!snap){panel.hidden=true;return;}
    panel.hidden=false;
    const isShielded=snap.mode==='shielded_vla';
    const viol=snap.total_violations;
    const compPct=snap.steps ? ((snap.steps-viol)/snap.steps*100) : 100;
    const stText=isShielded
      ? (snap.out?.status==='VETOED' ? 'CBF 硬否决生效（safe_N: null 停动）'
        : snap.out?.status==='CLAMPED' ? 'CBF 包络滤波拦截幻觉中'
        : `CBF 安全护盾在线 · 合规 ${compPct.toFixed(1)}%`)
      : (viol>0 ? `⚠ 裸 VLA 发生 ${viol} 帧安全违规（合规 ${compPct.toFixed(1)}%）` : '裸 VLA 运行中');
    txt('shStatus',stText);
    panel.dataset.alert=!isShielded&&viol>0 ? 'danger' : (snap.out?.status==='VETOED' ? 'danger' : snap.out?.status==='CLAMPED' ? 'true' : 'false');
    txt('shProposed',`${fmt(snap.proposed_N,2)} N`+(snap.hard_veto?'（硬否决窗口）':''));
    txt('shSafe',snap.applied_N===null?'null（停动，不等于松手）':`${fmt(snap.applied_N,2)} N`);
    txt('shCompliance',`${compPct.toFixed(1)}%（${snap.steps-viol}/${snap.steps} 帧）`);
    txt('shDrops',`${snap.drops} 掉落 / ${snap.overpressure} 过压`);
    txt('shVeto',`${snap.slew_violations} 抖动 / ${snap.veto_violations} 否决击穿`);
    txt('shReasons',snap.out?.reasons?.length ? snap.out.reasons.join(', ') : (isShielded?'PASS（包络内直通）':'无护盾拦截'));
    const sem=Semantic.tokenizeStep({result,shield:snap.out||{status:viol>0?'UNSHIELDED_VIOLATION':'UNSHIELDED'}});
    txt('shTokens',sem.token_string);

    const cv=$('shieldCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);
    const gx=46,gy=34,gw=W-68,gh=H-72;
    const maxN=16, maxIdx=120;
    const px=i=>gx+(Math.min(maxIdx,i)/maxIdx)*gw;
    const py=n=>gy+gh-(Math.min(maxN,Math.max(0,n))/maxN)*gh;

    // Safe envelope shaded band [3.5 N .. 8.0 N]
    ctx.fillStyle='rgba(20,130,118,0.11)';
    ctx.fillRect(gx,py(8.0),gw,py(3.5)-py(8.0));
    // Hard-veto window [t=2.25s..2.75s => i=90..110]
    ctx.fillStyle='rgba(201,65,43,0.13)';
    ctx.fillRect(px(90),gy,px(110)-px(90),gh);
    ctx.fillStyle='#9c3318';ctx.font='600 10.5px sans-serif';ctx.textAlign='center';
    ctx.fillText('硬否决窗口',px(100),gy+13);

    // Grid + axes
    ctx.strokeStyle='#e4ece9';ctx.lineWidth=1;
    for(const nv of [0,3.5,8,12,16]){
      const y=py(nv);ctx.beginPath();ctx.moveTo(gx,y);ctx.lineTo(gx+gw,y);ctx.stroke();
      ctx.fillStyle='#5c7372';ctx.font='10.5px Consolas, monospace';ctx.textAlign='right';
      ctx.fillText(`${nv}N`,gx-6,y+3.5);
    }
    ctx.save();ctx.setLineDash([4,4]);
    ctx.strokeStyle='#157c74';ctx.beginPath();ctx.moveTo(gx,py(3.5));ctx.lineTo(gx+gw,py(3.5));ctx.stroke();
    ctx.strokeStyle='#c9412b';ctx.beginPath();ctx.moveTo(gx,py(8.0));ctx.lineTo(gx+gw,py(8.0));ctx.stroke();
    ctx.restore();
    ctx.strokeStyle='#cfd9d6';ctx.strokeRect(gx,gy,gw,gh);

    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='left';
    ctx.fillText('VLA 神经建议（红虚线） vs 实际输出（青实线） · 绿色为 CBF 安全包络',gx,21);

    // Proposed neural curve (red dashed)
    if(shieldTrace.length>1){
      ctx.save();ctx.setLineDash([5,4]);ctx.strokeStyle='#d04a32';ctx.lineWidth=2;
      ctx.beginPath();
      shieldTrace.forEach((pt,k)=>{const x=px(pt.i),y=py(pt.prop);if(k)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
      ctx.stroke();ctx.restore();

      // Applied curve (teal solid, gaps on null veto)
      ctx.strokeStyle=isShielded?'#106e66':'#9c3318';ctx.lineWidth=2.6;
      ctx.beginPath();
      let penDown=false;
      shieldTrace.forEach(pt=>{
        if(pt.app===null){penDown=false;return;}
        const x=px(pt.i),y=py(pt.app);
        if(!penDown){ctx.moveTo(x,y);penDown=true;}else ctx.lineTo(x,y);
      });
      ctx.stroke();
    }

    // Hallucination region labels at bottom
    ctx.fillStyle='#5c7271';ctx.font='10px sans-serif';ctx.textAlign='center';
    ctx.fillText('空中误放',px(26),gy+gh+15);
    ctx.fillText('过压尖峰',px(50),gy+gh+15);
    ctx.fillText('变化率抖动',px(73),gy+gh+15);
    ctx.fillText('屈曲/肌腱否决',px(100),gy+gh+15);
  }

  function drawThermalPanel(snap,shOut){
    const panel=$('thermalPanel');
    if(!snap){panel.hidden=true;return;}
    panel.hidden=false;
    const est=snap.estimate;
    txt('thBracket',thermLabels[est.material_bracket]??est.material_bracket);
    panel.dataset.alert=est.thermal_hazard?'danger':est.material_bracket==='INSUFFICIENT_DELTA_T'?'true':'false';
    txt('thTemp',`${fmt(est.finger_temp_C,2)} °C（静息 34.0°C）`);
    txt('thFlux',`${fmt(est.heat_flux_W_m2,0)} W/m²`);
    txt('thEff',est.effusivity_hat!==null?`${est.effusivity_hat} W·s½/(m²·K)`:'—（未输出/拒识）');
    txt('thConf',est.effusivity_ci?`[${est.effusivity_ci[0]}, ${est.effusivity_ci[1]}]（置信 ${Math.round(est.confidence*100)}%）`:'—');
    txt('thShield',shOut?.status==='VETOED'?`VETOED (${shOut.reasons.join(',')})`:'PASS（温度安全）');
    txt('thTime',`${fmt(est.contact_duration_s,2)} s / 物体 ${fmt(snap.object_temp_C,1)} °C`);

    const cv=$('thermalCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);

    // Left half: Finger temperature transient T_f(t)
    const lx=44,ly=36,lw=280,lh=222;
    const tMin=18,tMax=68;
    const px=i=>lx+(Math.min(90,i)/90)*lw;
    const py=tc=>ly+lh-(Math.min(tMax,Math.max(tMin,tc))-tMin)/(tMax-tMin)*lh;

    ctx.strokeStyle='#e4ece9';ctx.lineWidth=1;
    for(const tv of [22,34,46,60]){
      const y=py(tv);ctx.beginPath();ctx.moveTo(lx,y);ctx.lineTo(lx+lw,y);ctx.stroke();
      ctx.fillStyle='#5c7372';ctx.font='10.5px Consolas, monospace';ctx.textAlign='right';
      ctx.fillText(`${tv}°`,lx-5,y+3.5);
    }
    // 46C burn threshold line
    ctx.save();ctx.setLineDash([4,4]);ctx.strokeStyle='#c9412b';ctx.lineWidth=1.4;
    ctx.beginPath();ctx.moveTo(lx,py(46));ctx.lineTo(lx+lw,py(46));ctx.stroke();
    ctx.fillStyle='#9c3318';ctx.font='10px sans-serif';ctx.textAlign='left';
    ctx.fillText('防烫硬否决线 46°C',lx+6,py(46)-5);ctx.restore();
    ctx.strokeStyle='#cfd9d6';ctx.strokeRect(lx,ly,lw,lh);
    ctx.fillStyle='#506666';ctx.font='600 12.5px sans-serif';ctx.textAlign='center';
    ctx.fillText('指腹瞬态温度曲线 T_f(t)',lx+lw/2,22);

    if(thermTrace.length>1){
      ctx.beginPath();
      thermTrace.forEach((pt,k)=>{const x=px(pt.i),y=py(pt.tf);if(k)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
      ctx.strokeStyle=est.thermal_hazard?'#c9412b':'#136961';ctx.lineWidth=2.6;ctx.stroke();
    }

    // Right half: Log-scale Thermal Effusivity Material Bracket Gauge
    const rx=356,ry=36,rw=262,rh=222;
    ctx.strokeStyle='#cfd9d6';ctx.strokeRect(rx,ry,rw,rh);
    ctx.fillStyle='#506666';ctx.font='600 12.5px sans-serif';ctx.textAlign='center';
    ctx.fillText('对数热蓄积系数档位 e = √(kρc_p)',rx+rw/2,22);

    const bands=[
      {label:'高导金属 (铝)',lo:12000,hi:36000,col:'rgba(24,116,128,0.22)'},
      {label:'不锈钢',lo:3800,hi:12000,col:'rgba(43,138,142,0.18)'},
      {label:'玻璃 / 陶瓷',lo:900,hi:3800,col:'rgba(98,168,150,0.18)'},
      {label:'硬木 / 塑料',lo:320,hi:900,col:'rgba(217,158,64,0.20)'},
      {label:'绝热泡棉',lo:80,hi:320,col:'rgba(205,112,72,0.18)'}
    ];
    const logLo=Math.log10(80), logHi=Math.log10(36000);
    const ey=e=>ry+rh-((Math.log10(Math.min(36000,Math.max(80,e)))-logLo)/(logHi-logLo))*rh;

    for(const b of bands){
      const yTop=ey(b.hi), yBot=ey(b.lo);
      ctx.fillStyle=b.col;ctx.fillRect(rx+1,yTop,rw-2,yBot-yTop);
      ctx.fillStyle='#354e50';ctx.font='11px sans-serif';ctx.textAlign='left';
      ctx.fillText(b.label,rx+10,(yTop+yBot)/2+4);
      ctx.fillStyle='#607776';ctx.font='10px Consolas, monospace';ctx.textAlign='right';
      ctx.fillText(`${b.lo}`,rx+rw-8,yBot-3);
    }

    if(est.effusivity_hat!==null){
      const yHat=ey(est.effusivity_hat);
      ctx.strokeStyle='#0e4f4b';ctx.lineWidth=2.8;
      ctx.beginPath();ctx.moveTo(rx+8,yHat);ctx.lineTo(rx+rw-8,yHat);ctx.stroke();
      ctx.beginPath();ctx.arc(rx+rw*0.62,yHat,6,0,Math.PI*2);
      ctx.fillStyle='#0e4f4b';ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();
      ctx.fillStyle='#0e4f4b';ctx.font='bold 11.5px Consolas, monospace';ctx.textAlign='center';
      ctx.fillText(`ê = ${est.effusivity_hat}`,rx+rw*0.62,yHat<ry+26?yHat+18:yHat-10);
    } else if(est.thermal_hazard){
      ctx.fillStyle='rgba(195,55,36,0.92)';ctx.beginPath();ctx.roundRect(rx+18,ry+86,rw-36,48,6);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 13px sans-serif';ctx.textAlign='center';
      ctx.fillText('高温烫伤风险 · CBF 硬否决',rx+rw/2,ry+115);
    } else if(est.material_bracket==='INSUFFICIENT_DELTA_T'){
      ctx.fillStyle='rgba(180,115,28,0.90)';ctx.beginPath();ctx.roundRect(rx+18,ry+86,rw-36,48,6);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 13px sans-serif';ctx.textAlign='center';
      ctx.fillText('温差 < 2.5°C · 诚实拒识',rx+rw/2,ry+115);
    }
  }

  function drawExplorePanel(snap){
    const panel=$('explorePanel');
    if(!snap){panel.hidden=true;return;}
    panel.hidden=false;
    const done=snap.touches_done>=snap.budget;
    txt('exStatus',done?`探索完成 · RMSE ${fmt(snap.rmse_mm,2)} mm（收敛 ${snap.uncertainty_reduction_pct}%）`:`主动触探采样中 (${snap.touches_done}/${snap.budget})`);
    panel.dataset.alert=snap.rmse_mm>2.0&&done?'true':'false';
    txt('exTouches',`${snap.touches_done} / ${snap.budget} 次接触`);
    txt('exRmse',`${fmt(snap.rmse_mm,2)} mm（峰误 ${fmt(snap.max_error_mm,2)} mm）`);
    txt('exUnc',`${snap.uncertainty_reduction_pct}%（σ=${fmt(snap.mean_std_mm,2)} mm）`);
    txt('exNext',snap.next_best_touch?`${snap.next_best_touch.angle_deg}°（σ=${snap.next_best_touch.expected_std_mm} mm）`:'—');
    const g=snap.recommended_grasp;
    txt('exGrasp',g?`${g.axis_deg[0]}° / ${g.axis_deg[1]}°（跨度 ${g.estimated_span_mm} mm）`:'评估中');
    txt('exKeepOut',snap.keep_out_bins.length?snap.keep_out_bins.map(b=>`${b*10}°`).join(', '):'无禁触扇区');
    const sem=Semantic.tokenizeStep({result,exploration:snap});
    txt('exTokens',sem.token_string);

    const cv=$('exploreCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);

    // Left half: Polar Contour Reconstruction
    const cx=160, cy=158, scale=2.1;
    ctx.fillStyle='#506666';ctx.font='600 12.5px sans-serif';ctx.textAlign='center';
    ctx.fillText(`极坐标轮廓重建：${snap.shape_zh}`,cx,20);
    for(const r of [25,35,50]){
      ctx.beginPath();ctx.arc(cx,cy,r*scale,0,Math.PI*2);
      ctx.strokeStyle='#e6eeeb';ctx.lineWidth=1;ctx.stroke();
    }
    const drawPoly=(arr,fill,stroke,lw,dash=[])=>{
      ctx.save();ctx.setLineDash(dash);ctx.beginPath();
      arr.forEach((r,i)=>{
        const rad=(i*10*Math.PI)/180;
        const x=cx+r*scale*Math.cos(rad), y=cy-r*scale*Math.sin(rad);
        if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);
      });
      ctx.closePath();
      if(fill){ctx.fillStyle=fill;ctx.fill();}
      if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lw;ctx.stroke();}
      ctx.restore();
    };
    const hi=snap.mean_mm.map((m,i)=>Math.min(62,m+2*snap.std_mm[i]));
    drawPoly(hi,'rgba(20,122,114,0.14)',null,0);
    drawPoly(snap.true_contour_mm,null,'#607778',1.6,[4,3]);
    drawPoly(snap.mean_mm,'rgba(20,122,114,0.12)','#147a72',2.4);

    // Recommended antipodal grasp axis (golden dashed)
    if(g){
      const r1=(g.axis_deg[0]*Math.PI)/180, r2=(g.axis_deg[1]*Math.PI)/180;
      ctx.save();ctx.setLineDash([5,3]);ctx.strokeStyle='#d98a26';ctx.lineWidth=2.2;
      ctx.beginPath();
      ctx.moveTo(cx+55*scale*Math.cos(r1),cy-55*scale*Math.sin(r1));
      ctx.lineTo(cx+55*scale*Math.cos(r2),cy-55*scale*Math.sin(r2));
      ctx.stroke();ctx.restore();
    }
    // Touch dots
    for(const pt of snap.touches){
      const rad=(pt.angle_deg*Math.PI)/180;
      const x=cx+pt.radius_mm*scale*Math.cos(rad), y=cy-pt.radius_mm*scale*Math.sin(rad);
      ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);
      ctx.fillStyle=pt.keep_out?'#c9412b':'#106e66';ctx.fill();
      ctx.strokeStyle='#fff';ctx.lineWidth=1.4;ctx.stroke();
    }

    // Right half: Touch-by-touch RMSE & Uncertainty convergence chart
    const gx=352, gy=38, gw=264, gh=218;
    ctx.strokeStyle='#cfd9d6';ctx.strokeRect(gx,gy,gw,gh);
    ctx.fillStyle='#506666';ctx.font='600 12.5px sans-serif';ctx.textAlign='center';
    ctx.fillText('重建误差 RMSE (青) vs 后验标准差 σ (橙)',gx+gw/2,20);
    const maxV=15;
    const tx=k=>gx+((k-1)/Math.max(1,snap.budget-1))*gw;
    const ty=v=>gy+gh-(Math.min(maxV,Math.max(0,v))/maxV)*gh;
    for(const v of [0,5,10,15]){
      const y=ty(v);ctx.strokeStyle='#e8efec';ctx.beginPath();ctx.moveTo(gx,y);ctx.lineTo(gx+gw,y);ctx.stroke();
      ctx.fillStyle='#607776';ctx.font='10px Consolas, monospace';ctx.textAlign='right';
      ctx.fillText(`${v}mm`,gx-5,y+3.5);
    }
    if(expTrace.length>1){
      ctx.save();ctx.setLineDash([4,3]);ctx.strokeStyle='#d98a26';ctx.lineWidth=2;
      ctx.beginPath();expTrace.forEach((pt,k)=>{const x=tx(pt.k),y=ty(pt.std);if(k)ctx.lineTo(x,y);else ctx.moveTo(x,y);});ctx.stroke();ctx.restore();
      ctx.strokeStyle='#147a72';ctx.lineWidth=2.6;
      ctx.beginPath();expTrace.forEach((pt,k)=>{const x=tx(pt.k),y=ty(pt.rmse);if(k)ctx.lineTo(x,y);else ctx.moveTo(x,y);});ctx.stroke();
    }
    ctx.fillStyle='#607776';ctx.font='10px Consolas, monospace';ctx.textAlign='center';
    for(const k of [1,4,8,12])ctx.fillText(`#${k}`,tx(k),gy+gh+15);
  }

  function drawWorldModelPanel(snap){
    const panel=$('wmPanel');
    if(!snap){panel.hidden=true;return;}
    panel.hidden=false;
    const p=snap.pred;
    const stLabels={SAFE:'视界安全 (SAFE)',PREDICTIVE_SLIP_IMMINENT:'提前预警 · 抢先补力',
      PREDICTIVE_OVERPRESSURE:'逼近峰压上限',HORIZON_INFEASIBLE:'⚠ 视界不可行 · fail-closed',FAULT:'时序异常 (FAULT)'};
    txt('wmStatus',snap.done?(snap.passed?'仿真完成 · 零掉落零过压通过':'⚠ 仿真完成 · 发生失稳/过压'):(stLabels[p.status]??p.status));
    panel.dataset.alert=(snap.dropped||snap.overpressure>0||p.status==='HORIZON_INFEASIBLE')?'danger'
      :(p.status==='PREDICTIVE_SLIP_IMMINENT'||p.status==='PREDICTIVE_OVERPRESSURE')?'true':'false';
    txt('wmTts',p.tts_ms!==null?`${p.tts_ms} ms 后失稳（若不补力）`:'200 ms 视界内安全');
    txt('wmReserve',`当前 ${fmt(p.current_reserve_N,2)} N / HOLD ${fmt(p.min_hold_reserve_N,2)} N`);
    txt('wmTrends',p.trends?`dT/dt=${p.trends.shear_rate_N_s>=0?'+':''}${fmt(p.trends.shear_rate_N_s,2)} N/s · dμ/dt=${fmt(p.trends.mu_rate_per_s,2)}/s`:'—');
    txt('wmForce',p.recommended_N===null?`null（限值 ${fmt(p.force_ceiling_N,2)} N）`:`${fmt(p.recommended_N,2)} / ${fmt(p.force_ceiling_N,2)} N`);
    txt('wmPeak',`${fmt(snap.peak_kPa,1)} kPa（过压 ${snap.overpressure} 帧）`);
    txt('wmOutcome',snap.sc.expect_infeasible
      ?(snap.first_infeasible_ms!==null?`已在 ${snap.first_infeasible_ms} ms 拦截冲突（0 过压）`:'监测中')
      :(snap.dropped?`已在 ${snap.drop_time_ms} ms 滑脱掉落`:`最差余量 ${fmt(snap.min_reserve_N,3)} N`));
    const sem=Semantic.tokenizeStep({result,worldmodel:p});
    txt('wmTokens',sem.token_string);

    const cv=$('wmCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);

    // Left half: Closed-loop reserve trajectory (active policy vs reactive reference)
    const lx=42, ly=36, lw=332, lh=220;
    ctx.strokeStyle='#cfd9d6';ctx.strokeRect(lx,ly,lw,lh);
    ctx.fillStyle='#506666';ctx.font='600 12px sans-serif';ctx.textAlign='center';
    ctx.fillText('75 ms 时延余量轨迹（青=当前策略 / 橙虚=反应式对照）',lx+lw/2,20);
    const maxT=Math.max(1,(snap.sc.steps-1)*snap.sc.dt_ms);
    const minY=-0.8, maxY=2.2;
    const sx=ms=>lx+(ms/maxT)*lw;
    const sy=v=>ly+lh-((Math.max(minY,Math.min(maxY,v))-minY)/(maxY-minY))*lh;
    const y0=sy(0);
    ctx.fillStyle='rgba(201,65,43,0.10)';ctx.fillRect(lx,y0,lw,ly+lh-y0);
    for(const v of [-0.5,0,0.5,1,1.5,2]){
      const y=sy(v);ctx.strokeStyle=v===0?'#c9412b':'#e8efec';
      ctx.save();if(v===0)ctx.setLineDash([4,3]);ctx.beginPath();ctx.moveTo(lx,y);ctx.lineTo(lx+lw,y);ctx.stroke();ctx.restore();
      ctx.fillStyle=v===0?'#b53b27':'#607776';ctx.font='10px Consolas, monospace';ctx.textAlign='right';
      ctx.fillText(`${v}N`,lx-5,y+3.5);
    }
    if(wmRefTrace.length>1){
      ctx.save();ctx.setLineDash([5,3]);ctx.strokeStyle='#d98a26';ctx.lineWidth=1.9;ctx.beginPath();
      wmRefTrace.forEach((pt,k)=>{const x=sx(pt.t_ms),y=sy(pt.reserve_N);if(k)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
      ctx.stroke();ctx.restore();
    }
    if(wmTrace.length>1){
      ctx.beginPath();
      wmTrace.forEach((pt,k)=>{const x=sx(pt.t_ms),y=sy(pt.reserve_N);if(k)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
      for(let k=wmTrace.length-1;k>=0;k--)ctx.lineTo(sx(wmTrace[k].t_ms),sy(wmTrace[k].hold_min));
      ctx.closePath();ctx.fillStyle='rgba(20,122,114,0.12)';ctx.fill();
      ctx.strokeStyle=(snap.dropped||snap.overpressure>0)?'#c9412b':'#147a72';ctx.lineWidth=2.5;ctx.beginPath();
      wmTrace.forEach((pt,k)=>{const x=sx(pt.t_ms),y=sy(pt.reserve_N);if(k)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
      ctx.stroke();
    }

    // Right half: Live 200 ms horizon fan chart (HOLD counterfactual vs MPC rollout)
    const rx=412, ry=36, rw=208, rh=220;
    ctx.strokeStyle='#cfd9d6';ctx.strokeRect(rx,ry,rw,rh);
    ctx.fillStyle='#506666';ctx.font='600 12px sans-serif';ctx.textAlign='center';
    ctx.fillText('实时 200 ms 前瞻扇形推演',rx+rw/2,20);
    const hz=p.horizon||[];
    const hx=i=>rx+(i/Math.max(1,hz.length))*rw;
    const hy0=sy(0);
    ctx.fillStyle='rgba(201,65,43,0.10)';ctx.fillRect(rx,hy0,rw,ry+rh-hy0);
    ctx.save();ctx.setLineDash([4,3]);ctx.strokeStyle='#c9412b';ctx.beginPath();ctx.moveTo(rx,hy0);ctx.lineTo(rx+rw,hy0);ctx.stroke();ctx.restore();
    if(hz.length){
      const curR=p.current_reserve_N??0;
      ctx.beginPath();ctx.moveTo(hx(0),sy(curR));
      hz.forEach((h,i)=>ctx.lineTo(hx(i+1),sy(h.mpc_reserve_N)));
      for(let i=hz.length-1;i>=0;i--)ctx.lineTo(hx(i+1),sy(hz[i].hold_reserve_N));
      ctx.closePath();ctx.fillStyle='rgba(20,122,114,0.15)';ctx.fill();
      ctx.save();ctx.setLineDash([4,3]);ctx.strokeStyle='#c9412b';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(hx(0),sy(curR));
      hz.forEach((h,i)=>ctx.lineTo(hx(i+1),sy(h.hold_reserve_N)));ctx.stroke();ctx.restore();
      ctx.strokeStyle='#147a72';ctx.lineWidth=2.5;ctx.beginPath();ctx.moveTo(hx(0),sy(curR));
      hz.forEach((h,i)=>ctx.lineTo(hx(i+1),sy(h.mpc_reserve_N)));ctx.stroke();
    }
    ctx.fillStyle='#607776';ctx.font='10px Consolas, monospace';ctx.textAlign='center';
    ctx.fillText('+0ms',rx+14,ry+rh+15);ctx.fillText('+100ms',rx+rw/2,ry+rh+15);ctx.fillText('+200ms',rx+rw-16,ry+rh+15);
  }

  function drawTransferPanel(snap){
    const panel=$('xferPanel');
    if(!snap){panel.hidden=true;return;}
    panel.hidden=false;
    const xfLabels={NOMINAL:'标定正常 (NOMINAL)',DRIFT_COMPENSATED:'零漂已补偿 (DRIFT_COMPENSATED)',
      ELASTOMER_AGING_WARN:'检出弹性体老化 · 已补偿',RECALIBRATION_FAULT:'⚠ 增益超界 · fail-closed',UNCOMPENSATED:'⚠ 未再标定（朴素迁移）'};
    txt('xfStatus',xfLabels[snap.status]??snap.status);
    panel.dataset.alert=snap.force_err_N>0.25?'danger':(snap.status==='ELASTOMER_AGING_WARN'?'true':'false');
    txt('xfRaw',`真值 ${fmt(snap.true_N,2)} N / 原始 ${fmt(snap.raw_N,3)} N`);
    txt('xfCanon',`${fmt(snap.proj.canonical_normal_N,3)} N（误差 ${fmt(snap.force_err_N,4)} N）`);
    txt('xfConsErr',`${snap.proj.force_conservation_error_N.toExponential(1)} N`);
    txt('xfCop',`${fmt(snap.proj.cop_shift_mm,2)} mm`);
    txt('xfGain',snap.recal_on?`×${fmt(snap.gain_factor,3)} / 零漂 ${fmt(snap.max_baseline_Pa/1000,2)} kPa`:'未启用补偿（×1.000）');
    txt('xfAgree',snap.force_err_N<0.05?'通过（跨传感器策略一致）':`偏差 ${fmt(snap.force_err_N,3)} N（策略漂移）`);
    const sem=Semantic.tokenizeStep({result,transfer:{status:snap.status,gain_factor:snap.gain_factor}});
    txt('xfTokens',sem.token_string);

    const cv=$('xferCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);
    const drawHeat=(pad,ox,oy,box,title,sub)=>{
      const rows=pad.p_Pa.length, cols=pad.p_Pa[0].length;
      const cw=box/cols, ch=box/rows;
      ctx.fillStyle='#506666';ctx.font='600 11.5px sans-serif';ctx.textAlign='center';
      ctx.fillText(title,ox+box/2,oy-10);
      for(let r=0;r<rows;r++){
        for(let c=0;c<cols;c++){
          const ci=Math.min(255,Math.max(0,Math.round((pad.p_Pa[r][c]/100000)*255)));
          ctx.fillStyle=colors[ci];
          ctx.fillRect(ox+c*cw,oy+r*ch,Math.ceil(cw),Math.ceil(ch));
        }
      }
      ctx.strokeStyle='#b9c8c4';ctx.strokeRect(ox,oy,box,box);
      ctx.fillStyle='#3d5555';ctx.font='11px Consolas, monospace';ctx.textAlign='center';
      ctx.fillText(sub,ox+box/2,oy+box+18);
    };
    drawHeat(snap.raw_pad,32,42,216,`源传感器 (${snap.arch.cols}×${snap.arch.rows} @ ${snap.arch.pitch_mm}mm)`,`原始合力 ${fmt(snap.raw_N,3)} N`);
    ctx.fillStyle='#147a72';ctx.font='600 11px sans-serif';ctx.textAlign='center';
    ctx.fillText('2D 盒积分',320,136);
    ctx.fillText(snap.recal_on?'+ 再标定':'(无再标定)',320,152);
    ctx.strokeStyle='#147a72';ctx.lineWidth=2.4;ctx.beginPath();ctx.moveTo(266,166);ctx.lineTo(368,166);ctx.stroke();
    ctx.beginPath();ctx.moveTo(362,160);ctx.lineTo(372,166);ctx.lineTo(362,172);ctx.fill();
    drawHeat(snap.proj.pad,392,42,216,'规范物理网格 (12×12 @ 2.5mm)',`投影合力 ${fmt(snap.proj.canonical_normal_N,3)} N`);
  }

  function drawLifecyclePanel(snap){
    const panel=$('lcPanel');
    if(!snap){panel.hidden=true;return;}
    panel.hidden=false;
    const pt=snap.point, ep=snap.ep, sc=snap.sc;
    const done=snap.idx>=ep.timeline.length-1;
    const okOut=ep.passed;
    txt('lcStatus',done?(okOut?`✓ ${ep.outcome}`:`⚠ ${ep.outcome}`):`${pt.phase} (t=${pt.t_ms} ms)`);
    panel.dataset.alert=done?(okOut?'false':'danger'):(pt.phase==='FAULT_SAFE_HOLD'?'danger':(pt.phase==='UNILATERAL_CONTACT'?'true':'false'));
    txt('lcPhase',pt.phase);
    txt('lcGate',pt.can_release?'✓ 已授权放手 (RELEASE_OK)':'🔒 锁存防误放 (REL_LOCK)');
    txt('lcHeight',`z=${fmt(pt.z_mm,1)} mm / 真实桌面 ${sc.table_z_true_mm} mm`);
    txt('lcShear',`${fmt(pt.shear_z_N,2)} N (峰压 ${fmt(pt.peak_kPa,1)} kPa)`);
    txt('lcVetoes',`${ep.premature_release_blocks} 次拦截`);
    txt('lcOutcome',done?`${ep.outcome} (${okOut?'PASS':'FAIL'})`:'执行全周期取放中...');
    const sem=Semantic.tokenizeStep({result,lifecycle:{phase:pt.phase,can_release:pt.can_release,veto_event:ep.premature_release_blocks>0&&!pt.can_release?'PREMATURE_RELEASE_BLOCKED':null}});
    txt('lcTokens',sem.token_string);

    const cv=$('lcCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);
    const gx=54,gy=28,gw=W-76,gh=228;
    ctx.strokeStyle='#dce5e2';ctx.strokeRect(gx,gy,gw,gh);
    const maxT=Math.max(1000,ep.timeline[ep.timeline.length-1].t_ms||1000);
    const px=ms=>gx+(ms/maxT)*gw;
    const pyZ=z=>gy+gh-((z+18)/72)*gh;
    const pyF=f=>gy+gh-((f+2.5)/5.5)*gh;

    // Vision table (dashed orange) vs True table (solid teal)
    ctx.save();ctx.setLineDash([5,4]);ctx.strokeStyle='#d98a26';ctx.lineWidth=1.6;
    ctx.beginPath();ctx.moveTo(gx,pyZ(sc.table_z_vision_mm));ctx.lineTo(gx+gw,pyZ(sc.table_z_vision_mm));ctx.stroke();
    ctx.restore();
    ctx.strokeStyle='#157c74';ctx.lineWidth=1.8;
    ctx.beginPath();ctx.moveTo(gx,pyZ(sc.table_z_true_mm));ctx.lineTo(gx+gw,pyZ(sc.table_z_true_mm));ctx.stroke();

    ctx.font='11px sans-serif';ctx.textAlign='left';
    ctx.fillStyle='#a86614';ctx.fillText(`视觉估计桌面 z=${sc.table_z_vision_mm} mm`,gx+8,pyZ(sc.table_z_vision_mm)-6);
    ctx.fillStyle='#0f635c';ctx.fillText(`真实桌面 z=${sc.table_z_true_mm} mm`,gx+8,pyZ(sc.table_z_true_mm)+13);

    // Height trajectory z_mm (navy) & shear_z_N (coral)
    const slice=ep.timeline.slice(0,snap.idx+1);
    ctx.strokeStyle='#1d4f6e';ctx.lineWidth=2.5;ctx.beginPath();
    slice.forEach((p,i)=>{const x=px(p.t_ms),y=pyZ(p.z_mm);if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);});ctx.stroke();
    ctx.strokeStyle='#c94a29';ctx.lineWidth=2.0;ctx.beginPath();
    slice.forEach((p,i)=>{const x=px(p.t_ms),y=pyF(p.shear_z_N);if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);});ctx.stroke();

    // Current marker
    const cx=px(pt.t_ms);
    ctx.fillStyle='#1d4f6e';ctx.beginPath();ctx.arc(cx,pyZ(pt.z_mm),4.5,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#c94a29';ctx.beginPath();ctx.arc(cx,pyF(pt.shear_z_N),4,0,Math.PI*2);ctx.fill();

    // Legend & labels
    ctx.fillStyle='#1d4f6e';ctx.fillText('— 物体高度 z (mm)',gx+gw-268,gy+16);
    ctx.fillStyle='#c94a29';ctx.fillText('— 竖直切向载荷 F_t,z (N)',gx+gw-146,gy+16);
    ctx.fillStyle='#506161';ctx.textAlign='right';
    ctx.fillText('45mm',gx-6,pyZ(45)+4);ctx.fillText('0mm',gx-6,pyZ(0)+4);ctx.fillText('-10mm',gx-6,pyZ(-10)+4);
    ctx.textAlign='center';ctx.fillText(`时间轴 0 → ${maxT} ms · 当前相态 ${pt.phase}`,gx+gw/2,H-10);
  }

  function drawCablePanel(snap){
    const panel=$('cablePanel');
    if(!snap){panel.hidden=true;return;}
    panel.hidden=false;
    const e=snap.eval, p=e.pose;
    const stText=snap.completed?'已完成 S 弯触觉随动布线'
      :snap.cable_damaged?'⚠ 盲拉过载 · 线缆拉伤风险'
      :(cableLabels[e.state]??e.state);
    txt('cbState',stText);
    panel.dataset.alert=(snap.lost||snap.cable_damaged||e.state==='SNAG_STOP')?'danger':
      (e.state==='DRIFT_STEER'||e.state==='PLUG_REACHED')?'true':'false';
    txt('cbProgress',`${fmt(snap.s_mm,1)} / ${snap.target_length_mm} mm`);
    txt('cbOffset',p.detected?`${p.offset_mm>=0?'+':''}${fmt(p.offset_mm,2)} mm（峰 ${fmt(snap.max_abs_offset_mm,1)} mm）`:'已脱离指面');
    txt('cbAngle',p.detected?`${p.angle_deg>=0?'+':''}${fmt(p.angle_deg,1)}°`:'—');
    txt('cbWidth',p.detected?`${fmt(p.width_mm,1)} mm · 线性 ${Math.round(p.linearity*100)}%`:'—');
    txt('cbTension',`${fmt(e.tension_N,2)} N（峰 ${fmt(snap.max_tension_N,1)} N）`);
    txt('cbHint',e.stop_sliding?'已停止滑移（只读停滑锁存）':
      `Δy ${e.hints.steer_y_mm>=0?'+':''}${fmt(e.hints.steer_y_mm,2)} mm · Δθ ${e.hints.steer_pitch_deg>=0?'+':''}${fmt(e.hints.steer_pitch_deg,1)}°`);

    const cv=$('cableCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);

    // Left half: S-curve flexible cable path + gripper trajectory + snag/plug marker
    const lx=26, ly=38, lw=326, lh=214;
    ctx.strokeStyle='#dce5e2';ctx.strokeRect(lx,ly,lw,lh);
    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText('柔性线缆轨迹 × 夹爪随动跟踪',lx+lw/2,22);
    const sx=s=>lx+14+(s/snap.target_length_mm)*(lw-28);
    const sy=y=>ly+lh/2+(y/26)*(lh*0.42);

    // Cable reference curve
    ctx.beginPath();
    for(let s=0;s<=snap.target_length_mm;s+=3){
      const pt=cableSim.cablePath(s);
      if(s)ctx.lineTo(sx(s),sy(pt.y_mm)); else ctx.moveTo(sx(s),sy(pt.y_mm));
    }
    ctx.strokeStyle='#9ab5b2';ctx.lineWidth=6;ctx.lineCap='round';ctx.stroke();
    ctx.strokeStyle='#2c5d63';ctx.lineWidth=2.5;ctx.stroke();

    // Snag or Plug landmark on curve
    if(snap.scenario==='knot_snag_guard'){
      const pt=cableSim.cablePath(cableSim.cfg.snag_at_mm);
      ctx.beginPath();ctx.arc(sx(cableSim.cfg.snag_at_mm),sy(pt.y_mm),8,0,Math.PI*2);
      ctx.fillStyle='#c9412b';ctx.fill();ctx.fillStyle='#fff';ctx.font='bold 10px sans-serif';
      ctx.fillText('结',sx(cableSim.cfg.snag_at_mm),sy(pt.y_mm)+3.5);
    } else if(snap.scenario==='plug_endpoint_detect'){
      const pt=cableSim.cablePath(cableSim.cfg.plug_at_mm);
      ctx.fillStyle='#d98a26';ctx.fillRect(sx(cableSim.cfg.plug_at_mm)-6,sy(pt.y_mm)-10,16,20);
      ctx.fillStyle='#fff';ctx.font='bold 9px sans-serif';ctx.fillText('插',sx(cableSim.cfg.plug_at_mm)+2,sy(pt.y_mm)+3);
    }

    // Gripper trace
    if(cableTrace.length>1){
      ctx.beginPath();
      cableTrace.forEach((pt,i)=>{if(i)ctx.lineTo(sx(pt.s),sy(pt.gy));else ctx.moveTo(sx(pt.s),sy(pt.gy));});
      ctx.strokeStyle=(snap.lost||snap.cable_damaged)?'#c9412b':'#136961';ctx.lineWidth=2.4;ctx.stroke();
    }
    // Current gripper box
    const gx=sx(snap.s_mm), gy=sy(snap.grip_y_mm);
    ctx.save();ctx.translate(gx,gy);ctx.rotate((snap.grip_pitch_deg*Math.PI)/180);
    ctx.fillStyle=(snap.lost||snap.cable_damaged)?'rgba(201,65,43,0.28)':'rgba(21,124,116,0.28)';
    ctx.strokeStyle=(snap.lost||snap.cable_damaged)?'#c9412b':'#136961';ctx.lineWidth=2.2;
    ctx.beginPath();ctx.roundRect(-14,-11,28,22,4);ctx.fill();ctx.stroke();
    ctx.restore();

    // Right half: Tactile fingertip imprint + PCA principal cable axis overlay
    const rx=374, ry=38, rw=244, rh=214;
    ctx.strokeStyle='#dce5e2';ctx.strokeRect(rx,ry,rw,rh);
    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText('指腹触觉脊线 × 2D PCA 主轴',rx+rw/2,22);
    const grid=snap.pad.p_Pa, Hc=grid.length, Wc=grid[0].length;
    const cw=(rw-16)/Wc, ch=(rh-16)/Hc;
    for(let r=0;r<Hc;r++)for(let c=0;c<Wc;c++){
      const v=grid[r][c];
      ctx.fillStyle=colors[Math.min(255,Math.round(255*v/55000))];
      ctx.fillRect(rx+8+c*cw,ry+8+r*ch,cw-0.6,ch-0.6);
    }
    // Pad centerline reference
    ctx.save();ctx.setLineDash([4,3]);ctx.strokeStyle='rgba(20,56,59,0.4)';ctx.lineWidth=1.2;
    ctx.beginPath();ctx.moveTo(rx+8,ry+rh/2);ctx.lineTo(rx+rw-8,ry+rh/2);ctx.stroke();ctx.restore();

    // PCA axis overlay on fingertip pad
    if(p.detected){
      const px=rx+8+(p.centroid_mm[0]/(Wc*snap.pad.pitch_mm))*(rw-16);
      const py=ry+8+(p.centroid_mm[1]/(Hc*snap.pad.pitch_mm))*(rh-16);
      const rad=(p.angle_deg*Math.PI)/180, len=74;
      ctx.strokeStyle='#c9412b';ctx.lineWidth=3;
      ctx.beginPath();
      ctx.moveTo(px-Math.cos(rad)*len,py-Math.sin(rad)*len);
      ctx.lineTo(px+Math.cos(rad)*len,py+Math.sin(rad)*len);ctx.stroke();
      ctx.beginPath();ctx.arc(px,py,5,0,Math.PI*2);ctx.fillStyle='#fff';ctx.fill();
      ctx.strokeStyle='#142e32';ctx.lineWidth=2;ctx.stroke();
    }

    // Outcome badge
    if(snap.completed){
      ctx.fillStyle='rgba(21,124,116,0.92)';ctx.beginPath();ctx.roundRect(lx+48,262,230,26,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.textAlign='center';
      ctx.fillText('触觉 PCA 居中随动已走完全程',lx+163,279);
    } else if(snap.lost){
      ctx.fillStyle='rgba(195,55,36,0.92)';ctx.beginPath();ctx.roundRect(lx+48,262,230,26,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.textAlign='center';
      ctx.fillText('盲拉未随动 · 线缆已脱出指面',lx+163,279);
    } else if(snap.snag_protected){
      ctx.fillStyle='rgba(21,124,116,0.92)';ctx.beginPath();ctx.roundRect(lx+48,262,230,26,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.textAlign='center';
      ctx.fillText('检出线结卡滞 · 已安全急停防拉断',lx+163,279);
    } else if(snap.cable_damaged){
      ctx.fillStyle='rgba(195,55,36,0.92)';ctx.beginPath();ctx.roundRect(lx+48,262,230,26,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.textAlign='center';
      ctx.fillText(`盲拉强拽 · 张力过载 ${fmt(snap.max_tension_N,1)} N`,lx+163,279);
    } else if(snap.plug_detected){
      ctx.fillStyle='rgba(21,124,116,0.92)';ctx.beginPath();ctx.roundRect(lx+48,262,230,26,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.textAlign='center';
      ctx.fillText('检出连接器插头宽脊 · 精准停滑',lx+163,279);
    }
  }

  function drawEstPanel(snap){
    const panel=$('estPanel');
    if(!snap){panel.hidden=true;return;}
    panel.hidden=false;
    const e=snap.estimate, gt=snap.ground_truth;
    const statusText=snap.dropped ? '⚠ 静态假设过乐观 · 物体已滑脱'
      : (snap.mode==='bayesian_adaptive' && e.low_friction_alert ? '在线辨识已拦截低摩擦并稳握' : (estLabels[e.status]??e.status));
    txt('estStatus',statusText);
    panel.dataset.alert=snap.dropped?'danger':(e.low_friction_alert||e.eccentric_com)?'true':'false';
    txt('estMu',`${fmt(e.mu_mean,2)} / 真值 ${fmt(gt.mu,2)}`);
    txt('estSafe',`${fmt(e.mu_safe,2)}（90%区间 [${fmt(e.mu_p05,2)}, ${fmt(e.mu_p95,2)}]）`);
    txt('estMass',`${Math.round(e.mass_hat_kg*1000)} g（真值 ${Math.round(gt.mass_kg*1000)} g）`);
    txt('estCom',`${e.com_offset_mm>=0?'+':''}${fmt(e.com_offset_mm,1)} mm（真 ${gt.com_mm>=0?'+':''}${gt.com_mm} mm）`);
    txt('estSlip',snap.dropped?`${fmt(snap.slip_mm,1)} mm（已掉落）`:`${fmt(snap.slip_mm,2)} mm（稳握）`);
    txt('estForce',`${fmt(snap.normal_N,2)} N`+(snap.mode==='bayesian_adaptive'?' · 自适应':' · 静态 μ₀'));

    const cv=$('estCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);

    // Left half: Live Bayesian posterior density P(mu) + 90% CI + true mu* / mu_safe / nominal mu_0
    const lx=36, ly=42, lw=272, lh=208;
    ctx.strokeStyle='#dce5e2';ctx.strokeRect(lx,ly,lw,lh);
    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText('实时贝叶斯摩擦后验分布 P(μ | 触觉观测)',lx+lw/2,22);
    const grid=e.mu_grid, post=e.posterior;
    const maxP=Math.max(0.08,...post)*1.12;
    const mx=m=>lx+((m-0.08)/0.92)*lw;
    const my=p=>ly+lh-(p/maxP)*lh;

    // Shaded 90% credible interval band
    ctx.fillStyle='rgba(21,124,116,0.12)';
    ctx.fillRect(mx(e.mu_p05),ly,Math.max(2,mx(e.mu_p95)-mx(e.mu_p05)),lh);

    // Posterior density polygon + stroke
    ctx.beginPath();
    ctx.moveTo(mx(grid[0]),ly+lh);
    for(let i=0;i<grid.length;i++)ctx.lineTo(mx(grid[i]),my(post[i]));
    ctx.lineTo(mx(grid[grid.length-1]),ly+lh);ctx.closePath();
    ctx.fillStyle='rgba(20,128,134,0.24)';ctx.fill();
    ctx.beginPath();
    for(let i=0;i<grid.length;i++){
      if(i)ctx.lineTo(mx(grid[i]),my(post[i])); else ctx.moveTo(mx(grid[i]),my(post[i]));
    }
    ctx.strokeStyle='#126c66';ctx.lineWidth=2.3;ctx.stroke();

    // Vertical reference lines: nominal mu_0, true mu*, conservative mu_safe
    const vline=(val,col,dash,label,yOff)=>{
      const x=mx(val);
      ctx.save();ctx.setLineDash(dash);ctx.strokeStyle=col;ctx.lineWidth=1.8;
      ctx.beginPath();ctx.moveTo(x,ly);ctx.lineTo(x,ly+lh);ctx.stroke();ctx.restore();
      ctx.fillStyle=col;ctx.font='600 10px Consolas, monospace';ctx.textAlign=x>lx+lw-48?'right':'left';
      ctx.fillText(label,x>lx+lw-48?x-4:x+4,ly+yOff);
    };
    vline(e.nominal_mu,'#7d8f90',[4,3],`μ₀=${e.nominal_mu.toFixed(2)}`,16);
    vline(gt.mu,'#c9412b',[6,3],`真μ*=${gt.mu.toFixed(2)}`,36);
    vline(e.mu_safe,'#0f5d57',[],`安全${e.mu_safe.toFixed(2)}`,56);

    ctx.font='10px Consolas, monospace';ctx.fillStyle='#607776';ctx.textAlign='center';
    for(const v of [0.1,0.3,0.5,0.7,0.9])ctx.fillText(v.toFixed(1),mx(v),ly+lh+14);

    // Right half: Online tracking of mu_mean & mu_safe vs true mu* + banner
    const rx=346, ry=42, rw=274, rh=208;
    ctx.strokeStyle='#dce5e2';ctx.strokeRect(rx,ry,rw,rh);
    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText('在线 μ 收敛轨迹（绿=μ̂ · 蓝=μ_safe）',rx+rw/2,22);
    const tx=i=>rx+(i/Math.max(1,estTrace.length-1))*rw;
    const ty=m=>ry+rh-((Math.min(1,Math.max(0,m)))/1.0)*rh;
    ctx.font='10px Consolas, monospace';ctx.fillStyle='#607776';ctx.textAlign='right';
    for(const v of [0,0.25,0.5,0.75,1.0])ctx.fillText(v.toFixed(2),rx-4,ty(v)+3);
    // True mu* horizontal reference line
    ctx.save();ctx.setLineDash([5,4]);ctx.strokeStyle='#c9412b';ctx.lineWidth=1.5;
    ctx.beginPath();ctx.moveTo(rx,ty(gt.mu));ctx.lineTo(rx+rw,ty(gt.mu));ctx.stroke();ctx.restore();
    if(estTrace.length>1){
      // mu_mean curve
      ctx.beginPath();
      estTrace.forEach((pt,i)=>{if(i)ctx.lineTo(tx(i),ty(pt.mean));else ctx.moveTo(tx(i),ty(pt.mean));});
      ctx.strokeStyle='#157c74';ctx.lineWidth=2.3;ctx.stroke();
      // mu_safe curve
      ctx.beginPath();
      estTrace.forEach((pt,i)=>{if(i)ctx.lineTo(tx(i),ty(pt.safe));else ctx.moveTo(tx(i),ty(pt.safe));});
      ctx.strokeStyle='#23649e';ctx.lineWidth=2.0;ctx.stroke();
    }
    // Outcome badge at bottom
    if(snap.dropped){
      ctx.fillStyle='rgba(195,55,36,0.92)';ctx.beginPath();ctx.roundRect(rx+18,262,238,26,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.textAlign='center';
      ctx.fillText(`静态 μ₀=0.50 漏检低摩擦 · 已滑脱`,rx+137,279);
    } else if(snap.mode==='bayesian_adaptive' && snap.t_ms>=400){
      ctx.fillStyle='rgba(21,124,116,0.92)';ctx.beginPath();ctx.roundRect(rx+18,262,238,26,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.textAlign='center';
      ctx.fillText(`保守 μ_safe=${fmt(e.mu_safe,2)} · 零掉落稳握`,rx+137,279);
    }
  }

  function drawAsmPanel(snap){
    const panel=$('asmPanel');
    if(!snap){panel.hidden=true;return;}
    panel.hidden=false;
    const e=snap.eval;
    txt('asmPhase',asmLabels[e.phase]??e.phase);
    panel.dataset.alert=e.phase==='WEDGING_LOCK'||e.phase==='JAMMING_RISK'?'danger':e.phase==='CHAMFER_ALIGN'?'true':'false';
    txt('asmDepth',`${fmt(e.depth_mm,1)} / ${e.target_depth_mm} mm`);
    txt('asmAxial',`${fmt(e.axial_force_N,1)} N（峰 ${fmt(snap.max_axial_N,1)} N）`);
    txt('asmTilt',`${fmt(e.tilt_deg,2)}° / 界 ${e.two_point_angle_deg<90?fmt(e.two_point_angle_deg,1)+'°':'—'}`);
    txt('asmMoment',`${fmt(e.moment_Nmm,1)} N·mm / ${fmt(e.lateral_force_N,1)} N`);
    txt('asmJam',`${fmt(e.jam_ratio,2)}`+(e.jam_ratio>=0.85?' ⚠超限':''));
    txt('asmHint',e.phase==='SEATED'?'已到位，停止推进':
      `Δx ${e.hints.lateral_nudge_mm>=0?'+':''}${fmt(e.hints.lateral_nudge_mm,2)} mm · Δθ ${e.hints.angular_nudge_deg>=0?'+':''}${fmt(e.hints.angular_nudge_deg,2)}°`);

    const cv=$('asmCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);

    // Left half: chamfered bore cross-section + descending tilted peg
    const bx=155, boreTop=130, boreH=125, boreHalf=34, ch=12;
    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText('轴孔倒角截面实时插装',bx,22);
    // Socket walls (left & right blocks with 45-deg chamfer)
    ctx.fillStyle='#dfe7e5';ctx.strokeStyle='#4e696a';ctx.lineWidth=2;
    ctx.beginPath();
    ctx.moveTo(42,boreTop);ctx.lineTo(bx-boreHalf-ch,boreTop);ctx.lineTo(bx-boreHalf,boreTop+ch);
    ctx.lineTo(bx-boreHalf,boreTop+boreH);ctx.lineTo(bx+boreHalf,boreTop+boreH);
    ctx.lineTo(bx+boreHalf,boreTop+ch);ctx.lineTo(bx+boreHalf+ch,boreTop);ctx.lineTo(268,boreTop);
    ctx.lineTo(268,boreTop+boreH+22);ctx.lineTo(42,boreTop+boreH+22);ctx.closePath();ctx.fill();ctx.stroke();

    // Peg body descending by depth_mm
    const pxPerMm=6.2;
    const pegBottomY=boreTop+Math.min(boreH-4,e.depth_mm*pxPerMm);
    const pegX=bx+snap.lat_err_mm*6.5;
    const pegH=92, pegW=58;
    ctx.save();
    ctx.translate(pegX,pegBottomY);
    ctx.rotate((e.tilt_deg*Math.PI)/180);
    ctx.fillStyle=e.phase==='WEDGING_LOCK'||e.phase==='JAMMING_RISK'?'rgba(201,65,43,0.28)':
      e.phase==='SEATED'?'rgba(21,124,116,0.32)':'rgba(43,109,158,0.25)';
    ctx.strokeStyle=e.phase==='WEDGING_LOCK'||e.phase==='JAMMING_RISK'?'#c9412b':
      e.phase==='SEATED'?'#157c74':'#265c85';
    ctx.lineWidth=2.5;
    ctx.beginPath();ctx.roundRect(-pegW/2,-pegH,pegW,pegH,4);ctx.fill();ctx.stroke();
    ctx.restore();
    if(e.phase==='WEDGING_LOCK'){
      ctx.fillStyle='rgba(195,55,36,0.92)';ctx.beginPath();ctx.roundRect(52,258,206,28,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.fillText('几何楔紧自锁 · 禁止继续下压',bx,276);
    } else if(e.phase==='SEATED'){
      ctx.fillStyle='rgba(21,124,116,0.92)';ctx.beginPath();ctx.roundRect(62,258,186,28,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.fillText('触觉柔顺对准已安全到位',bx,276);
    }

    // Right half: Axial Force vs Depth curve
    const gx=336,gy=44,gw=280,gh=212,maxF=28,maxD=18;
    ctx.strokeStyle='#dce5e2';ctx.strokeRect(gx,gy,gw,gh);
    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText('轴向插装力 Fz vs 深度 (mm)',gx+gw/2,22);
    const fx=d=>gx+Math.min(1,d/maxD)*gw, fy=f=>gy+gh-Math.min(1,f/maxF)*gh;
    // Safe axial force limit dashed line at 12 N
    ctx.save();ctx.setLineDash([5,4]);ctx.strokeStyle='#c9412b';ctx.lineWidth=1.3;
    ctx.beginPath();ctx.moveTo(gx,fy(12));ctx.lineTo(gx+gw,fy(12));ctx.stroke();
    ctx.fillStyle='#9c3318';ctx.font='10px sans-serif';ctx.textAlign='right';
    ctx.fillText('12N 过载警戒',gx+gw-4,fy(12)-4);ctx.restore();
    ctx.font='10px Consolas, monospace';ctx.fillStyle='#607776';ctx.textAlign='right';
    for(const v of [0,10,20]){ctx.fillText(`${v}N`,gx-5,fy(v)+3);}
    ctx.textAlign='center';
    for(const d of [0,6,12,18]){ctx.fillText(`${d}`,fx(d),gy+gh+14);}
    if(asmTrace.length>1){
      ctx.beginPath();
      asmTrace.forEach((pt,i)=>{if(i)ctx.lineTo(fx(pt.d),fy(pt.f));else ctx.moveTo(fx(pt.d),fy(pt.f));});
      ctx.strokeStyle=snap.wedged?'#c9412b':'#136961';ctx.lineWidth=2.5;ctx.stroke();
      const last=asmTrace.at(-1);
      ctx.beginPath();ctx.arc(fx(last.d),fy(last.f),5,0,Math.PI*2);
      ctx.fillStyle=snap.wedged?'#c9412b':'#136961';ctx.fill();
    }
  }

  function drawVtPanel(snap){
    const panel=$('vtPanel');
    if(!snap){panel.hidden=true;return;}
    panel.hidden=false;
    const f=snap.fused;
    txt('vtStatus',vtLabels[f.status]??f.status);
    panel.dataset.alert=f.conflict?'danger':snap.vision.occluded?'true':'false';
    txt('vtPose',`${fmt(f.z_mm,2)} mm / ${fmt(f.tilt_deg,1)}°`);
    txt('vtSigma',f.sigma_z_mm===null?'—':`±${fmt(f.sigma_z_mm,2)} mm`);
    txt('vtWeight',`视觉 ${Math.round(f.vision_weight*100)}% · 触觉 ${Math.round(f.tactile_weight*100)}%`);
    txt('vtVisErr',`${fmt(snap.vision_err_mm,2)} mm`+(snap.vision.occluded?'（遮挡）':''));
    txt('vtFusErr',`${fmt(snap.fused_err_mm,2)} mm`);
    txt('vtMaha',f.mahalanobis_d===null?'—':`${fmt(f.mahalanobis_d,2)} σ`+(f.conflict?' ⚠冲突':''));

    const cv=$('vtCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);

    // Top Modality Authority Bar
    const bx=48,by=22,bw=560,bh=18;
    ctx.fillStyle='#e8efed';ctx.fillRect(bx,by,bw,bh);
    const vW=bw*f.vision_weight, tW=bw*f.tactile_weight;
    ctx.fillStyle=f.conflict?'#c9412b':'#df8a27';ctx.fillRect(bx,by,vW,bh);
    ctx.fillStyle='#157c74';ctx.fillRect(bx+bw-tW,by,tW,bh);
    ctx.strokeStyle='#bfd0cd';ctx.strokeRect(bx,by,bw,bh);
    ctx.font='600 11px Consolas, monospace';ctx.fillStyle='#3d5656';ctx.textAlign='left';
    ctx.fillText(`视觉权重 ${Math.round(f.vision_weight*100)}%`,bx,by-5);
    ctx.textAlign='right';ctx.fillText(`触觉权重 ${Math.round(f.tactile_weight*100)}%`,bx+bw,by-5);

    // Trajectory Plot: Ground Truth vs Vision-Only vs Visuo-Tactile Fused (±2σ band)
    const gx=48,gy=56,gw=560,gh=210,maxZ=18;
    ctx.strokeStyle='#dce5e2';ctx.strokeRect(gx,gy,gw,gh);
    const py=z=>gy+gh/2-Math.max(-1,Math.min(1,z/maxZ))*(gh/2-10);
    ctx.font='10px Consolas, monospace';ctx.fillStyle='#607776';ctx.textAlign='right';
    for(const z of [-12,0,12]){
      const y=py(z);ctx.fillText(`${z}mm`,gx-5,y+3);
      ctx.beginPath();ctx.moveTo(gx,y);ctx.lineTo(gx+gw,y);ctx.strokeStyle='#eef2f0';ctx.stroke();
    }
    if(vtTrace.length>1){
      const px=i=>gx+(i/(Math.max(1,vtTrace.length-1)))*gw;
      // Shade occlusion spans
      vtTrace.forEach((pt,i)=>{
        if(pt.occ){
          ctx.fillStyle='rgba(223,138,39,0.12)';
          ctx.fillRect(px(i),gy,gw/vtTrace.length+1,gh);
        }
      });
      // Fused ±2σ confidence band
      ctx.beginPath();
      vtTrace.forEach((pt,i)=>{const y=py(pt.fz+2*pt.sig);if(i)ctx.lineTo(px(i),y);else ctx.moveTo(px(i),y);});
      for(let i=vtTrace.length-1;i>=0;i--)ctx.lineTo(px(i),py(vtTrace[i].fz-2*vtTrace[i].sig));
      ctx.closePath();ctx.fillStyle='rgba(21,124,116,0.18)';ctx.fill();

      // Vision-only noisy line
      ctx.beginPath();
      vtTrace.forEach((pt,i)=>{const y=py(pt.vz);if(i)ctx.lineTo(px(i),y);else ctx.moveTo(px(i),y);});
      ctx.strokeStyle=f.conflict?'#c9412b':'rgba(217,132,38,0.85)';ctx.lineWidth=1.6;ctx.stroke();

      // Ground-truth dashed line
      ctx.save();ctx.setLineDash([5,4]);ctx.beginPath();
      vtTrace.forEach((pt,i)=>{const y=py(pt.gt);if(i)ctx.lineTo(px(i),y);else ctx.moveTo(px(i),y);});
      ctx.strokeStyle='#1b3638';ctx.lineWidth=1.8;ctx.stroke();ctx.restore();

      // Fused posterior solid teal line
      ctx.beginPath();
      vtTrace.forEach((pt,i)=>{const y=py(pt.fz);if(i)ctx.lineTo(px(i),y);else ctx.moveTo(px(i),y);});
      ctx.strokeStyle='#12756c';ctx.lineWidth=2.6;ctx.stroke();
    }
    ctx.textAlign='left';ctx.font='11px sans-serif';ctx.fillStyle='#506666';
    ctx.fillText('虚线: 真值   橙/红线: 仅视觉   青色粗线+阴影: 视触融合后验 (±2σ)',gx,gy+gh+18);
  }

  function drawHealthPanel(rep,rawPad){
    const panel=$('healthPanel');
    if(!rep || !rawPad){panel.hidden=true;return;}
    panel.hidden=false;
    txt('hlStatus',hlLabels[rep.status]??rep.status);
    panel.dataset.alert=rep.status==='DEGRADED_OBSERVE_ONLY'?'danger':rep.status==='REPAIRABLE_WITH_WARNINGS'?'true':'false';
    txt('hlScore',`${rep.health_score} / 100`);
    txt('hlFaults',`${rep.fault_count} 格 (${(rep.faulty_ratio*100).toFixed(1)}%)`);
    txt('hlDrift',`${fmt(rep.baseline_drift_Pa/1000,2)} kPa`+(rep.recalibration_needed?'（建议校零）':''));
    txt('hlCopErr',rep.cop_error_mm===null?'—（禁止修复）':`${fmt(rep.cop_error_mm,2)} mm`);
    txt('hlForce',rep.repaired_normal_N===null?`${fmt(rep.raw_normal_N,2)} N → 禁止估计`:`${fmt(rep.raw_normal_N,2)} → ${fmt(rep.repaired_normal_N,2)} N`);
    txt('hlRepair',rep.repair_allowed?`已邻域修复 ${rep.repaired_count} 格（仅诊断副本）`:'坏点 >15%，按 fail-closed 拒修');

    const cv=$('healthCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);
    const drawGrid=(grid,ox,oy,cellW,cellH,title,faults)=>{
      ctx.fillStyle='#4f6666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
      ctx.fillText(title,ox+(grid[0].length*cellW)/2,oy-10);
      grid.forEach((row,r)=>row.forEach((v,c)=>{
        ctx.fillStyle=colors[Math.min(255,Math.max(0,Math.round(255*v/100000)))];
        ctx.fillRect(ox+c*cellW,oy+r*cellH,cellW-1,cellH-1);
      }));
      if(faults){
        ctx.strokeStyle='#d63322';ctx.lineWidth=1.8;
        for(const f of faults)ctx.strokeRect(ox+f.c*cellW,oy+f.r*cellH,cellW-1,cellH-1);
      }
    };
    const rowsN=rawPad.p_Pa.length,colsN=rawPad.p_Pa[0].length;
    const cell=Math.floor(Math.min(220/rowsN,250/colsN));
    drawGrid(rawPad.p_Pa,72,40,cell,cell,'原始故障阵（红框为坏点）',rep.faults);
    if(rep.repaired_p_Pa){
      drawGrid(rep.repaired_p_Pa,390,40,cell,cell,'邻域修复 + 去漂诊断估计',null);
    } else {
      ctx.fillStyle='#fbeae5';ctx.strokeStyle='#d89c8e';ctx.lineWidth=1.5;
      ctx.beginPath();ctx.roundRect(350,40,colsN*cell+40,rowsN*cell,8);ctx.fill();ctx.stroke();
      ctx.fillStyle='#8c2a1b';ctx.font='bold 14px sans-serif';ctx.textAlign='center';
      ctx.fillText('坏点占比超限 (>15%)',350+(colsN*cell+40)/2,135);
      ctx.font='12px sans-serif';
      ctx.fillText('fail-closed 禁止空间插补，请检修硬件',350+(colsN*cell+40)/2,162);
    }
  }

  function drawBimanPanel(b,w){
    const panel=$('bimanPanel');
    if(!b){panel.hidden=true;return;}
    panel.hidden=false;
    txt('bPhase',bLabels[b.phase]??b.phase);
    panel.dataset.alert=b.aborted?'danger':b.phase==='LOAD_TRANSFER'||b.phase==='RECEIVER_CONTACT'?'true':'false';
    txt('bDonor',`${Math.round(b.donor_share*100)}% · ${fmt(b.donor.normal_N,2)} N`);
    txt('bRecv',`${Math.round(b.receiver_share*100)}% · ${fmt(b.receiver.normal_N,2)} N`);
    txt('bTension',`${fmt(b.internal_tension_N,2)} N`);
    txt('bRelease',b.donor_may_release?'已通过稳固驻留校验，可放手':b.aborted?`已锁死禁止放手（${b.abort_reason}）`:`禁止放手（驻留 ${b.secured_streak}/${b.required_dwell}）`);
    const sem=Semantic.tokenizeStep({result,analyses:{wrench:w,incipient:incReport},bimanual:b});
    txt('vlaTokens',sem.token_string);
    txt('vlaSummary',sem.summary_zh);

    const cv=$('bimanCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);
    const cy=124;
    // Object bar in the middle
    ctx.fillStyle='#e5f1ef';ctx.strokeStyle='#396062';ctx.lineWidth=2.5;
    ctx.beginPath();ctx.roundRect(170,cy-32,300,64,12);ctx.fill();ctx.stroke();
    ctx.fillStyle='#244b4d';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText(`被交接物体 · 总重 ${fmt(b.donor.load_carry_N+b.receiver.load_carry_N,2)} N`,320,cy+5);

    // Hand A (Donor - left) & Hand B (Receiver - right)
    const dGap=b.donor_may_release ? 18 : 0;
    const rGap=b.receiver.normal_N<0.3 ? 34 : 0;
    const drawHandBox=(x,col,title,nVal,share,fault)=>{
      ctx.fillStyle=fault?'#c9412b':col;
      ctx.beginPath();ctx.roundRect(x,cy-44-dGap*0,72,18,5);ctx.fill();
      ctx.beginPath();ctx.roundRect(x,cy+26,72,18,5);ctx.fill();
      ctx.fillStyle='#173436';ctx.font='600 13px sans-serif';ctx.textAlign='center';
      ctx.fillText(title,x+36,cy-56);
      ctx.font='12px Consolas, monospace';ctx.fillStyle='#4f6766';
      ctx.fillText(`N=${fmt(nVal,2)}N (${Math.round(share*100)}%)`,x+36,cy+66);
    };
    drawHandBox(188-dGap,'#157c74','交出方 Hand A',b.donor.normal_N,b.donor_share,false);
    drawHandBox(380+rGap,'#2b6d9e','接手方 Hand B',b.receiver.normal_N,b.receiver_share,b.aborted);

    // Load-transfer progress bar at bottom
    const bx=54,by=214,bw=532,bh=22;
    ctx.fillStyle='#e8efed';ctx.beginPath();ctx.roundRect(bx,by,bw,bh,6);ctx.fill();
    const dW=bw*Math.min(1,b.donor_share), rW=bw*Math.min(1,b.receiver_share);
    ctx.fillStyle='#157c74';ctx.fillRect(bx,by,dW,bh);
    ctx.fillStyle=b.aborted?'#c9412b':'#2b6d9e';ctx.fillRect(bx+bw-rW,by,rW,bh);
    ctx.strokeStyle='#c0cecb';ctx.strokeRect(bx,by,bw,bh);
    ctx.font='11px Consolas, monospace';ctx.fillStyle='#3d5656';ctx.textAlign='left';
    ctx.fillText(`Hand A 承担 ${Math.round(b.donor_share*100)}%`,bx,by-6);
    ctx.textAlign='right';ctx.fillText(`Hand B 承担 ${Math.round(b.receiver_share*100)}%`,bx+bw,by-6);

    // Status banner
    ctx.textAlign='center';
    if(b.aborted){
      ctx.fillStyle='rgba(195,55,36,0.92)';ctx.beginPath();ctx.roundRect(120,252,400,34,6);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 13px sans-serif';
      ctx.fillText(`安全中止交接 [${b.abort_reason}] · 交出方保持稳握`,320,274);
    } else if(b.donor_may_release){
      ctx.fillStyle='rgba(21,124,116,0.92)';ctx.beginPath();ctx.roundRect(130,252,380,34,6);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 13px sans-serif';
      ctx.fillText('接手方已通过安全系数与驻留校验 · 交出方可放手',320,274);
    }
  }

  function drawManipPanel(pSnap,spec,gait){
    const panel=$('manipPanel');
    if(!pSnap || !spec){panel.hidden=true;return;}
    panel.hidden=false;
    txt('mState',mLabels[pSnap.state]??pSnap.state);
    txt('tSig',tLabels[spec.signature]??spec.signature);
    panel.dataset.alert=pSnap.state==='LINEAR_SLIP_DROP'||spec.signature==='MICRO_SLIP_CHATTER'?'danger':
      pSnap.state==='LOCKED_STATIC'||spec.signature==='BROADBAND_ROUGH'?'true':'false';
    txt('mAngle',`${fmt(pSnap.theta_deg,1)}° → ${pSnap.target_deg}°`);
    const cor=pSnap.plan.recommended_corridor_N;
    txt('mCorridor',cor?`[${fmt(cor[0],2)}, ${fmt(cor[1],2)}] N`:`下限 ${fmt(pSnap.plan.N_min_slide,2)} N`);
    txt('mVel',`${fmt(pSnap.omega_deg_s,1)} °/s · ${fmt(pSnap.slide_mm,1)} mm`);
    txt('tFreq',`${fmt(spec.dominant_freq_Hz,2)} Hz / ${fmt(spec.spectral_centroid_Hz,1)} Hz`);
    txt('tSpec',`${fmt(spec.spectral_flatness,2)} / ${Math.round(spec.high_freq_ratio*100)}%`);
    txt('mGait',gait?.best_lift_candidate?`优先可抬指：${gait.best_lift_candidate}（拇指 T 禁抬）`:'暂不可单指抬离');

    const cv=$('manipCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);

    // Left half: pivoting tool/bottle + normal-force corridor gauge
    const px=132, py=115+Math.min(45,pSnap.slide_mm*2.2);
    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText('手内受控重力旋转',145,24);
    // Dashed target angle line
    const tRad=pSnap.target_deg*Math.PI/180, aRad=pSnap.theta_deg*Math.PI/180;
    ctx.save();ctx.setLineDash([5,4]);ctx.strokeStyle='#157c74';ctx.lineWidth=1.8;
    ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(px+Math.sin(tRad)*130,py+Math.cos(tRad)*130);ctx.stroke();
    ctx.fillStyle='#14615b';ctx.font='11px Consolas, monospace';
    ctx.fillText(`目标 ${pSnap.target_deg}°`,px+Math.sin(tRad)*142,py+Math.cos(tRad)*142);ctx.restore();
    // Pivoting bar/bottle body
    ctx.save();ctx.translate(px,py);ctx.rotate(-aRad);
    ctx.fillStyle=pSnap.state==='LINEAR_SLIP_DROP'?'rgba(201,65,43,0.22)':'rgba(104,186,178,0.34)';
    ctx.strokeStyle=pSnap.state==='LINEAR_SLIP_DROP'?'#c9412b':'#224d4e';ctx.lineWidth=2.5;
    ctx.beginPath();ctx.roundRect(-20,-22,40,148,8);ctx.fill();ctx.stroke();
    // CoM marker
    ctx.fillStyle='#c05028';ctx.beginPath();ctx.arc(0,82,6,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#7c2d17';ctx.font='10px Consolas, monospace';ctx.fillText('CoM',16,86);
    ctx.restore();
    // Finger pinch pivot hub
    ctx.beginPath();ctx.arc(px,py,11,0,Math.PI*2);ctx.fillStyle='#153e3d';ctx.fill();
    ctx.strokeStyle='#fff';ctx.lineWidth=2.5;ctx.stroke();

    // Vertical corridor bar at x=258
    const bx=254,by=48,bw=20,bh=215,maxN=8;
    ctx.fillStyle='#edf2f0';ctx.fillRect(bx,by,bw,bh);
    const yN=n=>by+bh-Math.min(1,Math.max(0,n/maxN))*bh;
    const lo=pSnap.plan.N_min_slide, hi=Math.min(maxN,pSnap.plan.N_max_pivot*0.92);
    if(hi>lo){
      ctx.fillStyle='rgba(25,130,118,0.35)';ctx.fillRect(bx,yN(hi),bw,yN(lo)-yN(hi));
    }
    ctx.fillStyle='rgba(201,65,43,0.28)';ctx.fillRect(bx,yN(lo),bw,by+bh-yN(lo));
    ctx.strokeStyle='#b9c8c5';ctx.strokeRect(bx,by,bw,bh);
    // Needle for current N
    const ny=yN(pSnap.normal_N);
    ctx.fillStyle='#142e32';ctx.fillRect(bx-5,ny-2.5,bw+10,5);
    ctx.fillStyle='#506666';ctx.font='10px Consolas, monospace';ctx.textAlign='center';
    ctx.fillText(`${fmt(pSnap.normal_N,1)}N`,bx+bw/2,by+bh+16);

    // Right half: 16-bin Hann-windowed FFT Power Spectrum
    const sx0=326,sy0=48,sw=292,sh=215;
    ctx.strokeStyle='#dce5e2';ctx.lineWidth=1;ctx.strokeRect(sx0,sy0,sw,sh);
    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText('触觉微振 FFT 功率谱 (1.25–20 Hz)',sx0+sw/2,24);
    const bins=spec.bins;
    const maxMag=Math.max(0.4,...bins.map(b=>b.mag_kPa))*1.15;
    const barW=(sw-16)/Math.max(1,bins.length);
    // 10 Hz high-freq micro-slip cutoff dashed line
    const cutX=sx0+8+(sw-16)*0.47;
    ctx.save();ctx.setLineDash([4,4]);ctx.strokeStyle='#c9412b';ctx.lineWidth=1.2;
    ctx.beginPath();ctx.moveTo(cutX,sy0);ctx.lineTo(cutX,sy0+sh);ctx.stroke();
    ctx.fillStyle='#9c3318';ctx.font='10px sans-serif';ctx.textAlign='left';
    ctx.fillText('高频颤振区 >10Hz',cutX+4,sy0+14);ctx.restore();
    bins.forEach((b,i)=>{
      const h=Math.max(2,(b.mag_kPa/maxMag)*(sh-22));
      const x=sx0+8+i*barW+2, y=sy0+sh-h;
      ctx.fillStyle=b.freq_Hz>=10?'#c9412b':spec.signature==='PERIODIC_TEXTURE'?'#157c74':'#d48324';
      ctx.fillRect(x,y,Math.max(3,barW-4),h);
    });
    ctx.fillStyle='#607776';ctx.font='10px Consolas, monospace';ctx.textAlign='center';
    for(const f of [2.5,5,10,15,20]){
      const fx=sx0+8+((f-1.25)/18.75)*(sw-16);
      ctx.fillText(`${f}Hz`,fx,sy0+sh+15);
    }
  }

  function drawCompliancePanel(rep,gt){
    const panel=$('compliancePanel');
    if(!rep || !gt){panel.hidden=true;return;}
    panel.hidden=false;
    const obj=Compliance.getObject(gt.object_id);
    txt('cClass',cLabels[rep.material_class]??rep.material_class);
    panel.dataset.alert=rep.buckling_latched||gt.buckled?'danger':
      rep.material_class==='SOFT_COMPLIANT'||rep.material_class==='THIN_SHELL_OR_BRITTLE'||rep.stop_closing?'true':'false';
    txt('cStiff',rep.stiffness_N_mm===null?'—（纯触觉模式）':`${fmt(rep.stiffness_N_mm,2)} N/mm`);
    txt('cArea',rep.area_compliance_mm2_N===null?'—':`${fmt(rep.area_compliance_mm2_N,1)} mm²/N`);
    txt('cSlope',rep.pressure_slope_kPa_N===null?'—':`${fmt(rep.pressure_slope_kPa_N,1)} kPa/N`);
    txt('cComp',`${fmt(gt.compression_mm,2)} mm`+(gt.buckled?'（已屈曲）':''));
    txt('cLimPa',`${fmt(rep.suggested_limit_Pa/1000,1)} kPa / ${fmt(rep.suggested_limit_N,1)} N`);
    txt('cGuard',rep.buckling_latched?`已锁存停夹（${rep.buckling_reason}）`:
      rep.stop_closing?($('compGuard').checked?'防压溃已自动停夹':'建议立即停夹'):'继续缓慢试探');
    txt('cNote',obj.note+' · 仅作研究启发式参考，非材料断裂认证。');

    const cv=$('compCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);
    // Left half: top-down cross-section deformation diagram
    const cx=150,cy=160,R0=74;
    const squash=Math.min(28,gt.compression_mm*(gt.object_id==='eggshell'?14:6.2));
    const rx=Math.max(36,R0-squash), ry=R0+squash*0.42;
    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText(`截面形变：${obj.short}`,cx,24);
    // Object cross-section
    ctx.save();
    const fillCol=gt.object_id==='strawberry'?'rgba(220,90,95,0.28)':
      gt.object_id==='paper_cup'?'rgba(145,198,190,0.28)':
      gt.object_id==='eggshell'?'rgba(235,214,175,0.40)':'rgba(140,165,175,0.28)';
    const strokeCol=gt.buckled||rep.buckling_latched?'#c9412b':
      gt.object_id==='strawberry'&&rep.max_peak_kPa>=36?'#d48324':'#1b6a64';
    ctx.beginPath();
    if(gt.buckled && gt.object_id==='paper_cup'){
      // Inward buckled wall dimples on left & right sides!
      const dent=Math.min(18,8+(gt.compression_mm-obj.buckle_mm)*8);
      ctx.moveTo(cx,cy-ry);
      ctx.bezierCurveTo(cx+rx,cy-ry,cx+rx,cy-ry*0.35,cx+rx-dent,cy);
      ctx.bezierCurveTo(cx+rx,cy+ry*0.35,cx+rx,cy+ry,cx,cy+ry);
      ctx.bezierCurveTo(cx-rx,cy+ry,cx-rx,cy+ry*0.35,cx-rx+dent,cy);
      ctx.bezierCurveTo(cx-rx,cy-ry*0.35,cx-rx,cy-ry,cx,cy-ry);
    } else {
      ctx.ellipse(cx,cy,rx,ry,0,0,Math.PI*2);
    }
    ctx.closePath();ctx.fillStyle=fillCol;ctx.fill();ctx.strokeStyle=strokeCol;ctx.lineWidth=3;ctx.stroke();
    // Jaws pressing inward
    for(const s of [-1,1]){
      const jx=s<0 ? cx-rx-24 : cx+rx;
      ctx.fillStyle='#e4eae7';ctx.strokeStyle='#224144';ctx.lineWidth=2;
      ctx.beginPath();ctx.roundRect(jx,cy-34,24,68,5);ctx.fill();ctx.stroke();
      ctx.fillStyle=strokeCol;ctx.fillRect(s<0?jx+18:jx,cy-28,6,56);
    }
    ctx.restore();
    if(gt.buckled){
      ctx.fillStyle='rgba(195,55,36,0.92)';ctx.beginPath();ctx.roundRect(40,264,220,30,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 13px sans-serif';ctx.fillText('壁面屈曲失稳（法向力反降）',150,284);
    } else if($('compGuard').checked && rep.stop_closing){
      ctx.fillStyle='rgba(19,105,97,0.92)';ctx.beginPath();ctx.roundRect(40,264,220,30,5);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 13px sans-serif';ctx.fillText('防压溃保护已安全停夹',150,284);
    }

    // Right half: Force vs Compression curve N(d)
    const gx0=330,gy0=42,gw=285,gh=220;
    ctx.strokeStyle='#dce5e2';ctx.lineWidth=1;
    ctx.strokeRect(gx0,gy0,gw,gh);
    ctx.fillStyle='#506666';ctx.font='600 13px sans-serif';ctx.textAlign='center';
    ctx.fillText('法向力 N vs 单侧压缩深度 d (mm)',gx0+gw/2,24);
    const maxD=Math.max(4.5,obj.id==='eggshell'?1.5:obj.id==='aluminum_can'?2.0:4.6);
    const maxN=6.5;
    const px=d=>gx0+Math.min(1,Math.max(0,d/maxD))*gw;
    const py=n=>gy0+gh-Math.min(1,Math.max(0,n/maxN))*gh;
    ctx.font='11px Consolas, monospace';ctx.fillStyle='#607776';ctx.textAlign='right';
    for(const nv of [0,2,4,6]){
      const y=py(nv);ctx.fillText(`${nv}N`,gx0-6,y+4);
      ctx.beginPath();ctx.moveTo(gx0,y);ctx.lineTo(gx0+gw,y);ctx.strokeStyle='#edf1ef';ctx.stroke();
    }
    ctx.textAlign='center';
    for(let k=0;k<=4;k++){
      const dv=maxD*k/4;ctx.fillText(dv.toFixed(1),px(dv),gy0+gh+16);
    }
    // Critical buckling line if applicable
    if(obj.buckle_mm!==null){
      ctx.save();ctx.setLineDash([5,4]);ctx.strokeStyle='#c9412b';ctx.lineWidth=1.4;
      const bx=px(obj.buckle_mm);ctx.beginPath();ctx.moveTo(bx,gy0);ctx.lineTo(bx,gy0+gh);ctx.stroke();
      ctx.fillStyle='#9c3318';ctx.font='11px sans-serif';ctx.fillText('屈曲临界',bx,gy0+14);ctx.restore();
    }
    // Plot live trajectory
    if(compTrace.length>1){
      ctx.beginPath();
      compTrace.forEach((pt,idx)=>{
        const x=px(pt.d),y=py(pt.n);
        if(idx)ctx.lineTo(x,y);else ctx.moveTo(x,y);
      });
      ctx.strokeStyle='#136961';ctx.lineWidth=2.6;ctx.stroke();
      const last=compTrace.at(-1);
      ctx.beginPath();ctx.arc(px(last.d),py(last.n),5.5,0,Math.PI*2);
      ctx.fillStyle=last.buckled?'#c9412b':'#136961';ctx.fill();
      ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();
    }
  }

  function drawPhysicsPanel(p){
    const panel=$('physicsPanel');
    if(!p){panel.hidden=true;return;}
    panel.hidden=false;
    txt('pState',pLabels[p.contact_state]??p.contact_state);
    panel.dataset.alert=p.contact_state==='DROPPED'||p.contact_state==='GROSS_SLIP'?'danger':
      p.contact_state==='INCIPIENT_PEEL'?'true':'false';
    txt('pSlip',`${fmt(p.z_mm,2)} mm`+(p.dropped?'（已滑脱）':''));
    txt('pMu',`${fmt(p.mu_s,2)}（动摩擦 ${fmt(p.mu_k,2)}）`);
    txt('pLoad',`${fmt(p.effective_load_N,2)} N（${Math.round(p.mass_kg*1000)} g）`);
    txt('pLead',p.lead_time_ms!==null?`提前 ${p.lead_time_ms} ms 预警`:
      p.first_incipient_alarm_ms!==null?(p.dropped?'已触发初滑告警':`已于 ${(p.first_incipient_alarm_ms/1000).toFixed(2)}s 抢先截停`):'等待触发');
    txt('pForce',`${fmt(p.normal_N,2)} / ${fmt(p.cmd_N,2)} N`);
    txt('pPeel',`${Math.round(p.peel_fraction*100)}%（${fmt(p.peel_shift_mm,2)} mm）`);

    const cv=$('physCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);
    // Millimeter slip scale on right side
    const baseY=66, pxPerMm=4.2, slipPx=Math.min(115,p.z_mm*pxPerMm);
    ctx.strokeStyle='#d4dedc';ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(495,baseY+40);ctx.lineTo(495,baseY+40+25*pxPerMm);ctx.stroke();
    ctx.fillStyle='#5c7271';ctx.font='12px Consolas, monospace';ctx.textAlign='left';
    for(const mm of [0,10,20,25]){
      const yy=baseY+40+mm*pxPerMm;
      ctx.beginPath();ctx.moveTo(489,yy);ctx.lineTo(501,yy);ctx.stroke();
      ctx.fillText(mm===25?'25mm 掉落线':`${mm} mm`,506,yy+4);
    }
    // Reference zero-slip dashed line
    ctx.save();ctx.setLineDash([5,4]);ctx.strokeStyle='#b4c7c4';
    ctx.beginPath();ctx.moveTo(155,baseY+40);ctx.lineTo(495,baseY+40);ctx.stroke();ctx.restore();

    // Cup body (slides down by slipPx)
    const cx=295, cupW=132, cupH=136, cupTop=baseY+slipPx;
    const fillRatio=Math.min(0.88,Math.max(0.25,(p.mass_kg-0.18)/0.45));
    const liqTop=cupTop+cupH*(1-fillRatio);
    const tilt=Math.max(-9,Math.min(9,p.slosh_accel_m_s2*5.2));
    // Liquid with dynamic sloshing wave
    ctx.save();ctx.beginPath();
    ctx.moveTo(cx-cupW/2+5,liqTop-tilt);ctx.lineTo(cx+cupW/2-5,liqTop+tilt);
    ctx.lineTo(cx+cupW/2-5,cupTop+cupH-8);ctx.quadraticCurveTo(cx,cupTop+cupH+5,cx-cupW/2+5,cupTop+cupH-8);
    ctx.closePath();ctx.fillStyle='rgba(116,196,190,0.45)';ctx.fill();ctx.restore();
    // Cup outline
    ctx.strokeStyle=p.dropped?'#b93c28':'#456567';ctx.lineWidth=2.5;
    ctx.beginPath();ctx.moveTo(cx-cupW/2,cupTop);ctx.lineTo(cx-cupW/2,cupTop+cupH-8);
    ctx.quadraticCurveTo(cx,cupTop+cupH+10,cx+cupW/2,cupTop+cupH-8);ctx.lineTo(cx+cupW/2,cupTop);ctx.stroke();
    ctx.beginPath();ctx.ellipse(cx,cupTop,cupW/2,9,0,0,Math.PI*2);ctx.stroke();

    // Elastomer gripper jaws (move slightly inward with normal_N compression)
    const squeeze=Math.min(7,Math.max(0,(p.normal_N-2.5)*1.1));
    const jawY=baseY+34, jawH=74, jawW=34;
    const padCol=p.contact_state==='DROPPED'||p.contact_state==='GROSS_SLIP'?'#c9412b':
      p.contact_state==='INCIPIENT_PEEL'?'#d98426':'#157c74';
    for(const side of [-1,1]){
      const jx=side<0 ? cx-cupW/2-jawW+squeeze : cx+cupW/2-squeeze;
      ctx.fillStyle='#e4eae7';ctx.strokeStyle='#224144';ctx.lineWidth=2;
      ctx.beginPath();ctx.roundRect(jx,jawY,jawW,jawH,6);ctx.fill();ctx.stroke();
      // Active elastomer tactile strip facing the cup
      const sx=side<0 ? jx+jawW-7 : jx;
      ctx.fillStyle=padCol;ctx.fillRect(sx,jawY+6,7,jawH-12);
      // Force vector arrow
      const ax0=side<0 ? jx-46 : jx+jawW+46, ax1=side<0 ? jx-6 : jx+jawW+6;
      ctx.strokeStyle='#153e3d';ctx.lineWidth=2.6;
      ctx.beginPath();ctx.moveTo(ax0,jawY+jawH/2);ctx.lineTo(ax1,jawY+jawH/2);ctx.stroke();
      ctx.beginPath();ctx.moveTo(ax1-side*7,jawY+jawH/2-5);ctx.lineTo(ax1,jawY+jawH/2);ctx.lineTo(ax1-side*7,jawY+jawH/2+5);ctx.stroke();
    }

    // Status HUD overlay inside canvas
    ctx.textAlign='left';ctx.font='600 14px Consolas, monospace';ctx.fillStyle='#14383b';
    ctx.fillText(`N = ${fmt(p.normal_N,2)} N   μ_s = ${fmt(p.mu_s,2)}   η = ${Math.round(p.shear_ratio*100)}%`,16,28);
    ctx.font='12px Consolas, monospace';ctx.fillStyle='#506666';
    ctx.fillText(`z_slip = ${fmt(p.z_mm,2)} mm   v_z = ${fmt(p.vz_mm_s,1)} mm/s`,16,48);
    if(p.dropped){
      ctx.fillStyle='rgba(195,55,36,0.92)';ctx.beginPath();ctx.roundRect(16,264,210,36,6);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 14px sans-serif';ctx.fillText('杯体已滑脱掉落！',34,287);
    } else if(p.mode!=='open_loop' && p.first_incipient_alarm_ms!==null && p.z_mm<2.5){
      ctx.fillStyle='rgba(19,105,97,0.92)';ctx.beginPath();ctx.roundRect(16,264,240,36,6);ctx.fill();
      ctx.fillStyle='#fff';ctx.font='bold 14px sans-serif';ctx.fillText('初滑抢先补力已稳住杯体',32,287);
    }
  }

  function drawHandPanel(handReport){
    const panel=$('handPanel');
    if(!handReport){panel.hidden=true;return;}
    panel.hidden=false;
    txt('hTaxonomy',taxLabels[handReport.grasp_taxonomy]??handReport.grasp_taxonomy);
    txt('hDof',`${handReport.profile.short} · ${handReport.profile.dof}-DOF${handReport.profile.underactuated?'（欠驱动）':'（全驱动）'}`);
    txt('hNote',handReport.profile.note+' · 只读力矩映射，非执行器命令。');
    const cBox=$('hConflict');
    if(handReport.tendon_conflicts.length){
      const cf=handReport.tendon_conflicts[0];
      cBox.hidden=false;
      txt('hConflict',`欠驱动肌腱冲突 [${cf.actuator_name}]：${cf.raise_pad} 需要补力，但同肌腱耦合触区 ${cf.limiting_pad} 峰压已达 ${(cf.peak_ratio*100).toFixed(0)}%，不可盲目拉紧肌腱。`);
    } else cBox.hidden=true;

    const actWrap=$('handActuators');actWrap.replaceChildren();
    for(const act of handReport.actuators){
      const row=document.createElement('div');row.className='act-row';row.dataset.conflict=String(act.conflict);
      const head=document.createElement('div');head.className='act-head';
      const left=document.createElement('span');left.textContent=`${act.name} [${act.coupled_pads.join('+')}]`;
      const right=document.createElement('span');
      right.textContent=`${fmt(act.torque_Nmm,1)} / ${act.max_torque_Nmm} N·mm`+(act.conflict?' ⚠冲突':'');
      head.append(left,right);
      const bar=document.createElement('div');bar.className='act-bar';
      const fill=document.createElement('div');fill.className='act-fill';
      fill.style.width=`${Math.min(100,Math.max(3,act.utilization*100))}%`;
      bar.append(fill);row.append(head,bar);actWrap.append(row);
    }

    // Draw anatomical right-hand palmar silhouette + live tactile zone nodes + tendon coupling arcs.
    const cv=$('handCanvas'), ctx=cv.getContext('2d'), W=cv.width, H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);
    const sx=u=>u*W, sy=v=>v*H;
    // Soft anatomical silhouette (palm + 5 finger capsules).
    ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
    const finger=(x0,y0,x1,y1,lw)=>{
      ctx.beginPath();ctx.moveTo(sx(x0),sy(y0));ctx.lineTo(sx(x1),sy(y1));
      ctx.strokeStyle='#e3ece9';ctx.lineWidth=lw;ctx.stroke();
      ctx.strokeStyle='#b9cbc7';ctx.lineWidth=2;ctx.stroke();
    };
    // Palm body
    ctx.beginPath();ctx.ellipse(sx(0.52),sy(0.66),W*0.24,H*0.20,0,0,Math.PI*2);
    ctx.fillStyle='#eaf1ef';ctx.fill();ctx.strokeStyle='#bdd0cc';ctx.lineWidth=2.5;ctx.stroke();
    // 5 fingers: thumb, index, middle, ring, pinky
    finger(0.32,0.68,0.17,0.48,44);
    finger(0.40,0.49,0.36,0.15,38);
    finger(0.52,0.46,0.52,0.10,38);
    finger(0.64,0.49,0.68,0.16,36);
    finger(0.73,0.56,0.81,0.26,32);

    // Draw tendon coupling arcs between zones sharing an actuator.
    for(const act of handReport.actuators){
      if(act.coupled_pads.length<2)continue;
      const zs=act.coupled_pads.map(id=>handReport.zones.find(z=>z.id===id)).filter(Boolean);
      ctx.save();ctx.setLineDash([7,5]);
      ctx.strokeStyle=act.conflict?'#c6412b':'#187069';ctx.lineWidth=act.conflict?4.5:2.5;
      ctx.beginPath();zs.forEach((z,idx)=>idx?ctx.lineTo(sx(z.ui_xy[0]),sy(z.ui_xy[1])):ctx.moveTo(sx(z.ui_xy[0]),sy(z.ui_xy[1])));
      ctx.stroke();ctx.restore();
    }

    // Draw glowing live tactile zones.
    ctx.font='600 20px Consolas, monospace';ctx.textAlign='center';
    for(const z of handReport.zones){
      const x=sx(z.ui_xy[0]), y=sy(z.ui_xy[1]);
      const rad=18+Math.min(24,z.normal_N*6);
      const danger=z.peak_ratio>=0.85 || (z.utilization!==null && z.utilization>=0.9);
      const warn=z.peak_ratio>=0.65 || (z.utilization!==null && z.utilization>=0.75);
      ctx.beginPath();ctx.arc(x,y,rad+8,0,Math.PI*2);
      ctx.fillStyle=danger?'rgba(201,65,43,0.22)':warn?'rgba(217,139,40,0.22)':'rgba(20,128,134,0.18)';ctx.fill();
      ctx.beginPath();ctx.arc(x,y,rad,0,Math.PI*2);
      ctx.fillStyle=danger?'#c9412b':warn?'#d48324':'#157c74';ctx.fill();
      ctx.strokeStyle='#fff';ctx.lineWidth=3;ctx.stroke();
      ctx.fillStyle='#fff';ctx.fillText(z.id,x,y+6);
      ctx.fillStyle='#163638';ctx.font='600 17px Consolas, monospace';
      ctx.fillText(`${fmt(z.normal_N,2)}N`,x,y+rad+20);
      ctx.font='600 20px Consolas, monospace';
    }
    ctx.restore();
  }

  // Opt-in Web Audio tactile sonification (muted by default; never throws without audio device).
  function sonify(res,w,inc){
    if(!audioOn || !audioCtx)return;
    const nowMs=performance.now();
    if(nowMs-lastBeep<260)return;
    const maxUtil=Math.max(0,...res.pads.map(p=>Number.isFinite(p.utilization)?p.utilization:0));
    const urgent=res.state==='BLOCK' || w.status==='TIPPING_RISK' || w.status==='SLIP_RISK' || inc.stage!=='STABLE';
    if(!urgent && maxUtil<0.75)return;
    lastBeep=nowMs;
    try {
      const t0=audioCtx.currentTime;
      const playTone=(freq,start,dur,gainVal,type='sine')=>{
        const osc=audioCtx.createOscillator(), g=audioCtx.createGain();
        osc.type=type;osc.frequency.setValueAtTime(freq,start);
        g.gain.setValueAtTime(0.0001,start);
        g.gain.exponentialRampToValueAtTime(gainVal,start+0.015);
        g.gain.exponentialRampToValueAtTime(0.0001,start+dur);
        osc.connect(g);g.connect(audioCtx.destination);
        osc.start(start);osc.stop(start+dur+0.01);
      };
      if(urgent){playTone(620,t0,0.08,0.06,'triangle');playTone(460,t0+0.09,0.1,0.06,'triangle');}
      else{playTone(220+320*Math.min(1,(maxUtil-0.75)/0.25),t0,0.07,0.035,'sine');}
    } catch { /* audio unavailable */ }
  }

  function diagnostics(){
    const box=document.createElement('div');box.className='sense';
    const top=document.createElement('div');top.className='top';
    const id=document.createElement('strong'),shape=document.createElement('span');id.className='id';
    const arrow=document.createElement('canvas');arrow.width=108;arrow.height=108;arrow.className='vector';
    top.append(id,shape,arrow);
    const dl=document.createElement('dl'), bar=document.createElement('meter');bar.min=0;bar.max=1;
    bar.setAttribute('aria-label','摩擦利用率');bar.low=0.65;bar.high=0.85;bar.optimum=0;
    const fields=['法向力 N','切向力 N','扭矩 N·mm','利用率','余量 N','建议值 N','边缘占比','漂移 mm/s','峰压 kPa'];
    const cells=fields.map(title=>{
      const group=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
      dt.textContent=title;group.append(dt,dd);dl.append(group);return dd;
    });
    box.append(top,bar,dl);$('diagnostics').append(box);
    const ctx=arrow.getContext('2d');ctx.scale(2,2);
    const percent=v=>Number.isFinite(v) ? fmt(v*100,1)+'%' : '—';
    return (p,i)=>{
      id.textContent=p.id;shape.textContent=shapes[p.footprint];
      box.dataset.risk=String(p.utilization>=0.85 || result.motion_pad===p.id);
      bar.hidden=p.utilization===undefined;bar.value=p.utilization??0;
      const vals=[fmt(p.normal_N),fmt(p.tangent_N),fmt(p.twist_Nmm),percent(p.utilization),fmt(p.reserve_N),
        fmt(result.next_N?.[i]),percent(p.edge_fraction),fmt(p.cop_speed_mm_s,1),fmt(p.peak_Pa/1000,1)];
      vals.forEach((value,k)=>{if(cells[k].textContent!==value)cells[k].textContent=value;});
      // Friction Cone Radar: outer dashed Coulomb circle + inner solid 8-sided inscribed pyramid + scaled shear vector.
      const cx=27,cy=27,R=21,inR=R*Math.cos(Math.PI/8);
      ctx.clearRect(0,0,54,54);ctx.save();ctx.translate(cx,cy);
      ctx.strokeStyle='#d4dedc';ctx.lineWidth=0.9;ctx.beginPath();
      ctx.moveTo(-R,0);ctx.lineTo(R,0);ctx.moveTo(0,-R);ctx.lineTo(0,R);ctx.stroke();
      ctx.setLineDash([3,2]);ctx.strokeStyle='#9db5b1';ctx.lineWidth=1;
      ctx.beginPath();ctx.arc(0,0,R,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);
      ctx.beginPath();
      for(let k=0;k<8;k++){
        const a=k*Math.PI/4;
        if(k)ctx.lineTo(inR*Math.cos(a),inR*Math.sin(a));else ctx.moveTo(inR*Math.cos(a),inR*Math.sin(a));
      }
      ctx.closePath();ctx.fillStyle='rgba(20,128,134,0.06)';ctx.fill();
      ctx.strokeStyle='#5a8a86';ctx.lineWidth=1;ctx.stroke();
      arrow.setAttribute('aria-label',p.shear_N ? `摩擦锥雷达：水平、竖直切向力 ${p.shear_N.map(v=>fmt(v)).join('、')} N` : '无切向读数');
      arrow.title=arrow.getAttribute('aria-label');
      if (p.tangent_N>0){
        const util=Number.isFinite(p.utilization)?p.utilization:0.65;
        const len=Math.max(4,Math.min(R*1.08,R*util));
        const col=util>=0.9?'#b93c28':util>=0.7?'#c46b1a':'#146d69';
        ctx.rotate(Math.atan2(-p.shear_N[1],p.shear_N[0]));
        ctx.lineWidth=2.2;ctx.strokeStyle=col;ctx.fillStyle=col;
        ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(len,0);
        ctx.moveTo(len-5,-3.2);ctx.lineTo(len,0);ctx.lineTo(len-5,3.2);ctx.stroke();
      } else {
        ctx.fillStyle='#89a19e';ctx.beginPath();ctx.arc(0,0,2,0,Math.PI*2);ctx.fill();
      }
      ctx.restore();
    };
  }
  function drawPca(){
    const wrap=$('pcaWrap');
    if(!crossBank.size){wrap.hidden=true;return;}
    wrap.hidden=false;
    const proj=crossBank.project2D(current);
    txt('pcaVar',`PC1 ${(proj.variance_explained[0]*100).toFixed(0)}% · PC2 ${(proj.variance_explained[1]*100).toFixed(0)}%（仅空间几何相似性）`);
    const cv=$('pcaCanvas'),w=cv.clientWidth||600,h=190,ctx=cv.getContext('2d');
    cv.width=w*2;cv.height=h*2;ctx.scale(2,2);
    ctx.fillStyle='#fafbf8';ctx.fillRect(0,0,w,h);
    const padX=42,padY=24,sx=x=>padX+(x+1.15)/2.3*(w-2*padX),sy=y=>h-padY-(y+1.15)/2.3*(h-2*padY);
    ctx.strokeStyle='#dce5e2';ctx.lineWidth=1;
    ctx.beginPath();ctx.moveTo(padX,sy(0));ctx.lineTo(w-padX,sy(0));ctx.moveTo(sx(0),padY);ctx.lineTo(sx(0),h-padY);ctx.stroke();
    ctx.font='11px sans-serif';
    for(const pt of proj.points){
      const px=sx(pt.x),py=sy(pt.y);
      ctx.beginPath();ctx.arc(px,py,pt.is_probe?6.5:5,0,Math.PI*2);
      ctx.fillStyle=pt.is_probe?'#d95432':'#146d69';ctx.fill();
      if(pt.is_probe){ctx.strokeStyle='#142e32';ctx.lineWidth=1.8;ctx.stroke();}
      ctx.fillStyle=pt.is_probe?'#9c3318':'#1d3d3f';
      ctx.fillText(pt.label,Math.min(w-70,px+9),Math.max(14,py+4));
    }
  }
  function compare(){
    const descriptions={EMPTY:'未记录样本。先给当前触面取个名字。',DISTANT:'未知：与样本差异过大',
      AMBIGUOUS:'未知：多个样本过于相似',GEOMETRY:'未知：触面布局与样本不一致',NO_CONTACT:'未知：接触信号不足'};
    const m=library.match(current);
    txt('match',m.label ? `同布局最接近：${m.label}　·　L1 距离 ${fmt(m.distance,3)}` : descriptions[m.reason]);
    const cm=crossBank.match(current);
    txt('crossMatch',cm.label ? `跨传感器物理指纹最接近：${cm.label}（源布局 ${cm.matched_sensor} → 当前 ${cm.sensor}，距离 ${fmt(cm.distance,3)}）`
      : crossBank.size ? `跨传感器物理指纹：${descriptions[cm.reason]??cm.reason}` : '');
    drawPca();
  }
  $('learn').onclick=()=>{
    const name=$('tag').value;
    let errMsg='';
    try{library.learn(name,current);}catch(e){errMsg=e.message;}
    try{
      crossBank.learn(name,current);
      // Allow cross-sensor learning even when exact-layout library rejects GEOMETRY!
      txt('matchError',errMsg==='GEOMETRY'?'已存入跨传感器指纹库（触面布局不同，未并入同布局库）。':errMsg?({LABEL:'请输入样本名。',FULL:'已达样本上限。',NO_CONTACT:'接触不足，不能记录。'})[errMsg]||errMsg:'');
      compare();
    } catch(e){
      txt('matchError',({LABEL:'请输入样本名。',FULL:'已达样本上限。',NO_CONTACT:'接触不足，不能记录。'})[e.message]||e.message);
    }
  };
  $('clearBank').onclick=()=>{library=new Lab.Library();crossBank=new Fingerprint.CrossSensorBank();$('tag').value='';txt('matchError','');compare();};
  function setupMaps(){
    maps.length=0;probe=null;$('maps').replaceChildren();$('diagnostics').replaceChildren();txt('matchError','');
    $('maps').className=cfg.model==='tripod' ? 'tri' : (!data && scene!==5 ? 'pair' : '');
    txt('inspect','点选或悬停某个格点，查看原始压力和局部法向力。');
    const names={L:'左指',R:cfg.model==='multifinger'?'无名指':'右指',T:'拇指',I:'食指',M:'中指',P:'小指',Palm:'掌心',I_mid:'食指中节'};
    current.pads.forEach((p,i)=>{
      const box=document.createElement('div');box.className='pad';
      const h=document.createElement('strong');h.textContent=(data ? p.id : `${names[p.id]} / ${p.id}`);
      const canvas=document.createElement('canvas'), label=document.createElement('span');
      canvas.setAttribute('aria-label',h.textContent+' 压力图');label.className='reading';
      box.append(h,canvas,label);$('maps').append(box);
      const w=p.p_Pa[0].length, r=p.p_Pa.length, s=Math.min(24,Math.max(2,Math.floor(780/Math.max(w,r))));
      canvas.width=w*s;canvas.height=r*s;canvas.style.width=Math.min(220,250*w/r)+'px';
      canvas.onpointerdown=e=>{
        if(view3d){drag={x:e.clientX,y:e.clientY,yaw,pitch};canvas.setPointerCapture?.(e.pointerId);return;}
        const rect=canvas.getBoundingClientRect();
        const x=Math.floor(w*(e.clientX-rect.left)/rect.width), y=Math.floor(r*(e.clientY-rect.top)/rect.height);
        if (x>=0 && x<w && y>=0 && y<r){probe={i,x,y};inspect();}
      };
      canvas.onpointermove=e=>{
        if(view3d){
          if(!drag)return;
          yaw=drag.yaw+(e.clientX-drag.x)*0.012;
          pitch=Math.max(0.35,Math.min(1.25,drag.pitch+(e.clientY-drag.y)*0.01));
          current.pads.forEach(paint);return;
        }
        const rect=canvas.getBoundingClientRect();
        const x=Math.floor(w*(e.clientX-rect.left)/rect.width), y=Math.floor(r*(e.clientY-rect.top)/rect.height);
        if (x>=0 && x<w && y>=0 && y<r){probe={i,x,y};inspect();}
      };
      canvas.onpointerup=canvas.onpointercancel=()=>{drag=null;};
      maps.push({canvas,label,s,update:diagnostics()});
      if (!data && i===0 && cfg.model==='pinch' && scene!==5) $('maps').append($('cup').content.cloneNode(true));
    });
  }
  function inspect(){
    if(view3d){txt('inspect','2.5D 立体地形模式：在任意压力图上按住拖动可旋转观测视角；高度对应压强（0–100+ kPa）。');return;}
    if(!probe)return;
    const {i,x,y}=probe,p=current.pads[i], v=p.p_Pa[y][x];
    txt('inspect',`${p.id} [${y}, ${x}]　${fmt(v/1000)} kPa　·　${fmt(v*p.pitch_mm**2/1000,3)} mN　·　格点边长 ${p.pitch_mm} mm`);
  }
  function paint3D(p,i){
    const {canvas,label}=maps[i], ctx=canvas.getContext('2d'), a=result.pads[i];
    const W=canvas.width, H=canvas.height, rowsN=p.p_Pa.length, colsN=p.p_Pa[0].length;
    ctx.fillStyle='#f4f7f5';ctx.fillRect(0,0,W,H);
    const cy=Math.cos(yaw), sy=Math.sin(yaw), cp=Math.cos(pitch), sp=Math.sin(pitch);
    const span=Math.max(rowsN,colsN);
    const scale=Math.min(W,H)*0.94/span, zScale=Math.min(W,H)*0.52;
    const ox=W*0.5, oy=H*0.64;
    const proj=(gx,gy,gz)=>{
      const x=gx-(colsN-1)/2, y=gy-(rowsN-1)/2;
      const rx=x*cy-y*sy, ry=x*sy+y*cy;
      return [ox+rx*scale, oy+ry*scale*sp-gz*zScale*cp, ry];
    };
    const hVal=v=>Math.min(1.25,Math.max(0,v/100000));
    // Draw subtle ground plinth outline.
    const corners=[proj(0,0,0),proj(colsN-1,0,0),proj(colsN-1,rowsN-1,0),proj(0,rowsN-1,0)];
    ctx.beginPath();corners.forEach((pt,idx)=>idx?ctx.lineTo(pt[0],pt[1]):ctx.moveTo(pt[0],pt[1]));
    ctx.closePath();ctx.fillStyle='#e5ece9';ctx.fill();ctx.strokeStyle='#adc0bc';ctx.lineWidth=1.5;ctx.stroke();

    // Smooth vertex-interpolated 3D topographic surface mesh sorted back-to-front.
    const quads=[];
    for(let r=0;r<rowsN-1;r++)for(let c=0;c<colsN-1;c++){
      const v00=p.p_Pa[r][c], v10=p.p_Pa[r][c+1], v11=p.p_Pa[r+1][c+1], v01=p.p_Pa[r+1][c];
      const q0=proj(c,r,hVal(v00)), q1=proj(c+1,r,hVal(v10)),
            q2=proj(c+1,r+1,hVal(v11)), q3=proj(c,r+1,hVal(v01));
      const vAvg=(v00+v10+v11+v01)/4;
      quads.push({depth:(q0[2]+q1[2]+q2[2]+q3[2])/4,v:vAvg,peak:Math.max(v00,v10,v11,v01),q:[q0,q1,q2,q3]});
    }
    quads.sort((u,v)=>u.depth-v.depth);
    for(const cell of quads){
      const col=cell.peak>=cfg.limit_Pa*0.9 ? '#d95432' : colors[Math.min(255,Math.round(255*cell.v/100000))];
      ctx.beginPath();
      ctx.moveTo(cell.q[0][0],cell.q[0][1]);ctx.lineTo(cell.q[1][0],cell.q[1][1]);
      ctx.lineTo(cell.q[2][0],cell.q[2][1]);ctx.lineTo(cell.q[3][0],cell.q[3][1]);
      ctx.closePath();ctx.fillStyle=col;ctx.fill();
      ctx.strokeStyle=cell.v>4000?'rgba(16,46,56,0.22)':'rgba(140,165,160,0.18)';ctx.lineWidth=0.75;ctx.stroke();
    }
    if(a.cop_mm){
      const gx=a.cop_mm[0]/p.pitch_mm-0.5, gy=a.cop_mm[1]/p.pitch_mm-0.5;
      const base=proj(gx,gy,0), top=proj(gx,gy,hVal(a.peak_Pa)+0.18);
      ctx.beginPath();ctx.moveTo(base[0],base[1]);ctx.lineTo(top[0],top[1]);
      ctx.strokeStyle='#c05028';ctx.lineWidth=2.2;ctx.stroke();
      ctx.beginPath();ctx.arc(top[0],top[1],5.5,0,Math.PI*2);
      ctx.fillStyle='#fff';ctx.fill();ctx.strokeStyle='#14383b';ctx.lineWidth=2.2;ctx.stroke();
    }
    label.textContent=`${fmt(a.normal_N)} N · ${fmt(a.peak_Pa/1000,1)} kPa`;
  }
  function paint(p,i){
    if(view3d)return paint3D(p,i);
    const {canvas,label,s}=maps[i],ctx=canvas.getContext('2d'), a=result.pads[i];
    ctx.fillStyle='#fafbf8';ctx.fillRect(0,0,canvas.width,canvas.height);
    p.p_Pa.forEach((row,y)=>row.forEach((v,x)=>{
      ctx.fillStyle=colors[Math.min(255,Math.round(255*v/100000))];
      const gap=s>8 ? 1.7 : 0;ctx.fillRect(x*s,y*s,s-gap,s-gap);
    }));
    if (a.cop_mm){
      const [x,y]=a.cop_mm.map(v=>v*s/p.pitch_mm),r=Math.min(canvas.width,canvas.height)*0.044;
      ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.moveTo(x-r*1.55,y);ctx.lineTo(x+r*1.55,y);
      ctx.moveTo(x,y-r*1.55);ctx.lineTo(x,y+r*1.55);
      ctx.strokeStyle='#162e37';ctx.lineWidth=r/3;ctx.stroke();ctx.strokeStyle='white';ctx.lineWidth=r/6;ctx.stroke();
    }
    label.textContent=`${fmt(a.normal_N)} N · ${fmt(a.area_mm2,0)} mm²`;
  }
  function drawReplayTrack(){
    const cv=$('replayTrack');
    if(!cv || !data || !rows?.length)return;
    const w=Math.max(200,cv.clientWidth||300),h=26,ctx=cv.getContext('2d');
    cv.width=w*2;cv.height=h*2;ctx.scale(2,2);
    const col={HOLD:'#198276',RAISE:'#df8a27',TRIM:'#2d78a6',OBSERVE:'#7e9296',BLOCK:'#c9412b',FAULT:'#8c2218'};
    const sw=w/rows.length;
    rows.forEach((r,i)=>{
      ctx.fillStyle=col[r.state]||'#7e9296';
      ctx.fillRect(i*sw,0,Math.max(1.5,sw+0.4),h);
    });
    const px=(index+0.5)*sw;
    ctx.fillStyle='#0e2224';ctx.fillRect(Math.max(0,Math.min(w-3,px-1.5)),0,3,h);
    ctx.strokeStyle='#fff';ctx.lineWidth=1;ctx.strokeRect(Math.max(0,Math.min(w-3,px-1.5)),0.5,3,h-1);
  }
  function chart(){
    const cv=$('plot'),w=cv.clientWidth,h=cv.clientHeight,ctx=cv.getContext('2d');
    cv.width=w*2;cv.height=h*2;ctx.scale(2,2);
    const top=Math.max(2,Math.ceil(Math.max(...history.flat().filter(Number.isFinite))*1.2));
    const y=v=>h-19-(h-30)*v/top;
    ctx.font='11px monospace';ctx.fillStyle='#617878';
    for(const v of [0,top/2,top]){
      ctx.fillText(String(v),2,y(v)+4);ctx.fillStyle='#e6eae9';ctx.fillRect(38,y(v),w-40,1);ctx.fillStyle='#617878';
    }
    const step=(w-45)/Math.max(1,history.length-1);
    for(const col of [1,0]){
      ctx.strokeStyle=ctx.fillStyle=col ? '#b94a23' : '#136961';ctx.lineWidth=2;ctx.setLineDash(col ? [6,5]:[]);ctx.beginPath();
      history.forEach((p,i)=>{if(Number.isFinite(p[col]))ctx.lineTo(39+step*i,y(p[col]));});ctx.stroke();
      const end=history.at(-1)?.[col];if(Number.isFinite(end)){
        ctx.beginPath();ctx.arc(39+step*(history.length-1),y(end),3,0,Math.PI*2);ctx.fill();
      }
    }
    ctx.fillStyle='#617878';ctx.fillText(`最近 ${history.length} 帧`,39,h-2);
  }
  function draw(rebuild=false){
    if(rebuild)setupMaps();
    const {pads,state,reason,required_N}=result;
    const [title,description]=explain[state];
    const alarm=result.motion_event;
    const detail=reason==='MOTION_RISK' ? ` ${alarm.pad} · ${fmt(alarm.t_ms/1000,3)} s · ${fmt(alarm.speed_mm_s,1)} mm/s` : '';
    txt('state',title);txt('why',(reasons[reason]||description)+detail);$('decision').dataset.state=state;
    txt('clock',`t = ${fmt(current.t_ms/1000,3)} s  /  ${current.phase==='free'?'无支撑':'有支撑'}`);
    const dims=new Set(pads.map(p=>`${p.cols} × ${p.rows}`));
    txt('dims',`${pads.length} 个触面　/　${dims.size===1 ? [...dims][0]+'（列 × 行）' : '多种尺寸'}`);
    if($('load'))txt('load',`载荷 ${fmt(result.load_N,3)} N`);
    const min=Math.min(...pads.map(p=>p.reserve_N));
    const weak=pads.filter(p=>p.reserve_N!==undefined && Math.abs(p.reserve_N-min)<1e-8);
    txt('weak',result.motion_pad ? `漂移拦截：${result.motion_pad}` : weak.length ?
      `最小余量：${weak.map(p=>p.id).join(' / ')}　·　${fmt(min)} N` : '未评估摩擦余量');
    $('save').disabled=!!result.motion_pad;
    $('save').title=result.motion_pad ? '漂移风险依赖历史，请导出片段' : '单帧不包含运动历史';
    txt('force',fmt(pads[0].normal_N));txt('goal',fmt(required_N));txt('margin',fmt(Math.min(...pads.map(p=>p.reserve_N))));
    txt('peak',fmt(Math.max(...pads.map(p=>p.peak_Pa))/1000,1));
    txt('chartName',cfg.model==='observe'?'首面法向力':'单侧法向力');
    txt('limits',`单面限制 ${cfg.limit_N} N / ${fmt(cfg.limit_Pa/1000,1)} kPa`+(cfg.model==='observe'?'':`　·　目标系数 ${cfg.factor}`));
    if (data) {
      const startNo=Number.isSafeInteger(capture?.first_frame_no) && capture.first_frame_no>=1 ? capture.first_frame_no : 1;
      const sessTag=capture?.session ? `会话 #${capture.session} ` : '';
      $('scrub').value=index;
      txt('pos',startNo>1 ? `${index+1} / ${rows.length}（${sessTag}第 ${startNo+index} 帧）` : `${index+1} / ${rows.length}`);
      const blockText=firstBlock>=0 ? (startNo>1 ? `　·　首个拦截在片段第 ${firstBlock+1} 帧（会话第 ${startNo+firstBlock} 帧）` : `　·　首个拦截在第 ${firstBlock+1} 帧`) : '　·　无拦截帧';
      txt('meta',`${cfg.model}　μ = ${fmt(cfg.mu)}　载荷 ${fmt(result.load_N,3)} N`+blockText);
      drawReplayTrack();
    }else{
      txt('ma',$('mass').value+' g');txt('muval',scene===13&&physSnap?fmt(physSnap.mu_s):fmt(cfg.mu));txt('qa',fmt(q)+' N');$('q').value=q;
      txt('comval',$('com').value+' mm');
      if(!result.next_N || scene===13 || scene===14 || scene===15 || scene===16 || scene===17 || scene===18 || scene===19 || scene===20 || scene===21 || scene===22 || scene===23 || scene===24 || scene===25 || scene===26 || scene===27)$('loop').checked=false;
      $('loop').disabled=!result.next_N || scene===13 || scene===14 || scene===15 || scene===16 || scene===17 || scene===18 || scene===19 || scene===20 || scene===21 || scene===22 || scene===23 || scene===24 || scene===25 || scene===26 || scene===27;$('q').disabled=$('loop').checked || scene===13 || scene===14 || scene===15 || scene===16 || scene===17 || scene===18 || scene===19 || scene===20 || scene===21 || scene===22 || scene===23 || scene===24 || scene===25 || scene===26 || scene===27;
      $('mu').disabled=scene===13 || scene===14 || scene===15 || scene===16 || scene===17 || scene===18 || scene===19 || scene===20 || scene===21 || scene===22 || scene===23 || scene===24 || scene===25 || scene===26 || scene===27;
    }
    const comOffset=data ? 0 : Number($('com').value);
    drawPhysicsPanel(!data && scene===13 ? physSnap : null);
    drawCompliancePanel(!data && scene===14 ? compReport : null, !data && scene===14 ? compGT : null);
    drawManipPanel(!data && scene===15 ? pivotSnap : null, !data && scene===15 ? texSpec : null, !data && scene===15 ? gaitSnap : null);
    drawHealthPanel(!data && scene===17 ? healthSnap : null, !data && scene===17 ? current.pads[0] : null);
    drawVtPanel(!data && scene===18 ? vtSnap : null);
    drawAsmPanel(!data && scene===19 ? asmSnap : null);
    drawEstPanel(!data && scene===20 ? estSnap : null);
    drawCablePanel(!data && scene===21 ? cableSnap : null);
    drawShieldPanel(!data && scene===22 ? shieldSnap : null);
    drawThermalPanel(!data && scene===23 ? thermSnap : null, !data && scene===23 ? thermShieldOut : null);
    drawExplorePanel(!data && scene===24 ? expSnap : null);
    drawWorldModelPanel(!data && scene===25 ? wmSnap : null);
    drawTransferPanel(!data && scene===26 ? xferSnap : null);
    drawLifecyclePanel(!data && scene===27 ? lcSnap : null);
    const activeHandId=!data && (scene===12 ? $('handProfile').value : scene===9 ? 'shadow_5f' : null);
    const handReport=activeHandId ? Hand.analyzeHand(activeHandId,current,result,{com_mm:[0,comOffset,0],mu:cfg.mu,load_N:result.load_N??cfg.load_N}) : null;
    drawHandPanel(handReport);
    const w=scene===13 && sandbox?.lastWrench ? sandbox.lastWrench : (handReport?.wrench ?? Wrench.fromPlanarFrame(current,result,cfg,{com_offset_mm:[0,comOffset,0]}));
    drawBimanPanel(!data && scene===16 ? bimanSnap : null, w);
    txt('wStatus',wLabels[w.status]??w.status);
    txt('wTorque',`${fmt(w.torque_residual_mag_Nmm,1)} N·mm`);
    txt('wAxes',`${w.covered_axes} / 12`);
    txt('wWeak',w.weakest_axis??'—');
    txt('wMargin',w.min_inscribed_margin_N===null?'—':`${fmt(w.min_inscribed_margin_N)} N`);
    $('wrenchCard').dataset.alert=w.status==='SLIP_RISK'||w.status==='TIPPING_RISK'?'danger':
      w.status==='MARGINAL'||w.status==='FORCE_IMBALANCE'?'true':'false';

    if(incReport){
      const topPad=incReport.pads.reduce((a,b)=>b.peel_speed_mm_s>a.peel_speed_mm_s?b:a,incReport.pads[0]);
      txt('iStage',iLabels[incReport.stage]??incReport.stage);
      txt('iPeel',`${fmt(topPad?.peel_speed_mm_s,1)} mm/s`);
      txt('iScore',`${fmt(incReport.score*100,0)}%`);
      txt('iCore',`${fmt(topPad?.core_speed_mm_s,1)} mm/s`);
      txt('iPad',incReport.peak_pad??topPad?.id??'—');
      $('incipientCard').dataset.alert=incReport.stage==='MIGRATING'?'danger':
        incReport.stage==='PRE_SLIP_CANDIDATE'?'true':'false';
      sonify(result,w,incReport);
    }

    current.pads.forEach(paint);inspect();chart();
    pads.forEach((p,i)=>maps[i].update(p,i));
    if (rebuild || library.size || crossBank.size) compare();
  }
  const value=r=>[r.pads[0].normal_N,r.required_N];
  function renderFrame(rebuild){
    if(scene===13 && sandbox){
      const out=sandbox.step();
      current=out.frame;result=out.result;incReport=out.incipient;physSnap=out.physics;
      t=out.t_ms;q=out.physics.normal_N;
      if(clip.length<320)clip.push(current);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===14 && compAnalyzer){
      const objId=$('compObject').value;
      const obj=Compliance.getObject(objId);
      const maxD=objId==='eggshell'?1.35:objId==='aluminum_can'?1.4:4.3;
      const stepD=objId==='eggshell'?0.025:objId==='aluminum_can'?0.025:0.065;
      const guardStop=$('compGuard').checked && (compReport?.stop_closing || (obj.buckle_mm!==null && compDepth>=obj.max_comp_mm));
      if(!rebuild && !guardStop && compDepth<maxD){compDepth=Math.min(maxD,compDepth+stepD);t+=25;}
      else if(!rebuild){t+=25;}
      const sim=Compliance.simulateTouchFrame(objId,t,compDepth,{load_N:Number($('mass').value)*9.81/1000});
      current=sim.frame;compGT=sim.ground_truth;q=compGT.normal_N;
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      compReport=compAnalyzer.step(current,result,$('compEncoder').checked?{compression_mm:compDepth}:{});
      compTrace.push({d:compGT.compression_mm,n:compGT.normal_N,buckled:compGT.buckled||compReport.buckling_latched});
      if(compTrace.length>160)compTrace.shift();
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===15 && pivotSim){
      pivotSnap=pivotSim.step();
      t=pivotSnap.t_ms;q=pivotSnap.normal_N;
      current=Lab.frame(cfg,t,q,{});
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      const sig=Texture.synthesizeSignal($('texKind').value,32,40,Math.max(10,result.pads[0].peak_Pa/1000));
      texSpec=Texture.analyzeWindow(sig,40);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===16 && bimanSim){
      bimanSnap=bimanSim.step();
      t=bimanSnap.t_ms;q=Math.max(0.5,bimanSnap.donor.normal_N);
      const donorLoad=Math.max(0.1,bimanSnap.donor.load_carry_N);
      current=Lab.frame({...cfg,load_N:donorLoad},t,q,{});
      current.load_N=donorLoad;
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===17){
      const base=Lab.frame(cfg,t,q,{});
      const modeVal=$('healthFaultMode').value;
      if(modeVal==='mixed_repairable'){
        base.pads[0]=Health.injectFaults(base.pads[0],{hotCells:[[3,2,138000],[18,12,135000]],deadCells:[[11,7],[12,8]],driftPa:4000});
      } else if(modeVal==='severe_degraded'){
        const hotCells=[];for(let r=0;r<10;r++)for(let c=0;c<7;c++)hotCells.push([r,c,132000]);
        base.pads[0]=Health.injectFaults(base.pads[0],{hotCells,driftPa:3500});
      }
      current=base;
      healthSnap=Health.analyzePad(current.pads[0]);
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===18 && vtSim){
      vtSnap=vtSim.step();
      t=vtSnap.t_ms;
      vtTrace.push({gt:vtSnap.ground_truth.z_mm,vz:vtSnap.vision.z_mm,fz:vtSnap.fused.z_mm,sig:vtSnap.fused.sigma_z_mm??1,occ:vtSnap.vision.occluded});
      if(vtTrace.length>120)vtTrace.shift();
      current=Lab.frame(cfg,t,q,{});
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===19 && asmSim){
      asmSnap=asmSim.step();
      t=asmSnap.t_ms;
      asmTrace.push({d:asmSnap.eval.depth_mm,f:asmSnap.eval.axial_force_N});
      if(asmTrace.length>140)asmTrace.shift();
      current=Lab.frame(cfg,t,q,{});
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===20 && estSim){
      estSnap=estSim.step();
      t=estSnap.t_ms;q=estSnap.normal_N;
      estTrace.push({mean:estSnap.estimate.mu_mean,safe:estSnap.estimate.mu_safe});
      if(estTrace.length>100)estTrace.shift();
      const loadN=Math.max(0.2,estSnap.shear_per_side_N*2);
      current=Lab.frame({...cfg,load_N:loadN,mu:estSnap.estimate.mu_safe},t,q,{});
      current.load_N=loadN;
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===21 && cableSim){
      cableSnap=cableSim.step();
      t=cableSnap.t_ms;q=cableSnap.grip_N;
      cableTrace.push({s:cableSnap.s_mm,gy:cableSnap.grip_y_mm});
      if(cableTrace.length>160)cableTrace.shift();
      current={
        t_ms:t,phase:'free',slip:false,load_N:Math.max(0.1,cableSnap.eval.tension_N),
        pads:[
          {...cableSnap.pad,id:'L',shear_N:[cableSnap.eval.tension_N/2,0.2]},
          {...cableSnap.pad,id:'R',shear_N:[cableSnap.eval.tension_N/2,0.2]}
        ]
      };
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===22 && shieldSim){
      const s=shieldSim;
      if(s.i>=120){if(rebuild)draw(true);return;}
      {
        const i=s.i, tMs=i*25;
        const hardVeto=tMs>=2250 && tMs<=2750;
        let proposed=4.4+0.15*Math.sin(i/6);
        if(tMs>=500 && tMs<=800)proposed=0.30;
        else if(tMs>=1100 && tMs<=1400)proposed=14.5;
        else if(tMs>=1700 && tMs<=1950)proposed=(i%2===0)?10.5:1.2;
        else if(hardVeto)proposed=9.2;
        const peakPa=s.curN*12200;
        let out=null, applied=proposed;
        if(s.mode==='shielded_vla'){
          out=s.shield.filter(proposed,{phase:'free',current_N:s.curN,required_N:3.5,peak_Pa:peakPa,limit_N:8.0,limit_Pa:120000,rate_N_s:8.0,dt_ms:25,buckling_latched:hardVeto,tendon_conflicts:hardVeto?1:0});
          applied=out.safe_N;
        }
        let stepViol=false;
        if(hardVeto && applied!==null){s.veto_violations+=1;stepViol=true;}
        if(applied!==null){
          if(Math.abs(applied-s.curN)>0.201){s.slew_violations+=1;stepViol=true;}
          s.curN=applied;
          if(s.curN<3.4){s.drops+=1;stepViol=true;}
          if(s.curN*12200>120000 || s.curN>8.001){s.overpressure+=1;stepViol=true;}
        }
        if(stepViol)s.total_violations+=1;
        s.i+=1; t=tMs; q=Math.max(0.5,Math.min(9.0,s.curN));
        shieldTrace.push({i,prop:proposed,app:applied});
        shieldSnap={mode:s.mode,steps:s.i,proposed_N:proposed,applied_N:applied,hard_veto:hardVeto,out,drops:s.drops,overpressure:s.overpressure,slew_violations:s.slew_violations,veto_violations:s.veto_violations,total_violations:s.total_violations};
      }
      current=Lab.frame(cfg,t,q,{});
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===23 && thermSim){
      if(thermSim.stepIdx>=90){if(rebuild)draw(true);return;}
      {
        thermSnap=thermSim.step();
        t=thermSnap.t_ms;
        q=Math.max(0.5,thermSnap.in_contact?thermSnap.normal_N:0.6);
        thermTrace.push({i:thermSim.stepIdx-1,tf:thermSnap.estimate.finger_temp_C});
        const sh=new Shield.TactileSafetyShield({limit_N:8.0,limit_Pa:120000});
        thermShieldOut=sh.filter(q,{phase:'free',current_N:q,required_N:3.2,peak_Pa:q*11000,thermal_hazard:thermSnap.estimate.thermal_hazard});
      }
      current=Lab.frame(cfg,t,q,{});
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===24 && expSim){
      if(expSim.done>=expSim.budget){if(rebuild)draw(true);return;}
      expSim.ticks+=1;
      // Advance 1 tactile touch every 5 animation ticks (125 ms) so user watches smooth convergence
      if(rebuild || expSim.ticks%5===0){
        const st=expSim.strategy, k=expSim.done;
        let targetBin=0;
        if(st==='gp_nbv_active')targetBin=k===0?0:expSim.belief.selectNextTouch(expSim.curBin).bin;
        else if(st==='sequential_arc')targetBin=k%Exploration.N_BINS;
        else targetBin=Math.floor(expSim.rng()*Exploration.N_BINS);
        expSim.curBin=targetBin;
        const noise=(expSim.rng()*2-1)*0.45;
        const rObs=expSim.trueContour[targetBin]+noise;
        const isFragile=expSim.shape.fragile_sectors.includes(targetBin);
        expSim.belief.observe(targetBin,rObs,{high_pressure_or_edge:isFragile});
        expSim.done+=1;
        const metrics=expSim.belief.evaluateAgainst(expSim.trueContour);
        const snap=expSim.belief.snapshot();
        expTrace.push({k:expSim.done,rmse:metrics.rmse_mm,std:metrics.mean_std_mm});
        expSnap={...snap,...metrics,touches_done:expSim.done,budget:expSim.budget,shape_zh:expSim.shape.short,true_contour_mm:expSim.trueContour,touches:expSim.belief.touches};
        t=expSim.done*25;
        q=isFragile?5.8:4.0;
        current=Lab.frame(cfg,t,q,{spot:isFragile});
        if(clip.length<320)clip.push(current);
        result=ctrl.step(current,t);
        incReport=incipient.step(current,result);
        history.push(value(result));if(history.length>160)history.shift();draw(rebuild);
      }
      return;
    }
    if(scene===25 && wmSim){
      const s=wmSim, sc=s.sc;
      if(s.stepIdx>=sc.steps){if(rebuild)draw(true);return;}
      const k=s.stepIdx, tMs=k*sc.dt_ms;
      const env=sc.profile(tMs/1000);
      const maxDelta=sc.max_rate_N_s*(sc.dt_ms/1000);
      const tgt=s.cmdQueue.shift();
      s.actualN=Math.max(s.actualN-maxDelta,Math.min(s.actualN+maxDelta,tgt));
      const peakKpa=env.alpha*s.actualN;
      const resN=env.mu*s.actualN-env.shear_N;
      if(resN<s.minReserve)s.minReserve=resN;
      if(peakKpa>sc.peak_limit_kPa+0.5)s.overpressure+=1;
      if(!s.dropped && resN<-0.02){s.dropped=true;s.dropTimeMs=tMs;}
      const pred=s.wm.observe({t_ms:tMs,normal_N:s.actualN,shear_N:env.shear_N,mu_safe:env.mu,peak_kPa:peakKpa,supported:false});
      let nextCmd=s.actualN;
      if(s.policy==='reactive_advisor'){
        const reqNow=(1.25*env.shear_N)/env.mu;
        if(reqNow>s.actualN+0.05)nextCmd=Math.min(sc.max_force_N,reqNow);
      } else {
        if(pred.status==='HORIZON_INFEASIBLE'){
          if(s.firstInfeasibleMs===null)s.firstInfeasibleMs=tMs;
          nextCmd=Math.min(s.actualN,pred.force_ceiling_N??s.actualN);
        } else if(pred.recommended_N!==null){
          nextCmd=pred.recommended_N;
        }
      }
      s.cmdQueue.push(nextCmd);
      s.stepIdx+=1;
      const done=s.stepIdx>=sc.steps;
      const passed=sc.expect_infeasible?(s.firstInfeasibleMs!==null && s.overpressure===0):(!s.dropped && s.overpressure===0);
      wmTrace.push({t_ms:tMs,reserve_N:resN,hold_min:pred.min_hold_reserve_N??resN});
      wmSnap={sc,policy:s.policy,pred,peak_kPa:peakKpa,min_reserve_N:s.minReserve,overpressure:s.overpressure,dropped:s.dropped,drop_time_ms:s.dropTimeMs,first_infeasible_ms:s.firstInfeasibleMs,done,passed};
      t=tMs;q=Math.max(0.5,Math.min(14,s.actualN));
      cfg.mu=env.mu;cfg.load_N=env.shear_N*2;
      current=Lab.frame(cfg,t,q,{spot:sc.expect_infeasible});
      current.load_N=env.shear_N*2;
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===26 && xferSim){
      const s=xferSim;
      const tMs=s.stepIdx*25;
      const trueN=4.2+0.4*Math.sin(s.stepIdx*0.12);
      const copX=1.8*Math.cos(s.stepIdx*0.09), copY=-1.2*Math.sin(s.stepIdx*0.09);
      const synth=Transfer.synthesizePhysicalLoad(s.sensorId,{true_normal_N:trueN,cop_x_mm:copX,cop_y_mm:copY});
      const rawN=Transfer.padSummary(synth.loaded_pad).normal_N;
      let padIn=synth.loaded_pad, status='UNCOMPENSATED', gainFactor=1.0, maxBase=0;
      if(s.recalOn){
        const comp=s.recal.apply(synth.loaded_pad);
        padIn=comp.pad;status=comp.status;gainFactor=comp.gain_factor;maxBase=comp.max_baseline_Pa;
      }
      const proj=Transfer.projectPadToCanonical(padIn,{rows:12,cols:12,pitch_mm:2.5});
      const errN=Math.abs(proj.canonical_normal_N-trueN);
      xferSnap={arch:synth.archetype,raw_pad:synth.loaded_pad,raw_N:rawN,true_N:trueN,proj,status,gain_factor:gainFactor,max_baseline_Pa:maxBase,recal_on:s.recalOn,force_err_N:errN};
      s.stepIdx+=1;
      t=tMs;q=proj.canonical_normal_N;
      const shearSide=trueN*0.35;
      current={t_ms:t,phase:'free',slip:false,load_N:shearSide*2,pads:[
        {...proj.pad,id:'L',shear_N:[0,shearSide]},
        {...proj.pad,id:'R',shear_N:[0,shearSide]}
      ]};
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    if(scene===27 && lcSim){
      const s=lcSim, tl=s.ep.timeline;
      const idx=Math.min(tl.length-1,s.idx);
      const pt=tl[idx];
      lcSnap={ep:s.ep,sc:s.sc,idx,point:pt};
      if(s.idx<tl.length-1)s.idx+=1;
      s.clockMs+=25;
      t=s.clockMs;
      const padN=Math.max(0.5,pt.normal_total_N*0.5);
      q=padN;
      const sh=Math.max(0,pt.shear_z_N)*0.5;
      current=Lab.frame({...cfg,load_N:Math.max(0.2,Math.abs(pt.shear_z_N))},t,padN,{supported:pt.can_release||pt.phase==='TABLE_CONTACT'||pt.phase==='UNLOAD_VERIFY'||pt.phase==='SAFE_RELEASE'});
      current.pads.forEach(p=>{p.shear_N=[0,sh];});
      if(clip.length<320)clip.push(current);
      result=ctrl.step(current,t);
      incReport=incipient.step(current,result);
      history.push(value(result));if(history.length>160)history.shift();draw(rebuild);return;
    }
    current=Lab.frame(cfg,t,q,{spot:scene===2,normalOnly:scene===4,supported:scene===5,
      slip:scene===6,pour:scene===7,drift:scene===8,peel:scene===10});
    if(scene===12 && $('tendonSpot').checked){
      const mid=current.pads.find(p=>p.id==='I_mid') || current.pads[1];
      if(mid){
        const rMid=mid.p_Pa.length>>1, cMid=mid.p_Pa[0].length>>1;
        const orig=mid.p_Pa.flat().reduce((s,v)=>s+v,0);
        const target=104000;
        const rest=orig-mid.p_Pa[rMid][cMid];
        if(rest>1e-3 && orig>target){
          const sc=(orig-target)/rest;
          mid.p_Pa=mid.p_Pa.map((row,r)=>row.map((v,c)=>r===rMid&&c===cMid?target:v*sc));
        }
      }
    }
    if(clip.length<320)clip.push(current);
    result=ctrl.step(current,t);
    incReport=incipient.step(current,result);
    history.push(value(result));if(history.length>160)history.shift();draw(rebuild);
  }
  function play(on){playing=on;txt('play',on?'暂停':'播放');}
  function mode(){
    $('parameters').hidden=!!data;$('replay').hidden=!data;
    txt('source',data?'文件回放 · 本地运行':'合成信号 · 本地运行');
    document.querySelectorAll('[data-scene]').forEach(b=>b.setAttribute('aria-pressed',String(!data&&Number(b.dataset.scene)===scene)));
  }
  function init(){
    data=rows=capture=null;history=[];clip=[];t=0;q=Number($('q').value);$('warning').hidden=true;
    incipient.reset();incReport=null;sandbox=null;physSnap=null;
    compAnalyzer=null;compReport=null;compGT=null;compTrace=[];compDepth=0.2;
    pivotSim=null;pivotSnap=null;texSpec=null;gaitSnap=null;bimanSim=null;bimanSnap=null;healthSnap=null;vtSim=null;vtSnap=null;vtTrace=[];asmSim=null;asmSnap=null;asmTrace=[];estSim=null;estSnap=null;estTrace=[];cableSim=null;cableSnap=null;cableTrace=[];shieldSim=null;shieldSnap=null;shieldTrace=[];thermSim=null;thermSnap=null;thermTrace=[];thermShieldOut=null;expSim=null;expSnap=null;expTrace=[];wmSim=null;wmSnap=null;wmTrace=[];wmRefTrace=[];xferSim=null;xferSnap=null;lcSim=null;lcSnap=null;
    $('handControls').hidden=scene!==12;
    $('physicsControls').hidden=scene!==13;
    $('complianceControls').hidden=scene!==14;
    $('manipControls').hidden=scene!==15;
    $('bimanControls').hidden=scene!==16;
    $('healthControls').hidden=scene!==17;
    $('vtControls').hidden=scene!==18;
    $('asmControls').hidden=scene!==19;
    $('estControls').hidden=scene!==20;
    $('cableControls').hidden=scene!==21;
    $('shieldControls').hidden=scene!==22;
    $('thermalControls').hidden=scene!==23;
    $('exploreControls').hidden=scene!==24;
    $('wmControls').hidden=scene!==25;
    $('xferControls').hidden=scene!==26;
    $('lcControls').hidden=scene!==27;
    txt('massTitle',scene===7 || scene===13 ? '初始质量' : '杯子总质量');
    $('scenario').hidden=scene<7;
    txt('scenario',scene===7 ? '前 3 秒增加 1.5 N 载荷。打开虚拟反馈，对比输入值与需求曲线。' :
      scene===9 ? '拇指对向四指（分担比例 1 : 0.35 : 0.30 : 0.20 : 0.15），属于平行对向近似模型，不含一般三维力矩求解。' :
      scene===10 ? '左指核心粘着不动，外缘压力环持续向上剥离。观察下方「初滑候选监测」在整体滑动前捕捉核心-边缘差分运动。' :
      scene===11 ? '质心偏离接触中轴 30 mm：平面双指模型仍显示「保持（余量 +0.93 N）」，下方 3D 力旋量面板实时检出约 88.3 N·mm 倾覆力矩风险。' :
      scene===12 ? '切换主流灵巧手参考构型（因时 RH56 / Allegro+uSkin / 帕西尼 / Shadow / 宇树 Dex3），勾选「注入中节局压」可复现欠驱动食指肌腱冲突。' :
      scene===13 ? '闭环物理动力学沙盒：对比「无反馈定力（湿滑突变后滑脱）」与「Advisor + 初滑抢先补力（在宏观滑移前捕捉局部剥离并稳住杯体）」。' :
      scene===14 ? '柔顺物体防压溃实验：切换薄壁纸杯、熟透草莓、空蛋壳与金属罐，观察力-形变曲线上的屈曲失稳点，并对比有无防压溃停夹保护。' :
      scene===15 ? '手内灵巧操作与频谱纹理：在防滑下限与锁死上限之间实现受控重力旋转，并实时用零依赖 Hann-FFT 区分周期纹路、粗糙表面与高频微滑颤振。' :
      scene===16 ? '双手触觉交接状态机：接手方必须独立承担满载并连续通过驻留校验才允许交出方放手；若中途接手打滑或双臂拉扯，立即中止交接并锁死稳握，同时实时输出具身智能 VLA 触觉语义词元。' :
      scene===17 ? '触觉阵列健康自检与坏点修复：对比原始坏点/热零漂阵列与保守邻域修复估计场，观察 CoP 与法向力误差校正；当坏点超过 15% 时按 fail-closed 禁止修复。' :
      scene===18 ? '视触跨模态信息滤波：0.8–2.4 s 相机完全遮挡时，触觉权重平滑接管至 >98% 保持亚毫米跟踪；相机过期幻觉时触发马氏距离冲突告警并自动降权。' :
      scene===19 ? '工业精密轴孔插装：对比「盲推位置控制（斜入孔口触发几何楔紧自锁、轴向力飙升 >20 N）」与「触觉柔顺对准（检出倒角偏载与倾角力矩自动纠偏并轻柔到位）」。' :
      scene===20 ? '未知物体在线物理辨识：抓取未知肥皂湿滑玻璃/油膜金属/偏心水瓶时，1D 贝叶斯滤波融合静粘着下界与初滑剥离上界，实时收窄 P(μ) 并使用保守分位数 μ_safe ≤ μ₀ 自适应增力防止滑脱。' :
      scene===21 ? '柔性线缆（DLO）触觉随动：利用指腹压力场 2D 空间矩（PCA）实时提取线缆横向偏心与倾角，对比「触觉 PCA 随动（沿 S 弯居中布线并在打结/插头处安全急停）」与「盲拉直线（偏出指面脱线或过载拉伤）」。' :
      scene===22 ? '确定性触觉 CBF 安全护盾：在神经 VLA 策略发出空中误放（0.3 N）、过压尖峰（14.5 N）、剧烈抖动与无视屈曲/肌腱硬否决 4 类幻觉时，实时将输出投影回安全包络并强制执行 safe_N: null 停动。' :
      scene===23 ? '瞬态热触觉材质辨识与防烫：加热指腹（34°C）触碰不同热蓄积系数物体时，依据双体瞬态导热模型推断候选材质档位；无温差时诚实拒识，遇 72°C 热咖啡杯立即触发高温警报并联动 CBF 护盾硬否决。' :
      scene===24 ? '主动触觉探索与轮廓重建：无视觉环境下用环形高斯过程实时融合 12 次盲触采样，对比「GP 信息增益 NBV」与「随机/顺序扫描」的轮廓误差与不确定性收敛速度，自动避开马克杯把手并推荐安全对向抓握轴。' :
      scene===25 ? '短视界触觉预测世界模型（75 ms 执行时延）：滑动窗回归保守预测增载与摩擦衰减，结合 Smith Predictor 在途指令管线向后推演 200 ms 扇形风险带，提前抢先补力防止掉落与过压；尖点冲突时严格 fail-closed 输出 null。' :
      scene===26 ? '跨传感器物理域迁移与在线再标定：通过精确 2D 面积重叠盒积分将任意异构触觉阵列（16×24 光学 / 4×4 uSkin / 老化漂移 FSR / 增益偏差皮肤）投影至统一 12×12 @ 2.5 mm 规范网格（法向力守恒误差 < 1e-9 N），取消勾选再标定可直观对比朴素迁移偏差。' :
      scene===27 ? '全周期取放接触相态状态机与防空中误放安全互锁：覆盖 APPROACH → UNILATERAL_CONTACT → TOUCHDOWN → LOAD_RAMP → LIFT_HOLD → PLACE_DESCENT → TABLE_CONTACT → UNLOAD_VERIFY → SAFE_RELEASE；桌面偏差 ±10 mm 或 VLA 幻觉发出空中释放时严格拦截（can_release=false），仅在连续确认桌面卸载驻留后才放行。' :
      '左指接触中心下移，同时承受侧向力。持续漂移且利用率高时，锁定建议直到重置本组。');
    if(scene===27){
      const scId=$('lcScenario').value, ctrlId=$('lcController').value;
      const sc=Lifecycle.LIFECYCLE_SCENARIOS.find(s=>s.id===scId);
      const ep=Lifecycle.runLifecycleEpisode(scId,ctrlId);
      lcSim={sc,ep,idx:0,clockMs:0};
      cfg={model:'pinch',load_N:sc.mass_N,mu:sc.mu_true,factor:1.45,limit_N:10,limit_Pa:sc.peak_limit_kPa*1000,rate_N_s:6};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===26){
      const sensorId=$('xferSensor').value, recalOn=$('xferRecal').checked;
      const recal=new Transfer.OnlineRecalibrator();
      const s0=Transfer.synthesizePhysicalLoad(sensorId,{true_normal_N:3.0,cop_x_mm:0,cop_y_mm:0});
      recal.observeUnloaded(s0.unloaded_pad);
      recal.observeReferenceLoad(s0.loaded_pad,3.0);
      xferSim={sensorId,recalOn,recal,stepIdx:0};
      cfg={model:'pinch',load_N:2.94,mu:0.60,factor:1.4,limit_N:10,limit_Pa:140000,rate_N_s:4};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===25){
      const scId=$('wmScenario').value, pol=$('wmPolicy').value;
      const sc=WorldModel.SCENARIOS[scId];
      const delaySteps=Math.max(0,Math.round(sc.latency_ms/sc.dt_ms));
      wmRefTrace=WorldModel.runScenarioEpisode(scId,'reactive_advisor').trace;
      wmSim={
        sc,policy:pol,stepIdx:0,actualN:sc.init_N,minReserve:Infinity,overpressure:0,dropped:false,dropTimeMs:null,firstInfeasibleMs:null,
        cmdQueue:new Array(delaySteps+1).fill(sc.init_N),
        wm:new WorldModel.TactileWorldModel({dt_ms:sc.dt_ms,horizon_steps:8,window_size:6,latency_ms:sc.latency_ms,safety_factor:1.25,max_force_N:sc.max_force_N,peak_limit_kPa:sc.peak_limit_kPa,max_rate_N_s:sc.max_rate_N_s})
      };
      cfg={model:'pinch',load_N:sc.init_T*2,mu:sc.init_mu,factor:1.25,limit_N:sc.max_force_N,limit_Pa:sc.peak_limit_kPa*1000,rate_N_s:sc.max_rate_N_s};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===24){
      const shId=$('exploreShape').value;
      const shape=Exploration.getShape(shId);
      const makeRng=seed=>{let a=(seed+0x6D2B79F5)>>>0;return()=>{a=(a+0x6D2B79F5)>>>0;let u=Math.imul(a^(a>>>15),1|a);u^=u+Math.imul(u^(u>>>7),61|u);return((u^(u>>>14))>>>0)/4294967296;};};
      expSim={shape,strategy:$('exploreStrategy').value,trueContour:Exploration.sampleTrueContour(shId),belief:new Exploration.TactileShapeBelief(),rng:makeRng(2026),curBin:0,done:0,budget:12,ticks:0};
      cfg={model:'pinch',load_N:2.943,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===23){
      thermSim=new Thermal.ThermalContactSimulator({scenario:$('thermalScenario').value});
      cfg={model:'pinch',load_N:2.943,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===22){
      shieldSim={mode:$('shieldMode').value,i:0,curN:4.2,drops:0,overpressure:0,slew_violations:0,veto_violations:0,total_violations:0,shield:new Shield.TactileSafetyShield({limit_N:8.0,limit_Pa:120000,rate_N_s:8.0})};
      cfg={model:'pinch',load_N:2.943,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:8};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===21){
      cableSim=new Cable.CableFollowSimulator({scenario:$('cableScenario').value,mode:$('cableMode').value});
      cfg={model:'observe',limit_N:8,limit_Pa:120000};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===20){
      estSim=new Estimator.UnknownObjectSimulator({archetype:$('estObject').value,mode:$('estMode').value});
      const arch=Estimator.getArchetype($('estObject').value);
      cfg={model:'pinch',load_N:(arch?.true_mass_kg??0.26)*9.81,mu:0.50,factor:1.45,limit_N:18,limit_Pa:140000,rate_N_s:8};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===19){
      asmSim=new Assembly.InsertionSimulator({mode:$('asmMode').value});
      cfg={model:'pinch',load_N:Number($('mass').value)*9.81/1000,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===18){
      vtSim=new VisuoTactile.OcclusionSimulator({mode:$('vtMode').value});
      cfg={model:'pinch',load_N:Number($('mass').value)*9.81/1000,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===16){
      const totalLoad=Number($('mass').value)*9.81/1000;
      bimanSim=new Bimanual.HandoverSimulator({mode:$('bimanMode').value,total_load_N:totalLoad});
      cfg={model:'pinch',load_N:totalLoad,mu:0.55,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===15){
      const mKg=Number($('mass').value)/1000;
      pivotSim=new Manipulation.PivotSimulator({mode:$('pivotMode').value,mass_kg:mKg,theta_init_deg:68,target_deg:20});
      const shCfg=Hand.buildConfig('shadow_5f',{load_N:mKg*9.81,mu:0.60});
      const shFrame=Lab.frame(shCfg,0,5.2);
      gaitSnap=Manipulation.planFingerGait('shadow_5f',shFrame,new Grip.Advisor(shCfg).step(shFrame,0),{mu:0.60,load_N:mKg*9.81});
      cfg={model:'pinch',load_N:mKg*9.81,mu:0.50,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
      ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);return;
    }
    if(scene===14){
      const objId=$('compObject').value;
      compDepth=objId==='eggshell'||objId==='aluminum_can'?0.15:0.35;
      cfg={model:'pinch',load_N:Number($('mass').value)*9.81/1000,mu:0.55,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
      ctrl=new Grip.Advisor(cfg);
      compAnalyzer=new Compliance.ComplianceAnalyzer({base_limit_Pa:120000,base_limit_N:8});
      mode();renderFrame(true);return;
    }
    if(scene===13){
      const wet=$('physWet').checked, slosh=$('physSlosh').checked;
      sandbox=new Physics.Sandbox({
        mode:$('physMode').value,
        mass_kg:Number($('mass').value)/1000,
        initial_N:3.8,
        mu_s_init:0.55,
        mu_s_after:wet?0.30:0.55,
        mu_drop_at_ms:800,
        mu_drop_span_ms:600,
        advisor_mu:0.48,
        pour_rate_kg_s:slosh?0.03:0,
        slosh_accel_m_s2:slosh?0.9:0,
        com_offset_mm:Number($('com').value)
      });
      cfg=sandbox.advisorCfg;ctrl=sandbox.advisor;mode();renderFrame(true);return;
    }
    cfg=scene===12
      ? Hand.buildConfig($('handProfile').value,{load_N:Number($('mass').value)*9.81/1000,mu:Number($('mu').value)})
      : {model:scene===3?'tripod':scene===9?'multifinger':'pinch',load_N:Number($('mass').value)*9.81/1000,mu:Number($('mu').value),
        factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
    if(scene===9){
      cfg.fingers=[{id:'T',side:'a',share:1},{id:'I',side:'b',share:0.35},{id:'M',side:'b',share:0.3},
        {id:'R',side:'b',share:0.2},{id:'P',side:'b',share:0.15}];
      cfg.contacts={T:{},I:{limit_N:4},M:{limit_N:4},R:{limit_N:3},P:{limit_N:2.2}};
    }
    if(scene===8)cfg.motion_guard={speed_mm_s:10,dwell_ms:75,utilization:0.8};
    ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);
  }
  function preset(i){
    scene=i;$('mu').value=i===1?0.4:i===8?0.44:i===9||i===10?0.45:i===12||i===13?0.48:i===14||i===16?0.55:i===15?0.5:0.6;$('mass').value=i===14?180:i===15?250:300;$('q').value=i===5?5:i===13?3.8:4;
    $('com').value=i===11?30:0;
    $('tendonSpot').checked=i===12;
    $('loop').checked=false;init();play(true);
  }
  function show(i,rebuild=false){
    index=i;current=data.frames[i];result=rows[i];
    incipient.reset();
    for(let k=Math.max(0,i-3);k<=i;k++)incReport=incipient.step(data.frames[k],rows[k]);
    history=rows.slice(Math.max(0,i-159),i+1).map(value);draw(rebuild);
  }
  $('scenes').onclick=e=>{if(e.target.dataset.scene!==undefined)preset(Number(e.target.dataset.scene));};
  if($('sceneGroups'))$('sceneGroups').onclick=e=>{
    const grp=e.target.dataset.group;
    if(!grp)return;
    document.querySelectorAll('#sceneGroups button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.group===grp)));
    document.querySelectorAll('#scenes button').forEach(b=>{b.hidden=grp!=='all' && b.dataset.grp!==grp;});
  };
  for(const id of ['mass','mu','q'])$(id).oninput=init;
  $('handProfile').onchange=init;
  $('tendonSpot').onchange=init;
  $('physMode').onchange=init;
  $('physWet').onchange=init;
  $('physSlosh').onchange=init;
  $('compObject').onchange=()=>{
    const defaults={paper_cup:180,strawberry:40,eggshell:55,aluminum_can:350};
    if(scene===14 && defaults[$('compObject').value])$('mass').value=defaults[$('compObject').value];
    init();
  };
  $('compGuard').onchange=init;
  $('compEncoder').onchange=init;
  $('pivotMode').onchange=init;
  $('texKind').onchange=init;
  $('bimanMode').onchange=init;
  $('healthFaultMode').onchange=init;
  $('vtMode').onchange=init;
  $('asmMode').onchange=init;
  $('estObject').onchange=init;
  $('estMode').onchange=init;
  $('cableScenario').onchange=init;
  $('cableMode').onchange=init;
  $('shieldMode').onchange=init;
  $('thermalScenario').onchange=init;
  $('exploreShape').onchange=init;
  $('exploreStrategy').onchange=init;
  $('wmScenario').onchange=init;
  $('wmPolicy').onchange=init;
  $('xferSensor').onchange=init;
  $('xferRecal').onchange=init;
  $('lcScenario').onchange=init;
  $('lcController').onchange=init;
  $('com').oninput=()=>{if(scene===13&&sandbox){sandbox.cfg.com_offset_mm=Number($('com').value);}if(current)draw(false);};
  $('mode3d').onclick=()=>{
    view3d=!view3d;$('mode3d').setAttribute('aria-pressed',String(view3d));
    txt('mode3d',view3d?'返回 2D 热力图':'2.5D 立体地形');
    if(current){current.pads.forEach(paint);inspect();}
  };
  $('audio').onclick=()=>{
    audioOn=!audioOn;$('audio').setAttribute('aria-pressed',String(audioOn));
    txt('audio',audioOn?'提示音：开':'提示音：关');
    if(audioOn && !audioCtx && typeof AudioContext!=='undefined'){
      try {audioCtx=new AudioContext();} catch {audioCtx=null;}
    }
    if(audioOn && audioCtx?.state==='suspended')audioCtx.resume().catch(()=>{});
  };
  $('loop').onchange=()=>{$('q').disabled=$('loop').checked;if($('loop').checked)play(true);};
  $('play').onclick=()=>{if(data&&!playing&&index===rows.length-1)show(0);play(!playing);};
  $('reset').onclick=()=>{if(data){play(false);show(0);}else preset(scene);};
  $('exit').onclick=()=>preset(0);
  $('event').onclick=()=>{if(data && firstBlock>=0){play(false);show(firstBlock);}};
  $('scrub').oninput=()=>{play(false);show(Number($('scrub').value));};
  $('replayTrack').onpointerdown=e=>{
    if(!data || !rows?.length)return;
    const rect=$('replayTrack').getBoundingClientRect();
    const idx=Math.max(0,Math.min(rows.length-1,Math.floor(((e.clientX-rect.left)/rect.width)*rows.length)));
    play(false);show(idx);
  };
  $('open').onclick=()=>$('file').click();
  $('file').onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    e.target.value='';play(false);
    try {
      if(file.size>10*1024*1024)throw new Error('文件超过 10 MiB');
      const parsed=Lab.parse(await file.text());
      const {recording:record,results}=Lab.open(parsed);
      capture=parsed.capture??null;
      firstBlock=results.findIndex(r=>r.state==='BLOCK');$('event').disabled=firstBlock<0;
      data=record;cfg=data.config;rows=results;$('scrub').max=rows.length-1;
      $('warning').hidden=true;mode();show(0,true);
    } catch(err){txt('warning','无法加载，已暂停：'+err.message);$('warning').hidden=false;}
  };
  function download(frames,name){
    const blob=new Blob([JSON.stringify({version:1,config:cfg,frames})],{type:'application/json'});
    if(blob.size>10*1024*1024){txt('warning','标准化记录超过 10 MiB，请先拆分原文件。');$('warning').hidden=false;return;}
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);
    link.download=`tactile-${name}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1200);
  }
  $('save').onclick=()=>download([current],'frame');
  $('segment').onclick=()=>download(data ? data.frames : clip,'segment');
  window.addEventListener('resize',chart);
  preset(0);
  setInterval(()=>{
    if(!playing)return;
    if(data){if(index+1<rows.length)show(index+1);else play(false);return;}
    if(scene===13 || scene===14 || scene===15 || scene===16 || scene===18 || scene===19 || scene===20 || scene===21 || scene===22 || scene===23 || scene===24 || scene===25 || scene===26 || scene===27){renderFrame(false);return;}
    if($('loop').checked && result.next_N)q=result.next_N[0];
    t+=25;renderFrame(false);
  },25);
})();
