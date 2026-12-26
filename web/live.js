'use strict';
// A client lease can only get shorter until a new sample arrives. Server wall
// time is an extra local transport guard, never the sensor clock.
class Receiver {
  constructor(){this.connected=false;this.deadline=-Infinity;this.sample=null;this.retired=[];}
  disconnect(){this.connected=false;this.deadline=-Infinity;}
  receive(s,now,wall){
    const old=this.sample, same=old && old.instance===s.instance;
    if(this.retired.includes(s.instance))return;
    if(old && !same){
      this.retired.push(old.instance);
      if(this.retired.length>16)this.retired.shift();
    }
    if(same && (s.session<old.session || s.session===old.session && s.count<old.count))return;
    const fresh=!same || s.session!==old.session || s.count!==old.count;
    const dt=wall-s.sent_ms;
    const age=Number.isFinite(s.age_ms) && s.age_ms>=0 && dt>=0 ? s.age_ms+dt : Infinity;
    const until=s.health==='LIVE'?now+s.timeout_ms-age:-Infinity;
    this.deadline=fresh?until:Math.min(this.deadline,until);
    if(fresh || s.health!=='LIVE')this.sample=s;
    this.connected=true;this.arrival=now;
  }
  inspect(now,paused=false){
    const s=this.sample;
    const linked=this.connected && now-this.arrival<1600;
    const valid=linked && s.health==='LIVE' && now<=this.deadline;
    const health=!linked?'DISCONNECTED':s.health==='LIVE' && !valid?'STALE':s.health;
    const eligible=valid && !paused && s.clock==='monotonic' &&
      ['HOLD','TRIM','RAISE'].includes(s.result?.state);
    const advice=eligible ? s.result.next_N??null : null;
    return {sample:s,health,advice,valid,age:s?.age_ms==null?null:
      (Number.isFinite(this.deadline)?Math.max(0,s.timeout_ms+now-this.deadline):s.age_ms+now-this.arrival)};
  }
}
const why={SILENCE:'采样已中断',NO_SAMPLE:'未收到首帧',SOURCE_END:'已结束，画面仅供回看',
  SYNC:'触面时钟不同步',SEQUENCE:'序号重复或倒退',TIME:'时间不可信或帧过期',GAP:'时间间隔异常',
  SENSOR:'传感器状态异常',SATURATED:'读数已饱和',BLOCK:'已拦截',CONE:'摩擦余量不足',
  INFEASIBLE:'需求超出限制',LIMIT:'达到力或压力上限',SLIP:'外部滑移报警',LOAD:'载荷不一致',
  MOTION_RISK:'接触持续漂移，已锁定建议。不能据此判定滑移。',RISK_LATCH:'漂移风险未解除，请结束实验后核验',
  HEADER:'建立新会话',MISSING_SEQUENCE:'检测到序号缺口',HISTORY_BOUNDARY:'录制已分段',
  NO_MODEL_OR_SHEAR:'未启用模型或缺少剪切读数',JSON:'数据行解析失败'};
function describeEventLocation(s,e){
  const base=why[e.reason]??e.reason;
  const detail=e.reason==='MISSING_SEQUENCE' && Number.isSafeInteger(e.seq) && Number.isSafeInteger(e.missing)
    ? `${base}（源序号 ${e.seq}，缺失 ${e.missing} 帧）` : base;
  if(!Number.isSafeInteger(e.frame_no) || e.frame_no<1){
    return {locatable:false,in_previous:false,reason:'NO_FRAME',
      badge:`#${e.session} · 尚无帧`,detail,hint:'当前录制无对应帧，不可定位'};
  }
  const badge=`#${e.session} · 第 ${e.frame_no} 帧`;
  const start=Number.isSafeInteger(s?.first_frame_no) && s.first_frame_no>=1 ? s.first_frame_no : null;
  if(s && e.session===s.session && s.recorded>0 && start!==null && e.frame_no>=start && e.frame_no<start+s.recorded){
    const clip_frame_no=e.frame_no-start+1;
    return {locatable:true,in_previous:false,clip_frame_no,badge,detail,
      hint:start>1?`当前片段第 ${clip_frame_no} 帧`:''};
  }
  const prev=s?.previous_range;
  const inPrev=!!(prev && e.session===prev.session && e.frame_no>=prev.first_frame_no && e.frame_no<=prev.last_frame_no);
  const diffSession=!!(s && e.session!==s.session);
  if(inPrev){
    return {locatable:false,in_previous:true,reason:diffSession?'SESSION_MISMATCH':'OUT_OF_RANGE',
      badge,detail,hint:'已转入上一段，当前录制不可定位'};
  }
  return {locatable:false,in_previous:false,reason:diffSession?'SESSION_MISMATCH':'OUT_OF_RANGE',
    badge,detail,hint:diffSession?'非当前会话，当前录制不可定位':'当前录制不含此帧，不可定位'};
}
if(typeof module!=='undefined')module.exports={Receiver,describeEventLocation};

