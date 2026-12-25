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
    let edge=0, squares=0, xx=0, yy=0, xy=0;
    for (let r=0; r<h; r++) {
      ok(list(grid[r]) && grid[r].length === w, 'GRID');
      for (let c=0; c<w; c++) {
        const p = grid[r][c];
        ok(num(p,0,1e9), 'PRESSURE');
        sum += p; x += (c+0.5)*p; y += (r+0.5)*p;
        squares+=p*p;
        if (r===0 || c===0 || r===h-1 || c===w-1) edge+=p;
        xx+=(c+0.5)**2*p; yy+=(r+0.5)**2*p; xy+=(c+0.5)*(r+0.5)*p;
        peak = Math.max(peak,p);
        if (p >= 1000) active++;
      }
    }
    if (pad.twist_Nmm!=null) ok(num(pad.twist_Nmm,-1e9,1e9),'TWIST');
    if (s != null) ok(Array.isArray(s) && s.length===2 && num(s[0],-1e6,1e6) && num(s[1],-1e6,1e6), 'SHEAR');
    // Inverse concentration and principal spreads, including within-cell variance.
    // These describe the observed imprint, not the object's identity or material.
    const count=squares>0 ? sum*sum/squares : 0;
    let footprint='none';
    if (active) {
      const vx=xx/sum-(x/sum)**2+1/12, vy=yy/sum-(y/sum)**2+1/12;
      const spread=Math.hypot(vx-vy,2*(xy/sum-x*y/(sum*sum)));
      const ratio=(vx+vy+spread)/(vx+vy-spread);
      footprint=count<2 ? 'spot' : ratio>=6.25 ? 'band' : 'patch';
    }
    return {id, rows:h, cols:w, pitch_mm:d, normal_N:sum*d*d*1e-6,
      edge_fraction:sum ? edge/sum : null, effective_mm2:count*d*d, footprint,
      shear_N:s==null ? null : [...s], twist_Nmm:pad.twist_Nmm??null,
      peak_Pa:peak, area_mm2:active*d*d, cop_mm:sum ? [x*d/sum,y*d/sum] : null,
      tangent_N:s == null ? null : Math.hypot(...s), up_N:s == null ? null : s[1]};
  }

  // A scalar reference q per side. Tripod splits the opposing side equally;
  // multifinger generalizes parallel-opposing sides whose shares each sum to 1.
  const models = {pinch:[['L','R'],[1,1]], tripod:[['T','I','M'],[1,0.5,0.5]]};
  const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(id);
  function modelSpec(c) {
    if (c.model === 'observe') { ok(c.fingers === undefined, 'FINGERS'); return null; }
    if (c.model !== 'multifinger') {
      ok(c.fingers === undefined, 'FINGERS');
      const [ids, shares] = models[c.model];
      return Object.freeze({ids: Object.freeze([...ids]), shares: Object.freeze([...shares])});
    }
    const raw = c.fingers;
    ok(Array.isArray(raw) && raw.length >= 2 && raw.length <= 16, 'FINGERS');
    let sumA = 0, sumB = 0, countA = 0, countB = 0;
    const ids = [], shares = [];
    for (const f of raw) {
      ok(f && typeof f === 'object' && !Array.isArray(f) &&
        Object.keys(f).every(k => ['id', 'side', 'share'].includes(k)), 'FINGERS');
      ok(validId(f.id) && ['a', 'b'].includes(f.side) && num(f.share, 1e-4, 1), 'FINGERS');
      if (f.side === 'a') { sumA += f.share; countA++; } else { sumB += f.share; countB++; }
      ids.push(f.id); shares.push(f.share);
    }
    ok(new Set(ids).size === ids.length && countA > 0 && countB > 0 &&
      Math.abs(sumA - 1) <= 1e-6 && Math.abs(sumB - 1) <= 1e-6, 'FINGERS');
    return Object.freeze({ids: Object.freeze(ids), shares: Object.freeze(shares)});
  }
  function contactLimits(c, spec) {
    if (c.contacts===undefined) return null;
    const ids=spec?.ids;
    ok(ids && c.contacts && Object.keys(c.contacts).length===ids.length,'CONTACTS');
    return Object.freeze(ids.map(id=>{
      const x=c.contacts[id];
      ok(x && typeof x==='object' && !Array.isArray(x) &&
        Object.keys(x).every(k=>['limit_N','limit_Pa','mu','torsion_radius_mm'].includes(k)),'CONTACTS');
      const {limit_N=c.limit_N,limit_Pa=c.limit_Pa,mu=c.mu}=x;
      ok(num(limit_N,0.01,c.limit_N) && num(limit_Pa,1,c.limit_Pa) && num(mu,0.001,c.mu),'CONTACTS');
      const radius=x.torsion_radius_mm;
      ok(radius===undefined || num(radius,0.001,1e5),'RADIUS');
      return Object.freeze({limit_N,limit_Pa,mu,radius});
    }));
  }

  class Advisor {
    constructor(c) {
      ok(c && ['pinch','tripod','multifinger','observe'].includes(c.model), 'MODEL');
      ok(num(c.limit_N,0.01,1e5) && num(c.limit_Pa,1,1e9), 'LIMITS');
      if (c.model !== 'observe') {
        ok(num(c.load_N,0.01,1e5) && num(c.mu,0.001,10) && num(c.factor,1.01,10)
           && num(c.rate_N_s,0.001,1e4), 'CONFIG');
      }
      ok(c.max_skew_ms===undefined || num(c.max_skew_ms,0,100),'SYNC');
      const {uncertainty_N=0}=c;
      ok(num(uncertainty_N,0,1e5),'UNCERTAINTY');
      this.spec=modelSpec(c);
      this.limits=contactLimits(c,this.spec);
      if (c.motion_guard!==undefined) {
        const g=c.motion_guard;
        ok(g && num(g.speed_mm_s,0.001,1e6) && num(g.dwell_ms,1,1e5) &&
          num(g.utilization,0.001,1),'MOTION_CONFIG');
        this.guard=Object.freeze({...g});
      }
      this.tracks=[];
      const fingers=c.fingers?Object.freeze(c.fingers.map(f=>Object.freeze({id:f.id,side:f.side,share:f.share}))):undefined;
      this.c=Object.freeze({...c,uncertainty_N,...(fingers?{fingers}:{})});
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
    // Only a sustained, directionally coherent change at high utilization can
    // veto advice. A CoP trace alone is neither slip proof nor a force input.
    track(pads,phase) {
      const g=this.guard;
      this.tracks=pads.map((p,i)=>{
        const prev=this.tracks[i], pos=p.cop_mm && p.normal_N>=0.05 ? [...p.cop_mm] : null;
        const stamp=this.padTimes?.[i]??this.last;
        const dt=prev ? (stamp-prev.stamp)/1000 : 0;
        const track={stamp,pos,phase,steps:0,ms:0,util:p.utilization};
        p.cop_speed_mm_s=null;
        if (!pos || !prev?.pos || prev.phase!==phase || dt<=0) return track;
        const dx=pos[0]-prev.pos[0],dy=pos[1]-prev.pos[1];
        const speed=Math.hypot(dx,dy)/dt;
        ok(Number.isFinite(speed),'TIME');
        p.cop_speed_mm_s=speed;
        if (!g || speed<g.speed_mm_s || !(p.utilization>=g.utilization && prev.util>=g.utilization))
          return track;
        const aligned=prev.steps && dx*prev.dx+dy*prev.dy>0;
        track.dx=dx;track.dy=dy;
        track.steps=1+(aligned ? prev.steps : 0);
        track.ms=dt*1000+(aligned ? prev.ms : 0);
        if (track.steps>=2 && track.ms>=g.dwell_ms && !this.event) {
          this.event=Object.freeze({pad:p.id,t_ms:this.last,speed_mm_s:speed,
            dwell_ms:track.ms,utilization:p.utilization});
        }
        return track;
      });
    }
    evaluate(f, now) {
      const {t_ms:t, pads:raw, phase, slip}=f, c=this.c;
      ok(num(t,0,Number.MAX_SAFE_INTEGER) && num(now,t,t+100) &&
        (this.received===undefined || now>=this.received), 'TIME');
      this.received=now;
      ok(this.last===null || (t>this.last && t-this.last<=100), 'GAP');
      ok(list(raw,16) && typeof slip==='boolean' && ['supported','free'].includes(phase), 'FORMAT');
      const dt=this.last===null ? 0 : (t-this.last)/1000;
      this.last=t;
      const pads=Array.from(raw,features);
      if (c.max_skew_ms!==undefined || raw.some(p=>p.t_ms!==undefined)) {
        ok(c.max_skew_ms!==undefined && raw.every((p,i)=>
          num(p.t_ms,Math.max(0,t-c.max_skew_ms,now-100),t) &&
          (!this.padTimes || p.t_ms>this.padTimes[i])), 'SYNC');
        this.padTimes=raw.map(p=>p.t_ms);
      }
      const names=pads.map(p=>p.id);
      ok(new Set(names).size===pads.length, 'DUPLICATE_ID');
      if (this.spec) ok(names.join()===this.spec.ids.join(), 'PAD_ORDER');
      const key=JSON.stringify(pads.map(p=>[p.id,p.rows,p.cols,p.pitch_mm]));
      ok(!this.geometry || this.geometry===key, 'GEOMETRY');
      this.geometry=key;
      const dynamic=f.load_N!==undefined;
      ok(this.dynamic===undefined || dynamic===this.dynamic,'LOAD_MODE');
      this.dynamic=dynamic;
      const load=dynamic ? f.load_N : c.load_N;
      if (load!==undefined) ok(num(load,0.01,1e5),'LOAD_VALUE');
      const e=c.uncertainty_N;
      const summary={pads,load_N:load??null};
      const stop=(state,reason)=>({...summary,state,reason,next_N:null});
      const limits=this.limits || pads.map(()=>c);
      const track=()=>{
        this.track(pads,phase);
        if(this.event){summary.motion_pad=this.event.pad;summary.motion_event=this.event;}
      };
      const skip=(state,why)=>{ track(); return stop(state,why); };
      if (slip) return skip('BLOCK','SLIP');
      if (pads.some((p,i)=>p.normal_N+e>=limits[i].limit_N || p.peak_Pa>=limits[i].limit_Pa))
        return skip('BLOCK','LIMIT');
      if (c.model==='observe' || pads.some(p=>p.tangent_N===null)) return skip('OBSERVE','NO_MODEL_OR_SHEAR');
      if (pads.some((p,i)=>(p.twist_Nmm!==null)!==(limits[i].radius!==undefined)))
        return skip('OBSERVE','TWIST_INCOMPLETE');
      if (pads.some(p=>p.normal_N-e<0.05)) return skip('BLOCK','CONTACT');
      const b=this.spec.shares;
      const q=pads.map((p,i)=>p.normal_N/b[i]);
      for (const [i,p] of pads.entries()) {
        const {mu}=limits[i];
        const capacity=mu*(p.normal_N-e);
        // Optional conservative linear sharing of the tangential budget.
        const twist=p.twist_Nmm===null ? 0 : Math.abs(p.twist_Nmm)/limits[i].radius;
        p.equivalent_N=p.tangent_N+twist+e;
        p.reserve_N=capacity-p.equivalent_N;
        p.utilization=p.equivalent_N/capacity;
        p.demand_N=c.factor*(Math.max(load*b[i]/2,p.tangent_N)+twist+e)/mu+e;
      }
      summary.critical_pad=pads.reduce((a,p)=>p.reserve_N<a.reserve_N ? p : a).id;
      const required_N=Math.max(...pads.map((p,i)=>p.demand_N/b[i]));
      const low=Math.min(...q), high=Math.max(...q);
      const block=reason=>({...stop('BLOCK',reason),required_N});
      track();
      if (high>1.1*low) return block('IMBALANCE');
      const up=pads.reduce((v,p)=>v+p.up_N,0);
      if (phase==='free' && (Math.abs(up-load)>0.1*load || pads.some(p=>p.up_N<0))) return block('LOAD');
      // Reject the entire balanced target if any participating pad has no room.
      if (pads.some((p,i)=>required_N*b[i]+e>=limits[i].limit_N ||
          p.peak_Pa*required_N/q[i]>=limits[i].limit_Pa)) return block('INFEASIBLE');
      if (pads.some(p=>p.reserve_N<=0)) return block('CONE');
      if (this.event) return block('MOTION_RISK');
      let state='HOLD';
      if (low < required_N-1e-9) state='RAISE';
      else if (phase==='supported' && low>1.05*required_N) state='TRIM';
      if (state==='TRIM' && b.some(weight=>weight*required_N-e<0.05)) return block('CONTACT_FLOOR');
      const step=c.rate_N_s*dt;
      const next_N=pads.map((p,i)=>{
        const diff=required_N-q[i];
        const delta=state==='RAISE' ? Math.max(0,Math.min(diff,step))
          : state==='TRIM' ? Math.max(diff,-step/4) : 0;
        return p.normal_N+delta*b[i];
      });
      return {...summary,state,required_N,next_N};
    }
  }
  return {features,Advisor};
})();
if (typeof module !== 'undefined') module.exports = Grip;
