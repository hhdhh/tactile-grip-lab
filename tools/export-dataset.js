#!/usr/bin/env node
// Zero-dependency ML / VLA tactile dataset exporter.
// Converts v1 or taxels/1 recordings into standard NumPy v1.0 (.npy) tensors + RLDS/LeRobot JSONL.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const Lab=require('../src/lab');
const Wrench=require('../src/wrench');
const {IncipientDetector}=require('../src/incipient');
const Fingerprint=require('../src/fingerprint');

// Pure-JS NumPy .npy format v1.0 encoder (compatible with numpy.load / torch.from_numpy).
function encodeNpy(typedArray,shape,descr){
  const shapeStr=shape.length===1?`(${shape[0]},)`:`(${shape.join(', ')})`;
  const dict=`{'descr': '${descr}', 'fortran_order': False, 'shape': ${shapeStr}, }`;
  const prefixLen=10; // 6 magic + 2 version + 2 header_len
  const padLen=(64-((prefixLen+dict.length+1)%64))%64;
  const headerStr=dict+' '.repeat(padLen)+'\n';
  const headerBuf=Buffer.from(headerStr,'ascii');
  const preamble=Buffer.alloc(10);
  preamble.write('\x93NUMPY',0,'latin1');
  preamble[6]=1;preamble[7]=0;
  preamble.writeUInt16LE(headerBuf.length,8);
  const dataBuf=Buffer.from(typedArray.buffer,typedArray.byteOffset,typedArray.byteLength);
  return Buffer.concat([preamble,headerBuf,dataBuf]);
}

function buildDataset(data){
  const {recording,results}=Lab.open(data);
  const {config,frames}=recording;
  const T=frames.length, P=frames[0].pads.length;
  const maxH=Math.max(...frames[0].pads.map(p=>p.p_Pa.length));
  const maxW=Math.max(...frames[0].pads.map(p=>p.p_Pa[0].length));

  const pressure=new Float32Array(T*P*maxH*maxW);
  const mask=new Uint8Array(P*maxH*maxW);
  const padShapes=frames[0].pads.map((pad,pi)=>{
    const h=pad.p_Pa.length, w=pad.p_Pa[0].length;
    for(let r=0;r<h;r++)for(let c=0;c<w;c++)mask[pi*maxH*maxW+r*maxW+c]=1;
    return {id:pad.id,rows:h,cols:w,pitch_mm:pad.pitch_mm};
  });

  const det=new IncipientDetector();
  const rlds=[];
  for(let ti=0;ti<T;ti++){
    const f=frames[ti], res=results[ti];
    for(let pi=0;pi<P;pi++){
      const grid=f.pads[pi].p_Pa;
      const base=(ti*P+pi)*maxH*maxW;
      for(let r=0;r<grid.length;r++)for(let c=0;c<grid[0].length;c++){
        pressure[base+r*maxW+c]=grid[r][c];
      }
    }
    const w=Wrench.fromPlanarFrame(f,res,config);
    const inc=det.step(f,res);
    const fp=Fingerprint.extractFrame(f);
    rlds.push({
      step:ti,
      t_ms:f.t_ms,
      phase:f.phase,
      slip_flag:f.slip,
      observation:{
        pad_features:res.pads.map(p=>({
          id:p.id,normal_N:p.normal_N,peak_Pa:p.peak_Pa,area_mm2:p.area_mm2,
          cop_mm:p.cop_mm,shear_N:p.shear_N,twist_Nmm:p.twist_Nmm,
          reserve_N:p.reserve_N??null,utilization:p.utilization??null
        })),
        fingerprint_10d:fp?fp.vector.map(x=>Number(x.toFixed(5))):null
      },
      diagnostics:{
        wrench_3d:{status:w.status,torque_residual_mag_Nmm:Number(w.torque_residual_mag_Nmm.toFixed(3)),
          covered_axes:w.covered_axes,min_inscribed_margin_N:w.min_inscribed_margin_N},
        incipient:{stage:inc.stage,score:inc.score,peak_pad:inc.peak_pad}
      },
      advisor:{
        model:config.model,
        state:res.state,
        reason:res.reason??null,
        required_N:res.required_N??null,
        next_N:res.next_N
      },
      safety:{hardware_validated:false,next_N_null_means_no_advice:true}
    });
  }

  return {
    pressureNpy:encodeNpy(pressure,[T,P,maxH,maxW],'<f4'),
    maskNpy:encodeNpy(mask,[P,maxH,maxW],'|u1'),
    rldsText:rlds.map(row=>JSON.stringify(row)).join('\n')+'\n',
    metadata:{
      format:'tactile-grip-lab-dataset/1',
      source_model:config.model,
      frames:T,pads:P,padded_shape:[T,P,maxH,maxW],
      pressure_dtype:'float32',pressure_unit:'Pa',
      mask_shape:[P,maxH,maxW],mask_dtype:'uint8',
      pad_layouts:padShapes,
      fingerprint_features:Fingerprint.FEATURE_NAMES,
      hardware_validated:false
    }
  };
}

function main(){
  const args=process.argv.slice(2);
  let input=null, outDir=null, force=false;
  for(let i=0;i<args.length;i++){
    if(args[i]==='--out-dir' && args[i+1])outDir=path.resolve(args[++i]);
    else if(args[i]==='--force')force=true;
    else if(!args[i].startsWith('-') && !input)input=args[i];
    else throw new Error('Usage: node tools/export-dataset.js <recording.json|jsonl> --out-dir <DIR> [--force]');
  }
  if(!input || !outDir)throw new Error('Usage: node tools/export-dataset.js <recording.json|jsonl> --out-dir <DIR> [--force]');
  if(fs.existsSync(outDir) && !force && fs.readdirSync(outDir).length>0)
    throw new Error(`Refusing to overwrite non-empty directory: ${outDir} (pass --force)`);
  const data=Lab.parse(fs.readFileSync(input,'utf8'));
  const ds=buildDataset(data);
  fs.mkdirSync(outDir,{recursive:true});
  fs.writeFileSync(path.join(outDir,'tactile_pressure.npy'),ds.pressureNpy);
  fs.writeFileSync(path.join(outDir,'tactile_mask.npy'),ds.maskNpy);
  fs.writeFileSync(path.join(outDir,'episode.rlds.jsonl'),ds.rldsText,'utf8');
  fs.writeFileSync(path.join(outDir,'metadata.json'),JSON.stringify(ds.metadata,null,2)+'\n','utf8');
  console.log(`exported dataset to ${outDir}: shape=${JSON.stringify(ds.metadata.padded_shape)} (${ds.metadata.frames} steps)`);
}

if(require.main===module){
  try {main();}
  catch(err){console.error('Export failed:',err.message);process.exitCode=1;}
}
module.exports={encodeNpy,buildDataset};
