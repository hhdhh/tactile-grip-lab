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
    const {flip_x=false,flip_y=false,full_scale}=spec;
    check(typeof flip_x==='boolean' && typeof flip_y==='boolean','ORIENTATION');
    function coefficients(v,valid){
      const a=Array.isArray(v) ? Array.from(v) : Array(rows*cols).fill(v);
      check(a.length===rows*cols && a.every(x=>Number.isFinite(x) && valid(x)),'CALIBRATION');
      return a;
    }
    let zero,gain;
    if (unit==='counts') {
      check(Number.isSafeInteger(full_scale) && full_scale>0,'CALIBRATION');
      zero=coefficients(spec.zero,v=>v>=0 && v<full_scale);
      gain=coefficients(spec.Pa_per_count,v=>v>0);
    } else check(!['zero','Pa_per_count','full_scale'].some(k=>k in spec),'CALIBRATION');
    const scale=unit==='N' ? 1e6/(d*d) : unit==='kPa' ? 1000 : 1;
    return pad=>{
      check(pad?.id===id,'PAD_ORDER');
      const {status,values,shear_N}=pad;
      check(status==='ok','SENSOR');
      check(Array.isArray(values) && values.length===rows*cols,'LENGTH');
      const p_Pa=Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>{
        const index=(flip_y ? rows-1-r : r)*cols+(flip_x ? cols-1-c : c);
        const v=values[index];
        check(Number.isFinite(v) && v>=0,'VALUE');
        if (unit!=='counts') return v*scale;
        check(Number.isSafeInteger(v),'VALUE');
        check(v<full_scale,'SATURATED');
        check(v>=zero[index],'BELOW_ZERO');
        return (v-zero[index])*gain[index];
      }));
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
