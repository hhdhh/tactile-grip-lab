// Synthetic pressure source and local replay. Not a dynamics solver.
'use strict';
const Lab = ((api, source) => {
  function frame(c,t,q,opts={}) {
    const tripod=c.model==='tripod', multi=c.model==='multifinger';
    const load=c.load_N+(opts.pour ? 1.5*Math.min(1,t/3000) : 0);
    const migration=opts.drift ? Math.max(0,Math.min(1,(t-500)/300)) : 0;
    const peelShift=opts.peel ? 2.4*Math.sin(Math.min(Math.PI/2,Math.max(0,(t-300)/700))) : 0;
    const specs=multi ? c.fingers.map(f=>({id:f.id,share:f.share,opp:f.side==='b'}))
      : (tripod ? ['T','I','M'] : ['L','R']).map((id,i)=>({id,share:tripod && i>0 ? 0.5 : 1,opp:i>0}));
    const pads=specs.map(({id,share,opp},i)=>{
      const d=1.25, k=opts.spot && !i ? 0.44 : 1;
      const x=7.5+(opp ? 1 : -1)*0.8+0.8*Math.sin(t/750+i);
      const y=11.5+1.2*Math.cos(t/950+i*2)+(multi ? (i>=2 ? 1.5*(i-1) : 0) : (i===2 ? 2 : 0))+(i===0 ? 5*migration : 0);
      let sum=0;
      const grid=Array.from({length:24},(_,r)=>Array.from({length:16},(_,col)=>{
        const dx=col-x+(r-y)*(opp ? -0.15 : 0.13);
        let v=Math.exp(-0.5*((dx/2.1)**2+((r-y)/3.4)**2)/(k*k));
        if (opts.peel && i===0) {
          const halo=0.45*Math.exp(-0.5*((dx/3.2)**2+((r-(y-peelShift))/4.5)**2));
          v=v+halo;
        }
        sum+=v;return v;
      }));
      const scale=q*share*1e6/(sum*d*d);
      const p_Pa=grid.map(row=>row.map(v=>v*scale));
      const side=opts.drift ? (opp ? -0.35*share : 0.35*share) : 0;
      const shear_N=opts.normalOnly ? null : [side,opts.supported ? 0 : load*share/2];
      return {id,pitch_mm:d,status:'ok',p_Pa,shear_N};
    });
    const out={t_ms:t,phase:opts.supported ? 'supported' : 'free',slip:!!opts.slip,pads};
    if (opts.pour) out.load_N=load;
    return out;
  }

  // One calibration and one clock domain per session. Reject further packets
  // after any decoding or timing fault, including faults before the advisor.
  class Session {
    constructor(header) {
      this.decode=source.adapter(header);
      this.controller=new api.Advisor(header.config);
    }
    push(raw,now_ms) {
      if (this.error) throw this.error;
      try {
        const frame=this.decode(raw);
        const result=this.controller.step(frame,now_ms);
        if (result.state==='FAULT') throw new Error(result.reason);
        return {frame,result};
      } catch(err) { this.error=err; throw err; }
    }
  }

  function open(data) {
    const session=new Session(data);
    if (!Array.isArray(data.frames) || !data.frames.length || data.frames.length>5000)
      throw new Error('RECORDING');
    const frames=[],results=[];
    for(const [i,raw] of data.frames.entries()) {
      try {
        const {frame,result}=session.push(raw,raw?.t_ms);
        frames.push(frame);results.push(result);
      } catch(err) { throw new Error(`frame ${i}: ${err.message}`); }
    }
    return {recording:{version:1,config:data.config,frames},results};
  }
  // Accept a normal JSON document or a one-line header followed by JSONL frames.
  function parse(text) {
    try { return JSON.parse(text); } catch { /* try line-delimited input */ }
    const lines=text.trimEnd().split(/\r?\n/,5002);
    if (lines.length<2 || lines.length>5001) throw new Error('RECORDING');
    const [header,...frames]=lines.map((line,i)=>{
      try { return JSON.parse(line); } catch { throw new Error(`line ${i+1}: JSON`); }
    });
    if (header?.frames!==undefined) throw new Error('HEADER_ONLY');
    return {...header,frames};
  }
  const replay=data=>open(data).results;
  // A supervised nearest-template baseline, deliberately isolated from advice.
  // Compare aligned load distributions, not RGB images or material identity.
  function imprint(f) {
    if (!Array.isArray(f?.pads) || !f.pads.length || f.pads.length>16) throw new Error('PADS');
    const info=Array.from(f.pads,api.features);
    if (new Set(info.map(p=>p.id)).size!==info.length) throw new Error('DUPLICATE_ID');
    if (info.some(p=>p.normal_N<0.05 || !p.area_mm2)) return null;
    const key=JSON.stringify(info.map(p=>[p.id,p.rows,p.cols,p.pitch_mm]));
    const maps=f.pads.map((pad,i)=>{
      const k=pad.pitch_mm**2*1e-6/info[i].normal_N;
      return Float64Array.from(pad.p_Pa.flat(),v=>v*k);
    });
    return {key,maps};
  }
  class Library {
    #entries=new Map();
    get size() { return this.#entries.size; }
    learn(label,f) {
      if (typeof label!=='string' || !label.trim() || label.length>48) throw new Error('LABEL');
      if (this.size>=12 && !this.#entries.has(label.trim())) throw new Error('FULL');
      const sample=imprint(f);
      if (!sample) throw new Error('NO_CONTACT');
      if (this.size && sample.key!==this.key) throw new Error('GEOMETRY');
      this.key=sample.key;
      this.#entries.set(label.trim(),sample.maps);
    }
    match(f) {
      if (!this.size) return {label:null,reason:'EMPTY'};
      const sample=imprint(f);
      if (!sample) return {label:null,reason:'NO_CONTACT'};
      if (sample.key!==this.key) return {label:null,reason:'GEOMETRY'};
      const scores=[];
      for (const [label,maps] of this.#entries) {
        let distance=0;
        maps.forEach((m,i)=>{
          let diff=0;
          for(let j=0;j<m.length;j++) diff+=Math.abs(m[j]-sample.maps[i][j]);
          distance=Math.max(distance,diff/2);
        });
        scores.push({label,distance});
      }
      scores.sort((a,b)=>a.distance-b.distance);
      const [first,second]=scores, distance=first.distance;
      if (distance>0.20) return {label:null,reason:'DISTANT',distance};
      if (second && second.distance-distance<0.05) return {label:null,reason:'AMBIGUOUS',distance};
      return first;
    }
  }
  return {frame,replay,open,parse,Session,Library};
})(typeof module!=='undefined' ? require('./grip') : Grip,
   typeof module!=='undefined' ? require('./input') : Taxels);
if (typeof module!=='undefined') module.exports=Lab;
