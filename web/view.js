/* global Grip, Lab */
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
  let scene=0,t=0,q=4,playing=true,ctrl,cfg,current,result,history=[],data,rows,index=0,probe;
  const maps=[];
  let library=new Lab.Library(),clip=[],firstBlock=-1;
  const shapes={none:'未达阈值',spot:'点状',band:'带状',patch:'片状'};
  function diagnostics(){
    const box=document.createElement('div');box.className='sense';
    const top=document.createElement('div');top.className='top';
    const id=document.createElement('strong'),shape=document.createElement('span');id.className='id';
    const arrow=document.createElement('canvas');arrow.width=80;arrow.height=80;arrow.className='vector';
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
      ctx.clearRect(0,0,40,40);ctx.save();ctx.translate(20,20);
      ctx.strokeStyle='#b6c9c6';ctx.lineWidth=1;ctx.beginPath();ctx.arc(0,0,17,0,Math.PI*2);
      ctx.moveTo(-16,0);ctx.lineTo(16,0);ctx.moveTo(0,-16);ctx.lineTo(0,16);ctx.stroke();
      arrow.setAttribute('aria-label',p.shear_N ? `水平、竖直切向力 ${p.shear_N.map(v=>fmt(v)).join('、')} N` : '无切向读数');
      arrow.title=arrow.getAttribute('aria-label');
      if (p.tangent_N>0){
        ctx.rotate(Math.atan2(-p.shear_N[1],p.shear_N[0]));ctx.lineWidth=2;ctx.strokeStyle='#146d69';
        ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(14,0);ctx.moveTo(8,-4);ctx.lineTo(14,0);ctx.lineTo(8,4);ctx.stroke();
      }
      ctx.restore();
    };
  }
  function compare(){
    const descriptions={EMPTY:'未记录样本。先给当前触面取个名字。',DISTANT:'未知：与样本差异过大',
      AMBIGUOUS:'未知：多个样本过于相似',GEOMETRY:'未知：触面布局与样本不一致',NO_CONTACT:'未知：接触信号不足'};
    const m=library.match(current);
    txt('match',m.label ? `最接近：${m.label}　·　分布距离 ${fmt(m.distance,3)}（越小越近）` : descriptions[m.reason]);
  }
  $('learn').onclick=()=>{
    try{library.learn($('tag').value,current);txt('matchError','');compare();}
    catch(e){txt('matchError',({LABEL:'请输入样本名。',FULL:'已达样本上限。',NO_CONTACT:'接触不足，不能记录。',GEOMETRY:'请切回相同触面布局或清空样本。'})[e.message]||e.message);}
  };
  $('clearBank').onclick=()=>{library=new Lab.Library();$('tag').value='';txt('matchError','');compare();};
  function setupMaps(){
    maps.length=0;probe=null;$('maps').replaceChildren();$('diagnostics').replaceChildren();txt('matchError','');
    $('maps').className=cfg.model==='tripod' ? 'tri' : (!data && scene!==5 ? 'pair' : '');
    txt('inspect','点选或悬停某个格点，查看原始压力和局部法向力。');
    const names={L:'左指',R:'右指',T:'拇指',I:'食指',M:'中指'};
    current.pads.forEach((p,i)=>{
      const box=document.createElement('div');box.className='pad';
      const h=document.createElement('strong');h.textContent=(data ? p.id : `${names[p.id]} / ${p.id}`);
      const canvas=document.createElement('canvas'), label=document.createElement('span');
      canvas.setAttribute('aria-label',h.textContent+' 压力图');label.className='reading';
      box.append(h,canvas,label);$('maps').append(box);
      const w=p.p_Pa[0].length, r=p.p_Pa.length, s=Math.min(24,Math.max(2,Math.floor(780/Math.max(w,r))));
      canvas.width=w*s;canvas.height=r*s;canvas.style.width=Math.min(220,250*w/r)+'px';
      function select(e){
        const rect=canvas.getBoundingClientRect();
        const x=Math.floor(w*(e.clientX-rect.left)/rect.width), y=Math.floor(r*(e.clientY-rect.top)/rect.height);
        if (x>=0 && x<w && y>=0 && y<r){probe={i,x,y};inspect();}
      }
      canvas.onpointermove=canvas.onpointerdown=select;
      maps.push({canvas,label,s,update:diagnostics()});
      if (!data && i===0 && cfg.model==='pinch' && scene!==5) $('maps').append($('cup').content.cloneNode(true));
    });
  }
  function inspect(){
    if(!probe)return;
    const {i,x,y}=probe,p=current.pads[i], v=p.p_Pa[y][x];
    txt('inspect',`${p.id} [${y}, ${x}]　${fmt(v/1000)} kPa　·　${fmt(v*p.pitch_mm**2/1000,3)} mN　·　格点边长 ${p.pitch_mm} mm`);
  }
  function paint(p,i){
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
      $('scrub').value=index;txt('pos',`${index+1} / ${rows.length}`);
      txt('meta',`${cfg.model}　μ = ${fmt(cfg.mu)}　载荷 ${fmt(result.load_N,3)} N`+
        (firstBlock>=0 ? `　·　首个拦截在第 ${firstBlock+1} 帧` : '　·　无拦截帧'));
    }else{
      txt('ma',$('mass').value+' g');txt('muval',fmt(cfg.mu));txt('qa',fmt(q)+' N');$('q').value=q;
      if(!result.next_N)$('loop').checked=false;
      $('loop').disabled=!result.next_N;$('q').disabled=$('loop').checked;
    }
    current.pads.forEach(paint);inspect();chart();
    pads.forEach((p,i)=>maps[i].update(p,i));
    if (rebuild || library.size) compare();
  }
  const value=r=>[r.pads[0].normal_N,r.required_N];
  function renderFrame(rebuild){
    current=Lab.frame(cfg,t,q,{spot:scene===2,normalOnly:scene===4,supported:scene===5,
      slip:scene===6,pour:scene===7,drift:scene===8});
    if(clip.length<320)clip.push(current);
    result=ctrl.step(current,t);
    history.push(value(result));if(history.length>160)history.shift();draw(rebuild);
  }
  function play(on){playing=on;txt('play',on?'暂停':'播放');}
  function mode(){
    $('parameters').hidden=!!data;$('replay').hidden=!data;
    txt('source',data?'文件回放 · 本地运行':'合成信号 · 本地运行');
    document.querySelectorAll('[data-scene]').forEach((b,i)=>b.setAttribute('aria-pressed',String(!data&&i===scene)));
  }
  function init(){
    data=rows=null;history=[];clip=[];t=0;q=Number($('q').value);$('warning').hidden=true;
    txt('massTitle',scene===7 ? '初始质量' : '杯子总质量');
    $('scenario').hidden=scene<7;
    txt('scenario',scene===7 ? '前 3 秒增加 1.5 N 载荷。打开虚拟反馈，对比输入值与需求曲线。' :
      '左指接触中心下移，同时承受侧向力。持续漂移且利用率高时，锁定建议直到重置本组。');
    cfg={model:scene===3?'tripod':'pinch',load_N:Number($('mass').value)*9.81/1000,mu:Number($('mu').value),
      factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
    if(scene===8)cfg.motion_guard={speed_mm_s:10,dwell_ms:75,utilization:0.8};
    ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);
  }
  function preset(i){
    scene=i;$('mu').value=i===1?0.4:i===8?0.44:0.6;$('mass').value=300;$('q').value=i===5?5:4;
    $('loop').checked=false;init();play(true);
  }
  function show(i,rebuild=false){
    index=i;current=data.frames[i];result=rows[i];history=rows.slice(Math.max(0,i-159),i+1).map(value);draw(rebuild);
  }
  $('scenes').onclick=e=>{if(e.target.dataset.scene!==undefined)preset(Number(e.target.dataset.scene));};
  for(const id of ['mass','mu','q'])$(id).oninput=init;
  $('loop').onchange=()=>{$('q').disabled=$('loop').checked;if($('loop').checked)play(true);};
  $('play').onclick=()=>{if(data&&!playing&&index===rows.length-1)show(0);play(!playing);};
  $('reset').onclick=()=>{if(data){play(false);show(0);}else preset(scene);};
  $('exit').onclick=()=>preset(0);
  $('event').onclick=()=>{if(data && firstBlock>=0){play(false);show(firstBlock);}};
  $('scrub').oninput=()=>{play(false);show(Number($('scrub').value));};
  $('open').onclick=()=>$('file').click();
  $('file').onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    e.target.value='';play(false);
    try {
      if(file.size>10*1024*1024)throw new Error('文件超过 10 MiB');
      const {recording:record,results}=Lab.open(Lab.parse(await file.text()));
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
    if($('loop').checked && result.next_N)q=result.next_N[0];
    t+=25;renderFrame(false);
  },25);
})();