if(typeof document!=='undefined'){
  const $=id=>document.getElementById(id);
  function text(el,value){
    const node=typeof el==='string'?$(el):el;
    if(node.textContent!==String(value))node.textContent=value;
  }
  function element(tag,parent,value){
    const el=document.createElement(tag);parent.append(el);
    if(value!==undefined)text(el,value);return el;
  }
  const fmt=(x,k=2)=>Number.isFinite(x)?x.toFixed(k):'—';
  const status={LIVE:'接收正常',WAIT:'等待采样',STALE:'数据过期',FAULT:'输入异常',EOF:'数据源结束',DISCONNECTED:'服务已断开'};
  const state={RAISE:'建议补力',HOLD:'保持',TRIM:'有支撑减力',OBSERVE:'只观察',BLOCK:'不建议调整'};
  const scenes={tour:'动态载荷与停流演练',pour:'动态载荷',pressure:'仅法向',drift:'接触漂移',fault:'故障注入',dexterous:'五指灵巧手',inspire:'因时 RH56 灵巧手'};
  const taxLabels={POWER_PALM_ENVELOPING:'全掌包络',MULTI_FINGER_PRECISION:'多指精抓',TRIPOD:'三指精抓',PRECISION_PINCH:'双指捏持',SINGLE_TOUCH:'单点接触',NO_CONTACT:'无接触'};
  const wLabels={BALANCED:'3D 平衡',SUPPORTED:'有支撑',OBSERVE:'仅观察',MARGINAL:'逼近内接锥',FORCE_IMBALANCE:'合力失衡',TIPPING_RISK:'倾覆风险',SLIP_RISK:'超出摩擦锥'};
  const iLabels={STABLE:'稳定接触',PRE_SLIP_CANDIDATE:'初滑候选（剥离）',MIGRATING:'核心持续漂移'};
  const cLabels={INSUFFICIENT_DATA:'采样中',STIFF_ELASTIC:'刚性弹性',SOFT_COMPLIANT:'高柔顺物体',THIN_SHELL_OR_BRITTLE:'薄壳/高峰压',YIELD_OR_BUCKLING_CANDIDATE:'⚠ 屈曲/压溃前兆'};
  const hlLabels={HEALTHY:'健康',REPAIRABLE_WITH_WARNINGS:'局部坏点告警',DEGRADED_OBSERVE_ONLY:'⚠ 阵列严重损坏'};
  const wmLabels={SAFE:'200ms 安全',PREDICTIVE_SLIP_IMMINENT:'提前预警 · 需补力',PREDICTIVE_OVERPRESSURE:'逼近峰压上限',HORIZON_INFEASIBLE:'⚠ 视界不可行',FAULT:'时序异常'};
  const conn=new Receiver(),stream=new EventSource('/events');
  let paused=false,lastKey='',identity='',drawn=0,rows=[],trace=[],lastLog='',selected;
  let view3d=false,yaw=-0.62,pitch=0.72,drag=null,audioOn=false,audioCtx=null,lastBeep=0;
  function sonify(valid,r,w,inc){
    if(!audioOn || !audioCtx || !valid || !r)return;
    const tNow=performance.now();if(tNow-lastBeep<280)return;
    const maxU=Math.max(0,...r.pads.map(p=>Number.isFinite(p.utilization)?p.utilization:0));
    const urgent=r.state==='BLOCK' || w?.status==='TIPPING_RISK' || w?.status==='SLIP_RISK' || (inc && inc.stage!=='STABLE');
    if(!urgent && maxU<0.75)return;
    lastBeep=tNow;
    try {
      const t0=audioCtx.currentTime;
      const tone=(f,st,d,g,type='sine')=>{
        const o=audioCtx.createOscillator(), gn=audioCtx.createGain();
        o.type=type;o.frequency.setValueAtTime(f,st);
        gn.gain.setValueAtTime(0.0001,st);gn.gain.exponentialRampToValueAtTime(g,st+0.015);
        gn.gain.exponentialRampToValueAtTime(0.0001,st+d);o.connect(gn);gn.connect(audioCtx.destination);
        o.start(st);o.stop(st+d+0.01);
      };
      if(urgent){tone(620,t0,0.08,0.05,'triangle');tone(460,t0+0.09,0.1,0.05,'triangle');}
      else tone(220+320*Math.min(1,(maxU-0.75)/0.25),t0,0.07,0.03,'sine');
    } catch { /* audio unavailable */ }
  }
  const palette=['#e8f2ef','#aaddcd','#4fb3a6','#148086','#124c67','#10203e'];
  const gradient=Array.from({length:256},(_,k)=>{
    const n=5*k/255,i=Math.min(4,Math.floor(n));
    const rgb=[1,3,5].map(start=>{
      const v=c=>parseInt(c.slice(start,start+2),16);
      return Math.round((1-n+i)*v(palette[i])+(n-i)*v(palette[i+1]));
    });return `rgb(${rgb.join(',')})`;
  });
  const key=$('key').getContext('2d');
  gradient.forEach((c,i)=>{key.fillStyle=c;key.fillRect(i*240/256,0,2,10);});
  function layout(f){
    $('maps').replaceChildren();$('fingers').replaceChildren();
    rows=f.pads.map((pad,i)=>{
      const fig=element('figure',$('maps')),h=pad.p_Pa.length,w=pad.p_Pa[0].length;
      const cell=Math.max(2,Math.min(44,Math.floor(540/Math.max(w,h))));
      element('figcaption',fig,`${pad.id}　/　${w} × ${h}`);
      const cv=element('canvas',fig);cv.width=w*cell;cv.height=h*cell;
      cv.setAttribute('aria-label',pad.id+' 压力分布');
      const label=element('p',fig),item=element('article',$('fingers'));
      element('strong',item,pad.id);const dl=element('dl',item);
      const out=['法向 N','剪切 N','余量 N','利用率','峰压 kPa','面积 mm²','漂移 mm/s','扭矩 N·mm'].map(t=>{
        const wrap=element('div',dl);element('dt',wrap,t);return element('dd',wrap);
      });
      cv.onpointerdown=ev=>{
        if(view3d){drag={x:ev.clientX,y:ev.clientY,yaw,pitch};cv.setPointerCapture?.(ev.pointerId);return;}
        const rect=cv.getBoundingClientRect();
        const x=Math.floor(w*(ev.clientX-rect.left)/rect.width),y=Math.floor(h*(ev.clientY-rect.top)/rect.height);
        if(x>=0&&x<w&&y>=0&&y<h){selected={i,x,y};point();}
      };
      cv.onpointermove=ev=>{
        if(view3d){
          if(!drag)return;
          yaw=drag.yaw+(ev.clientX-drag.x)*0.012;
          pitch=Math.max(0.35,Math.min(1.25,drag.pitch+(ev.clientY-drag.y)*0.01));
          rows.forEach((rw,idx)=>{if(rw.input)paint(rw.input,idx,rw.info);});return;
        }
        const rect=cv.getBoundingClientRect();
        const x=Math.floor(w*(ev.clientX-rect.left)/rect.width),y=Math.floor(h*(ev.clientY-rect.top)/rect.height);
        if(x>=0&&x<w&&y>=0&&y<h){selected={i,x,y};point();}
      };
      cv.onpointerup=cv.onpointercancel=()=>{drag=null;};
      return {cv,ctx:cv.getContext('2d'),cell,label,out};
    });
  }
  function point(){
    if(view3d){text('point','2.5D 实时地形：按住压力图拖动可旋转观测视角；高度代表压强（0–100+ kPa）。');return;}
    if(!selected)return;
    const {i,x,y}=selected,pad=rows[i]?.input;
    if(pad)text('point',`${pad.id} [${y}, ${x}]　${fmt(pad.p_Pa[y][x]/1000)} kPa　·　${pad.pitch_mm} mm 格距`);
  }
  function paint3D(pad,i,info){
    const row=rows[i];row.input=pad;row.info=info;
    const {cv,ctx,label,out}=row;
    const W=cv.width,H=cv.height,rowsN=pad.p_Pa.length,colsN=pad.p_Pa[0].length;
    ctx.fillStyle='#f4f7f5';ctx.fillRect(0,0,W,H);
    const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
    const span=Math.max(rowsN,colsN),scale=Math.min(W,H)*0.94/span,zScale=Math.min(W,H)*0.52;
    const ox=W*0.5,oy=H*0.64;
    const proj=(gx,gy,gz)=>{
      const x=gx-(colsN-1)/2,y=gy-(rowsN-1)/2;
      const rx=x*cy-y*sy,ry=x*sy+y*cy;
      return [ox+rx*scale,oy+ry*scale*sp-gz*zScale*cp,ry];
    };
    const hVal=v=>Math.min(1.25,Math.max(0,v/100000));
    const corners=[proj(0,0,0),proj(colsN-1,0,0),proj(colsN-1,rowsN-1,0),proj(0,rowsN-1,0)];
    ctx.beginPath();corners.forEach((pt,idx)=>idx?ctx.lineTo(pt[0],pt[1]):ctx.moveTo(pt[0],pt[1]));
    ctx.closePath();ctx.fillStyle='#e5ece9';ctx.fill();ctx.strokeStyle='#adc0bc';ctx.lineWidth=1.5;ctx.stroke();
    const quads=[];
    for(let r=0;r<rowsN-1;r++)for(let c=0;c<colsN-1;c++){
      const v00=pad.p_Pa[r][c],v10=pad.p_Pa[r][c+1],v11=pad.p_Pa[r+1][c+1],v01=pad.p_Pa[r+1][c];
      const q0=proj(c,r,hVal(v00)),q1=proj(c+1,r,hVal(v10)),q2=proj(c+1,r+1,hVal(v11)),q3=proj(c,r+1,hVal(v01));
      quads.push({depth:(q0[2]+q1[2]+q2[2]+q3[2])/4,v:(v00+v10+v11+v01)/4,q:[q0,q1,q2,q3]});
    }
    quads.sort((a,b)=>a.depth-b.depth);
    for(const cell of quads){
      ctx.beginPath();ctx.moveTo(cell.q[0][0],cell.q[0][1]);ctx.lineTo(cell.q[1][0],cell.q[1][1]);
      ctx.lineTo(cell.q[2][0],cell.q[2][1]);ctx.lineTo(cell.q[3][0],cell.q[3][1]);ctx.closePath();
      ctx.fillStyle=gradient[Math.min(255,Math.round(cell.v*255/100000))];ctx.fill();
      ctx.strokeStyle=cell.v>4000?'rgba(16,46,56,0.22)':'rgba(140,165,160,0.18)';ctx.lineWidth=0.75;ctx.stroke();
    }
    if(info?.cop_mm){
      const gx=info.cop_mm[0]/pad.pitch_mm-0.5,gy=info.cop_mm[1]/pad.pitch_mm-0.5;
      const base=proj(gx,gy,0),top=proj(gx,gy,hVal(info.peak_Pa)+0.18);
      ctx.beginPath();ctx.moveTo(base[0],base[1]);ctx.lineTo(top[0],top[1]);
      ctx.strokeStyle='#ec7132';ctx.lineWidth=2.2;ctx.stroke();
      ctx.beginPath();ctx.arc(top[0],top[1],5,0,Math.PI*2);
      ctx.fillStyle='#fff';ctx.fill();ctx.strokeStyle='#173333';ctx.lineWidth=2;ctx.stroke();
    }
    text(label,info?`${fmt(info.normal_N)} N　·　${fmt(info.peak_Pa/1000,1)} kPa`:'历史压力图');
    const p=info??{};
    [fmt(p.normal_N),fmt(p.tangent_N),fmt(p.reserve_N),Number.isFinite(p.utilization)?fmt(p.utilization*100,1)+'%':'—',
      fmt(p.peak_Pa/1000,1),fmt(p.area_mm2,1),fmt(p.cop_speed_mm_s,1),fmt(p.twist_Nmm)].forEach((v,k)=>text(out[k],v));
  }
  function paint(pad,i,info){
    if(view3d)return paint3D(pad,i,info);
    const row=rows[i];row.input=pad;row.info=info;
    const {cv,ctx,cell,label,out}=row;
    ctx.fillStyle='#f7f9f7';ctx.fillRect(0,0,cv.width,cv.height);
    const width=cell-(cell>=8?2:0);
    pad.p_Pa.forEach((r,y)=>r.forEach((p,x)=>{
      ctx.fillStyle=gradient[Math.min(255,Math.round(p*255/100000))];ctx.fillRect(x*cell,y*cell,width,width);
    }));
    if(info?.cop_mm){
      const [x,y]=info.cop_mm.map(v=>v*cell/pad.pitch_mm);
      const radius=Math.min(cv.width,cv.height)*0.039;
      ctx.save();ctx.translate(x,y);ctx.beginPath();ctx.arc(0,0,radius,0,2*Math.PI);
      ctx.moveTo(-radius*1.4,0);ctx.lineTo(radius*1.4,0);ctx.moveTo(0,-radius*1.4);ctx.lineTo(0,radius*1.4);
      ctx.strokeStyle='#173333';ctx.lineWidth=radius*.35;ctx.stroke();ctx.strokeStyle='#fff';ctx.lineWidth=radius*.19;ctx.stroke();
      if(info.tangent_N>0){
        ctx.rotate(Math.atan2(-info.shear_N[1],info.shear_N[0]));ctx.beginPath();
        ctx.moveTo(radius*1.7,0);ctx.lineTo(radius*4.4,0);ctx.moveTo(radius*3.6,-radius*.6);
        ctx.lineTo(radius*4.4,0);ctx.lineTo(radius*3.6,radius*.6);ctx.strokeStyle='#ec7132';ctx.lineWidth=radius*.29;ctx.stroke();
      }
      ctx.restore();
    }
    text(label,info?`${fmt(info.normal_N)} N　·　${fmt(info.peak_Pa/1000,1)} kPa`:'历史压力图');
    const p=info??{};
    [fmt(p.normal_N),fmt(p.tangent_N),fmt(p.reserve_N),Number.isFinite(p.utilization)?fmt(p.utilization*100,1)+'%':'—',
      fmt(p.peak_Pa/1000,1),fmt(p.area_mm2,1),fmt(p.cop_speed_mm_s,1),fmt(p.twist_Nmm)].forEach((v,k)=>text(out[k],v));
  }
  function plot(){
    const cv=$('chart'),g=cv.getContext('2d');
    cv.width=Math.max(200,cv.clientWidth*2);cv.height=250;g.scale(2,2);
    const w=cv.width/2,max=Math.max(1,Math.ceil(Math.max(...trace.flat().filter(Number.isFinite))*1.15));
    const y=v=>109-95*v/max;
    g.font='11px monospace';
    for(const v of [0,max/2,max]){
      g.fillStyle='#657b79';g.fillText(String(v),1,y(v)+4);g.fillStyle='#e9edeb';g.fillRect(35,y(v),w-36,1);
    }
    for(const col of [1,0]){
      g.strokeStyle=col?'#c05a2c':'#117369';g.lineWidth=2;g.setLineDash(col?[5,4]:[]);g.beginPath();
      let pen=false;
      trace.forEach((r,j)=>{
        if(!Number.isFinite(r[col])){pen=false;return;}
        const x=36+j*(w-40)/Math.max(1,trace.length-1);
        if(pen)g.lineTo(x,y(r[col]));else g.moveTo(x,y(r[col]));pen=true;
      });g.stroke();
    }
  }
  function drawLiveHand(handReport){
    const panel=$('liveHandPanel');
    if(!panel)return;
    if(!handReport){panel.hidden=true;return;}
    panel.hidden=false;
    text('lhTaxonomy',taxLabels[handReport.grasp_taxonomy]??handReport.grasp_taxonomy);
    text('lhDof',`${handReport.profile.short} · ${handReport.profile.dof}-DOF${handReport.profile.underactuated?'（欠驱动）':'（全驱动）'}`);
    text('lhNote',handReport.profile.note+' · 实时只读力矩映射，非执行器指令。');
    const cBox=$('lhConflict');
    if(handReport.tendon_conflicts?.length){
      const cf=handReport.tendon_conflicts[0];
      cBox.hidden=false;
      text('lhConflict',`欠驱动肌腱冲突 [${cf.actuator_name}]：${cf.raise_pad} 需要补力，但耦合区 ${cf.limiting_pad} 峰压已达 ${(cf.peak_ratio*100).toFixed(0)}%，不可盲目拉紧肌腱。`);
    } else cBox.hidden=true;
    const actWrap=$('lhActuators');actWrap.replaceChildren();
    for(const act of handReport.actuators){
      const row=element('div',actWrap);row.className='act-row';row.dataset.conflict=String(act.conflict);
      const head=element('div',row);head.className='act-head';
      element('span',head,`${act.name} [${act.coupled_pads.join('+')}]`);
      element('span',head,`${fmt(act.torque_Nmm,1)} / ${act.max_torque_Nmm} N·mm`+(act.conflict?' ⚠冲突':''));
      const bar=element('div',row);bar.className='act-bar';
      const fill=element('div',bar);fill.className='act-fill';
      fill.style.width=`${Math.min(100,Math.max(3,act.utilization*100))}%`;
    }
    const cv=$('liveHandCanvas'),ctx=cv.getContext('2d'),W=cv.width,H=cv.height;
    ctx.clearRect(0,0,W,H);ctx.fillStyle='#fbfcfa';ctx.fillRect(0,0,W,H);
    const sx=u=>u*W, sy=v=>v*H;
    ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
    const finger=(x0,y0,x1,y1,lw)=>{
      ctx.beginPath();ctx.moveTo(sx(x0),sy(y0));ctx.lineTo(sx(x1),sy(y1));
      ctx.strokeStyle='#e3ece9';ctx.lineWidth=lw;ctx.stroke();
      ctx.strokeStyle='#b9cbc7';ctx.lineWidth=2;ctx.stroke();
    };
    ctx.beginPath();ctx.ellipse(sx(0.52),sy(0.66),W*0.24,H*0.20,0,0,Math.PI*2);
    ctx.fillStyle='#eaf1ef';ctx.fill();ctx.strokeStyle='#bdd0cc';ctx.lineWidth=2.5;ctx.stroke();
    finger(0.32,0.68,0.17,0.48,40);
    finger(0.40,0.49,0.36,0.15,34);
    finger(0.52,0.46,0.52,0.10,34);
    finger(0.64,0.49,0.68,0.16,32);
    finger(0.73,0.56,0.81,0.26,28);
    for(const act of handReport.actuators){
      if(act.coupled_pads.length<2)continue;
      const zs=act.coupled_pads.map(id=>handReport.zones.find(z=>z.id===id)).filter(Boolean);
      ctx.save();ctx.setLineDash([7,5]);
      ctx.strokeStyle=act.conflict?'#c6412b':'#187069';ctx.lineWidth=act.conflict?4.5:2.5;
      ctx.beginPath();zs.forEach((z,idx)=>idx?ctx.lineTo(sx(z.ui_xy[0]),sy(z.ui_xy[1])):ctx.moveTo(sx(z.ui_xy[0]),sy(z.ui_xy[1])));
      ctx.stroke();ctx.restore();
    }
    ctx.font='600 18px Consolas, monospace';ctx.textAlign='center';
    for(const z of handReport.zones){
      const x=sx(z.ui_xy[0]),y=sy(z.ui_xy[1]);
      const rad=16+Math.min(22,z.normal_N*5.5);
      const danger=z.peak_ratio>=0.85||(z.utilization!==null&&z.utilization>=0.9);
      const warn=z.peak_ratio>=0.65||(z.utilization!==null&&z.utilization>=0.75);
      ctx.beginPath();ctx.arc(x,y,rad+7,0,Math.PI*2);
      ctx.fillStyle=danger?'rgba(201,65,43,0.22)':warn?'rgba(217,139,40,0.22)':'rgba(20,128,134,0.18)';ctx.fill();
      ctx.beginPath();ctx.arc(x,y,rad,0,Math.PI*2);
      ctx.fillStyle=danger?'#c9412b':warn?'#d48324':'#157c74';ctx.fill();
      ctx.strokeStyle='#fff';ctx.lineWidth=2.5;ctx.stroke();
      ctx.fillStyle='#fff';ctx.fillText(z.id,x,y+5);
      ctx.fillStyle='#163638';ctx.font='600 15px Consolas, monospace';
      ctx.fillText(`${fmt(z.normal_N,2)}N`,x,y+rad+18);
      ctx.font='600 18px Consolas, monospace';
    }
    ctx.restore();
  }
  function refreshEvents(s){
    const stamp=JSON.stringify([s.session,s.first_frame_no,s.recorded,s.previous_range,s.events]);
    if(stamp===lastLog)return;lastLog=stamp;
    $('log').replaceChildren();
    for(const e of s.events.slice(-5).reverse()){
      const info=describeEventLocation(s,e);
      const li=element('li',$('log'));
      element('span',li,info.badge).className='eventtime';
      element('span',li,info.hint?`${info.detail} · ${info.hint}`:info.detail);
    }
  }
  function update(){
    const {health,advice,valid,sample:s,age}=conn.inspect(performance.now(),paused);
    $('signal').dataset.state=health;text('signal',status[health]);
    if(!s)return;
    const id=`${s.instance}/${s.session}`;
    if(id!==identity){
      identity=id;trace=[];rows=[];selected=null;lastKey='';drawn=0;text('drawn',0);
      $('maps').replaceChildren();$('fingers').replaceChildren();plot();
      text('point','悬停或点按触面，查看该格压力。');text('tag','');text('weak','');
    }
    const src={file:'文件回放',stdin:'外部管道',synthetic:'合成信号'}[s.source];
    const sourceDetail=s.scenario?scenes[s.scenario]:({synthetic:'合成样例',ros2:'ROS 2 只读桥'})[s.fixture];
    text('source',sourceDetail?`${src} · ${sourceDetail}`:src);
    text('clock',({unknown:'时钟未映射 · 仅观察',monotonic:'同机单调时钟',replay:'历史时间 · 只回看'})[s.clock]);
    $('ageTitle').firstChild.nodeValue=s.clock==='monotonic'?'帧龄 / ms':'接收后 / ms';
    text('trial',`会话 ${s.session}　·　${s.frame?.pads.length??0} 个触面`);
    text('hz',valid?fmt(s.hz,1):'—');text('age',fmt(age,0));text('count',s.count);text('lost',s.lost??'—');text('seq',s.seq??'—');
    text('record',`${s.recorded} 帧　·　${s.continuation?'续段只保留观察值':'从本次会话开始'}`);
    $('previous').hidden=!s.previous;$('download').setAttribute('aria-disabled',String(!s.recorded));
    if(!s.recorded)$('download').removeAttribute('href');else $('download').href='/recording.json';
    const r=s.result;
    const reason=s.reason??r?.reason;
    const message=why[reason]??reason??'模型参考值，不是电机指令。';
    const stale=health==='DISCONNECTED'?'服务失联，最后有效帧已过期':health==='STALE'?'数据过期，等待新会话':status[health];
    $('history').hidden=valid&&!paused;
    text('history',(!valid?stale+'。':'')+(paused?'画面已暂停。':'')+(s.frame?'以下为最后显示的历史数据。':''));
    $('decision').dataset.risk=String(!valid||r?.state==='BLOCK');
    text('mode',!valid?status[health]:paused?'暂停显示':s.clock==='replay'?'回放':state[r?.state]??'—');
    text('advice',advice?advice.map((v,i)=>`${r.pads[i].id}\u00a0${fmt(v)}\u00a0N`).join(' · '):'—');
    text('why',!valid?stale+(s.reason?' · '+message:''):paused?'显示已冻结；仍监测断流。':s.clock==='replay'?'历史计算，不提供实时建议。':message);
    const w=valid?s.wrench:null, inc=valid?s.incipient:null, hand=valid?s.hand:null, comp=valid?s.compliance:null, ah=valid?s.array_health:null, wm=valid?s.worldmodel:null, sem=valid?s.semantic:null;
    const handTxt=hand?` · 灵巧手：${hand.profile.short} (${taxLabels[hand.grasp_taxonomy]??hand.grasp_taxonomy}, 冲突 ${hand.tendon_conflicts.length})`:'';
    text('wLive',w?`3D 力旋量：${wLabels[w.status]??w.status} · 残余力矩 ${fmt(w.torque_residual_mag_Nmm,1)} N·mm · ${w.covered_axes}/12 轴${handTxt}`:'3D 力旋量：—');
    const topPeel=inc?.pads?.reduce((a,b)=>b.peel_speed_mm_s>a.peel_speed_mm_s?b:a,inc.pads[0]);
    text('iLive',inc?`初滑候选：${iLabels[inc.stage]??inc.stage} · 剥离 ${fmt(topPeel?.peel_speed_mm_s,1)} mm/s（仅候选非真值）`:'初滑候选：—');
    text('cLive',comp?`柔顺/屈曲：${cLabels[comp.material_class]??comp.material_class}`+(comp.area_compliance_mm2_N!==null?` · ΔA/ΔN ${fmt(comp.area_compliance_mm2_N,1)}`:''):'柔顺/屈曲：—');
    text('hLive',ah?`阵列健康：${hlLabels[ah.status]??ah.status} (${ah.health_score}分 · 坏点 ${ah.fault_count})`:'阵列健康：—');
    if($('wmLive'))text('wmLive',wm?`短视界预测：${wmLabels[wm.status]??wm.status}`+(wm.tts_ms!==null?` (TTS ${wm.tts_ms}ms)`:` (最差 ${fmt(wm.min_hold_reserve_N,2)} N)`):'短视界预测：—');
    if($('vlaLive'))text('vlaLive',sem?sem.token_string:'—');
    $('intelBar').dataset.alert=w?.status==='SLIP_RISK'||w?.status==='TIPPING_RISK'||inc?.stage==='MIGRATING'||(hand&&hand.tendon_conflicts.length>0)||comp?.buckling_latched||ah?.status==='DEGRADED_OBSERVE_ONLY'||wm?.status==='HORIZON_INFEASIBLE'?'danger':
      inc?.stage==='PRE_SLIP_CANDIDATE'||w?.status==='MARGINAL'||comp?.material_class==='SOFT_COMPLIANT'||ah?.status==='REPAIRABLE_WITH_WARNINGS'||wm?.status==='PREDICTIVE_SLIP_IMMINENT'||wm?.status==='PREDICTIVE_OVERPRESSURE'?'true':'false';
    drawLiveHand(paused?null:hand);
    sonify(valid,r,w,inc);
    refreshEvents(s);
    const k=`${id}/${s.count}`;
    if(!paused && k!==lastKey && s.frame){
      lastKey=k;if(!rows.length)layout(s.frame);
      s.frame.pads.forEach((p,i)=>paint(p,i,r?.pads[i]??s.last_pads?.[i]));point();
      text('tag',`帧 ${s.count}　·　${s.frame.phase==='free'?'无支撑':'有支撑'}`);
      text('weak',r?.critical_pad?`最小余量触面：${r.critical_pad}`:'未评估摩擦余量');
      if(r){trace.push([r.pads[0].normal_N,r.required_N]);if(trace.length>180)trace.shift();plot();}
      text('drawn',++drawn);
    }
  }
  let pending=false;
  function schedule(){
    if(pending)return;pending=true;requestAnimationFrame(()=>{pending=false;update();});
  }
  stream.onmessage=ev=>{
    try {conn.receive(JSON.parse(ev.data),performance.now(),Date.now());schedule();}
    catch {conn.disconnect();update();}
  };
  stream.onerror=()=>{conn.disconnect();update();};
  $('freeze').onclick=()=>{paused=!paused;text('freeze',paused?'继续显示':'暂停显示');update();};
  $('mode3d').onclick=()=>{
    view3d=!view3d;$('mode3d').setAttribute('aria-pressed',String(view3d));
    text('mode3d',view3d?'返回 2D 热力图':'2.5D 立体地形');
    rows.forEach((rw,idx)=>{if(rw.input)paint(rw.input,idx,rw.info);});point();
  };
  $('audio').onclick=()=>{
    audioOn=!audioOn;$('audio').setAttribute('aria-pressed',String(audioOn));
    text('audio',audioOn?'提示音：开':'提示音：关');
    if(audioOn && !audioCtx && typeof AudioContext!=='undefined'){
      try {audioCtx=new AudioContext();} catch {audioCtx=null;}
    }
    if(audioOn && audioCtx?.state==='suspended')audioCtx.resume().catch(()=>{});
  };
  window.onresize=plot;
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)update();});
  setInterval(schedule,25);
}
