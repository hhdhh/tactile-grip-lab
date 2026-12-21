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
if(typeof module!=='undefined')module.exports={Receiver};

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
  const why={SILENCE:'采样已中断',NO_SAMPLE:'未收到首帧',SOURCE_END:'已结束，画面仅供回看',
    SYNC:'触面时钟不同步',SEQUENCE:'序号重复或倒退',TIME:'时间不可信或帧过期',GAP:'时间间隔异常',
    SENSOR:'传感器状态异常',SATURATED:'读数已饱和',BLOCK:'已拦截',CONE:'摩擦余量不足',
    INFEASIBLE:'需求超出限制',LIMIT:'达到力或压力上限',SLIP:'外部滑移报警',LOAD:'载荷不一致',
    MOTION_RISK:'接触持续漂移，已锁定建议。不能据此判定滑移。',RISK_LATCH:'漂移风险未解除，请结束实验后核验',
    HEADER:'建立新会话',MISSING_SEQUENCE:'检测到序号缺口',HISTORY_BOUNDARY:'录制已分段',
    NO_MODEL_OR_SHEAR:'未启用模型或缺少剪切读数',JSON:'数据行解析失败'};
  const scenes={tour:'动态载荷与停流演练',pour:'动态载荷',pressure:'仅法向',drift:'接触漂移',fault:'故障注入'};
  const conn=new Receiver(),stream=new EventSource('/events');
  let paused=false,lastKey='',identity='',drawn=0,rows=[],trace=[],lastLog='',selected;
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
      cv.onpointermove=cv.onpointerdown=ev=>{
        const rect=cv.getBoundingClientRect();
        const x=Math.floor(w*(ev.clientX-rect.left)/rect.width),y=Math.floor(h*(ev.clientY-rect.top)/rect.height);
        if(x>=0&&x<w&&y>=0&&y<h){selected={i,x,y};point();}
      };
      return {cv,ctx:cv.getContext('2d'),cell,label,out};
    });
  }
  function point(){
    if(!selected)return;
    const {i,x,y}=selected,pad=rows[i]?.input;
    if(pad)text('point',`${pad.id} [${y}, ${x}]　${fmt(pad.p_Pa[y][x]/1000)} kPa　·　${pad.pitch_mm} mm 格距`);
  }
  function paint(pad,i,info){
    const row=rows[i];row.input=pad;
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
  function refreshEvents(s){
    const stamp=JSON.stringify(s.events);if(stamp===lastLog)return;lastLog=stamp;
    $('log').replaceChildren();
    for(const e of s.events.slice(-5).reverse()){
      const li=element('li',$('log'));element('span',li,`#${e.session} · ${e.frame_no} 帧`).className='eventtime';
      element('span',li,why[e.reason]??e.reason);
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
    text('advice',advice?advice.map((v,i)=>`${r.pads[i].id} ${fmt(v)} N`).join(' · '):'—');
    text('why',!valid?stale+(s.reason?' · '+message:''):paused?'显示已冻结；仍监测断流。':s.clock==='replay'?'历史计算，不提供实时建议。':message);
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
  window.onresize=plot;
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)update();});
  setInterval(schedule,25);
}
