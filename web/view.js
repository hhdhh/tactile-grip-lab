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
  const reasons={CONTACT_FLOOR:'回调目标低于可用接触范围，已取消减力。',LIMIT:'已达力或局部压力上限。改变接触位置或衬垫，不再加力。',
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
  function setupMaps(){
    maps.length=0;probe=null;$('maps').replaceChildren();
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
      maps.push({canvas,label,s});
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
    txt('state',title);txt('why',reasons[reason]||description);$('decision').dataset.state=state;
    txt('clock',`t = ${fmt(current.t_ms/1000,3)} s  /  ${current.phase==='free'?'无支撑':'有支撑'}`);
    const dims=new Set(pads.map(p=>`${p.cols} × ${p.rows}`));
    txt('dims',`${pads.length} 个触面　/　${dims.size===1 ? [...dims][0]+'（列 × 行）' : '多种尺寸'}`);
    if($('load'))txt('load',`载荷 ${fmt(cfg.load_N,3)} N`);
    txt('force',fmt(pads[0].normal_N));txt('goal',fmt(required_N));txt('margin',fmt(Math.min(...pads.map(p=>p.reserve_N))));
    txt('peak',fmt(Math.max(...pads.map(p=>p.peak_Pa))/1000,1));
    txt('chartName',cfg.model==='observe'?'首面法向力':'单侧法向力');
    txt('limits',`单面限制 ${cfg.limit_N} N / ${fmt(cfg.limit_Pa/1000,1)} kPa`+(cfg.model==='observe'?'':`　·　目标系数 ${cfg.factor}`));
    if (data) {
      $('scrub').value=index;txt('pos',`${index+1} / ${rows.length}`);
      txt('meta',`${cfg.model}　μ = ${fmt(cfg.mu)}　载荷 ${fmt(cfg.load_N,3)} N`);
    }else{
      txt('ma',$('mass').value+' g');txt('muval',fmt(cfg.mu));txt('qa',fmt(q)+' N');$('q').value=q;
      if(!result.next_N)$('loop').checked=false;
      $('loop').disabled=!result.next_N;$('q').disabled=$('loop').checked;
    }
    current.pads.forEach(paint);inspect();chart();
  }
  const value=r=>[r.pads[0].normal_N,r.required_N];
  function renderFrame(rebuild){
    current=Lab.frame(cfg,t,q,{spot:scene===2,normalOnly:scene===4,supported:scene===5,slip:scene===6});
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
    data=rows=null;history=[];t=0;q=Number($('q').value);$('warning').hidden=true;
    cfg={model:scene===3?'tripod':'pinch',load_N:Number($('mass').value)*9.81/1000,mu:Number($('mu').value),
      factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};ctrl=new Grip.Advisor(cfg);mode();renderFrame(true);
  }
  function preset(i){
    scene=i;$('mu').value=i===1?0.4:0.6;$('mass').value=300;$('q').value=i===5?5:4;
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
  $('scrub').oninput=()=>{play(false);show(Number($('scrub').value));};
  $('open').onclick=()=>$('file').click();
  $('file').onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    e.target.value='';play(false);
    try {
      if(file.size>10*1024*1024)throw new Error('文件超过 10 MiB');
      const record=JSON.parse(await file.text()), results=Lab.replay(record);
      data=record;cfg=data.config;rows=results;$('scrub').max=rows.length-1;
      $('warning').hidden=true;mode();show(0,true);
    } catch(err){txt('warning','无法加载，已暂停：'+err.message);$('warning').hidden=false;}
  };
  $('save').onclick=()=>{
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,config:cfg,frames:[current]})],{type:'application/json'}));
    link.download='tactile-frame.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1200);
  };
  window.addEventListener('resize',chart);
  preset(0);
  setInterval(()=>{
    if(!playing)return;
    if(data){if(index+1<rows.length)show(index+1);else play(false);return;}
    if($('loop').checked && result.next_N)q=result.next_N[0];
    t+=25;renderFrame(false);
  },25);
})();
