// Decode hardware-neutral, row-major samples without inferring units.
'use strict';
const Taxels = (()=>{
  function check(valid,reason){ if (!valid) throw new Error(reason); }
  const size=x=>Number.isInteger(x) && x>=1 && x<=256;
  function decoder(spec) {
    const {id,rows,cols,pitch_mm:d,unit}=spec;
    check(typeof id==='string' && /^[A-Za-z0-9_-]{1,24}$/.test(id),'ID');
    check(size(rows) && size(cols) && Number.isFinite(d) && d>=0.001 && d<=1000,'GRID');
    check(['Pa','kPa','N','counts'].includes(unit),'UNIT');
    const {flip_x=false,flip_y=false,rotate_deg=0,full_scale}=spec;
    check(typeof flip_x==='boolean' && typeof flip_y==='boolean' && [0,90,180,270].includes(rotate_deg),'ORIENTATION');
    function coefficients(v,valid){
      const a=Array.isArray(v) ? Array.from(v) : Array(rows*cols).fill(v);
      check(a.length===rows*cols && a.every(x=>Number.isFinite(x) && valid(x)),'CALIBRATION');
      return a;
    }
    function parseTable(t){
      check(Array.isArray(t) && t.length>=2 && t.length<=256,'CALIBRATION');
      const out=[];
      for(let k=0;k<t.length;k++){
        const pair=t[k];
        check(Array.isArray(pair) && pair.length===2,'CALIBRATION');
        const [c,p]=pair;
        check(Number.isFinite(c) && c>=0 && c<full_scale && Number.isFinite(p) && p>=0 && p<=1e9,'CALIBRATION');
        if(k>0)check(c>out[k-1][0] && p>=out[k-1][1],'CALIBRATION');
        out.push([c,p]);
      }
      return out;
    }
    function interp(table,v){
      check(v>=table[0][0],'BELOW_ZERO');
      check(v<=table[table.length-1][0],'OUT_OF_RANGE');
      let lo=0,hi=table.length-1;
      while(hi-lo>1){
        const mid=(lo+hi)>>1;
        if(table[mid][0]<=v)lo=mid;else hi=mid;
      }
      const [c0,p0]=table[lo],[c1,p1]=table[hi];
      return p0+(v-c0)*(p1-p0)/(c1-c0);
    }
    let zero,gain,luts;
    if (unit==='counts') {
      check(Number.isSafeInteger(full_scale) && full_scale>0,'CALIBRATION');
      const hasLut='lut' in spec, hasLin='zero' in spec || 'Pa_per_count' in spec;
      check(hasLut!==hasLin,'CALIBRATION');
      if (hasLut) {
        check(Array.isArray(spec.lut) && spec.lut.length>0,'CALIBRATION');
        if (Array.isArray(spec.lut[0]) && Array.isArray(spec.lut[0][0])) {
          check(spec.lut.length===rows*cols,'CALIBRATION');
          luts=spec.lut.map(parseTable);
        } else {
          const shared=parseTable(spec.lut);
          luts=Array(rows*cols).fill(shared);
        }
      } else {
        zero=coefficients(spec.zero,v=>v>=0 && v<full_scale);
        gain=coefficients(spec.Pa_per_count,v=>v>0);
      }
    } else check(!['zero','Pa_per_count','full_scale','lut'].some(k=>k in spec),'CALIBRATION');
    const scale=unit==='N' ? 1e6/(d*d) : unit==='kPa' ? 1000 : 1;
    const outRows=rotate_deg===90||rotate_deg===270 ? cols : rows;
    const outCols=rotate_deg===90||rotate_deg===270 ? rows : cols;
    return pad=>{
      check(pad?.id===id,'PAD_ORDER');
      const {status,values,shear_N}=pad;
      check(status==='ok','SENSOR');
      check(Array.isArray(values) && values.length===rows*cols,'LENGTH');
      const base=Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>{
        const index=(flip_y ? rows-1-r : r)*cols+(flip_x ? cols-1-c : c);
        const v=values[index];
        check(Number.isFinite(v) && v>=0,'VALUE');
        if (unit!=='counts') return v*scale;
        check(Number.isSafeInteger(v),'VALUE');
        check(v<full_scale,'SATURATED');
        if (luts) return interp(luts[index],v);
        check(v>=zero[index],'BELOW_ZERO');
        return (v-zero[index])*gain[index];
      }));
      const p_Pa=rotate_deg===0 ? base : Array.from({length:outRows},(_,r)=>Array.from({length:outCols},(_,c)=>
        rotate_deg===90 ? base[rows-1-c][r] :
        rotate_deg===180 ? base[rows-1-r][cols-1-c] : base[c][cols-1-r]));
      return {id,status,pitch_mm:d,p_Pa,shear_N:shear_N??null,t_ms:pad.t_ms,twist_Nmm:pad.twist_Nmm};
    };
  }

  function adapter(header) {
    check(header && typeof header==='object','RECORDING');
    if (header.format===undefined && header.version===1) return f=>f;
    check(header.format==='taxels/1' && header.version===undefined,'RECORDING');
    const {layout}=header;
    check(Array.isArray(layout) && layout.length>0 && layout.length<=16,'LAYOUT');
    const convert=Array.from(layout,decoder);
    return f=>{
      check(Array.isArray(f?.pads) && f.pads.length===convert.length,'PAD_COUNT');
      const pads=convert.map((fn,i)=>fn(f.pads[i]));
      return {...f,pads};
    };
  }
  return {adapter};
})();
if (typeof module!=='undefined') module.exports=Taxels;
