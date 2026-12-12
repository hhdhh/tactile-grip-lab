// Tactile Grip Lab | MIT | Offline estimator. No actuator interface.
'use strict';
const Grip = (() => {
  const ok = (v, why) => { if (!v) throw new Error(why); };
  const num = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  const list = (x, max=256) => Array.isArray(x) && x.length > 0 && x.length <= max;

  // Calibrated mean pressure over square cells; origin at upper left edge.
  function features(pad) {
    const {id, p_Pa:grid, pitch_mm:d, shear_N:s, status} = pad;
    ok(typeof id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(id), 'ID');
    ok(status === 'ok', 'SENSOR');
    ok(num(d,0.001,1000) && list(grid) && list(grid[0]), 'GRID');
    const w = grid[0].length, h = grid.length;
    let sum=0, x=0, y=0, peak=0, active=0;
    for (let r=0; r<h; r++) {
      ok(list(grid[r]) && grid[r].length === w, 'GRID');
      for (let c=0; c<w; c++) {
        const p = grid[r][c];
        ok(num(p,0,1e9), 'PRESSURE');
        sum += p; x += (c+0.5)*p; y += (r+0.5)*p;
        peak = Math.max(peak,p);
        if (p >= 1000) active++;
      }
    }
    if (s != null) ok(Array.isArray(s) && s.length===2 && num(s[0],-1e6,1e6) && num(s[1],-1e6,1e6), 'SHEAR');
    return {id, rows:h, cols:w, pitch_mm:d, normal_N:sum*d*d*1e-6,
      peak_Pa:peak, area_mm2:active*d*d, cop_mm:sum ? [x*d/sum,y*d/sum] : null,
      tangent_N:s == null ? null : Math.hypot(...s), up_N:s == null ? null : s[1]};
  }

  // A scalar reference q per side. Tripod splits the opposing side equally.
  const models = {pinch:[['L','R'],[1,1]], tripod:[['T','I','M'],[1,0.5,0.5]]};
  class Advisor {
    constructor(c) {
      ok(c && ['pinch','tripod','observe'].includes(c.model), 'MODEL');
      ok(num(c.limit_N,0.01,1e5) && num(c.limit_Pa,1,1e9), 'LIMITS');
      if (c.model !== 'observe') {
        ok(num(c.load_N,0.01,1e5) && num(c.mu,0.001,10) && num(c.factor,1.01,10)
           && num(c.rate_N_s,0.001,1e4), 'CONFIG');
      }
      this.c=Object.freeze({...c});
      this.last=null;
    }
    step(frame, now_ms) {
      if (this.fault) return {state:'FAULT',reason:this.fault,next_N:null,pads:[]};
      try { return this.evaluate(frame,now_ms); }
      catch (err) {
        this.fault=err instanceof TypeError ? 'FORMAT' : err.message;
        return {state:'FAULT',reason:this.fault,next_N:null,pads:[]};
      }
    }
    evaluate(f, now) {
      const {t_ms:t, pads:raw, phase, slip}=f, c=this.c;
      ok(num(t,0,Number.MAX_SAFE_INTEGER) && num(now,t,t+100), 'TIME');
      ok(this.last===null || (t>this.last && t-this.last<=100), 'GAP');
      ok(list(raw,16) && typeof slip==='boolean' && ['supported','free'].includes(phase), 'FORMAT');
      const dt=this.last===null ? 0 : (t-this.last)/1000;
      this.last=t;
      const pads=Array.from(raw,features);
      const names=pads.map(p=>p.id);
      ok(new Set(names).size===pads.length, 'DUPLICATE_ID');
      if (c.model!=='observe') ok(names.join()===models[c.model][0].join(), 'PAD_ORDER');
      const key=JSON.stringify(pads.map(p=>[p.id,p.rows,p.cols,p.pitch_mm]));
      ok(!this.geometry || this.geometry===key, 'GEOMETRY');
      this.geometry=key;
      const stop=(state,reason)=>({state,reason,pads,next_N:null});
      if (slip) return stop('BLOCK','SLIP');
      if (pads.some(p=>p.normal_N>=c.limit_N || p.peak_Pa>=c.limit_Pa)) return stop('BLOCK','LIMIT');
      if (c.model==='observe' || pads.some(p=>p.tangent_N===null)) return stop('OBSERVE','NO_MODEL_OR_SHEAR');
      if (pads.some(p=>p.normal_N<0.05)) return stop('BLOCK','CONTACT');
      const [,b]=models[c.model];
      const q=pads.map((p,i)=>p.normal_N/b[i]);
      for (const p of pads) {
        p.reserve_N=c.mu*p.normal_N-p.tangent_N;
        p.utilization=p.tangent_N/(c.mu*p.normal_N);
      }
      const required_N=c.factor/c.mu * Math.max(c.load_N/2,...pads.map((p,i)=>p.tangent_N/b[i]));
      const low=Math.min(...q), high=Math.max(...q);
      const block=reason=>({...stop('BLOCK',reason),required_N});
      if (high>1.1*low) return block('IMBALANCE');
      const up=pads.reduce((v,p)=>v+p.up_N,0);
      if (phase==='free' && (Math.abs(up-c.load_N)>0.1*c.load_N || pads.some(p=>p.up_N<0))) return block('LOAD');
      // A fixed shape extrapolation can veto a target; it cannot certify one.
      if (required_N>=c.limit_N || pads.some((p,i)=>p.peak_Pa*required_N/q[i]>=c.limit_Pa)) return block('INFEASIBLE');
      if (pads.some(p=>p.reserve_N<=0)) return block('CONE');
      let state='HOLD';
      if (low < required_N-1e-9) state='RAISE';
      else if (phase==='supported' && low>1.05*required_N) state='TRIM';
      if (state==='TRIM' && b.some(weight=>weight*required_N<0.05)) return block('CONTACT_FLOOR');
      const step=c.rate_N_s*dt;
      const next_N=pads.map((p,i)=>{
        const diff=required_N-q[i];
        const delta=state==='RAISE' ? Math.max(0,Math.min(diff,step))
          : state==='TRIM' ? Math.max(diff,-step/4) : 0;
        return p.normal_N+delta*b[i];
      });
      return {state,pads,required_N,next_N};
    }
  }
  return {features,Advisor};
})();
if (typeof module !== 'undefined') module.exports = Grip;
