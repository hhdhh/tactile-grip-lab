// Synthetic pressure source and local replay. Not a dynamics solver.
'use strict';
const Lab = ((api) => {
  function frame(c,t,q,opts={}) {
    const tripod=c.model==='tripod';
    const names=tripod ? ['T','I','M'] : ['L','R'];
    const pads=names.map((id,i)=>{
      const share=tripod && i>0 ? 0.5 : 1;
      const d=1.25, k=opts.spot && !i ? 0.44 : 1;
      const x=7.5+(i ? 1 : -1)*0.8+0.8*Math.sin(t/750+i);
      const y=11.5+1.2*Math.cos(t/950+i*2)+(i===2 ? 2 : 0);
      let sum=0;
      const grid=Array.from({length:24},(_,r)=>Array.from({length:16},(_,col)=>{
        const dx=col-x+(r-y)*(i ? -0.15 : 0.13);
        const v=Math.exp(-0.5*((dx/2.1)**2+((r-y)/3.4)**2)/(k*k));
        sum+=v;return v;
      }));
      const scale=q*share*1e6/(sum*d*d);
      const p_Pa=grid.map(row=>row.map(v=>v*scale));
      const shear_N=opts.normalOnly ? null : [0,opts.supported ? 0 : c.load_N*share/2];
      return {id,pitch_mm:d,status:'ok',p_Pa,shear_N};
    });
    return {t_ms:t,phase:opts.supported ? 'supported' : 'free',slip:!!opts.slip,pads};
  }

  function replay(data) {
    if (data?.version!==1 || !Array.isArray(data.frames) || !data.frames.length || data.frames.length>5000)
      throw new Error('RECORDING');
    const controller=new api.Advisor(data.config);
    return data.frames.map((f,i)=>{
      const r=controller.step(f,f?.t_ms);
      if (r.state==='FAULT') throw new Error(`frame ${i}: ${r.reason}`);
      return r;
    });
  }
  return {frame,replay};
})(typeof module!=='undefined' ? require('./grip') : Grip);
if (typeof module!=='undefined') module.exports=Lab;
