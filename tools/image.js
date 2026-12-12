#!/usr/bin/env node
// Numerical PNG, not a rendering. Decode in unchanged 16-bit mode, multiply by 10 Pa.
'use strict';
const {crc32,deflateSync}=require('node:zlib');
const fs=require('node:fs');
const {replay}=require('../src/lab');
function u32(n) { const b=Buffer.alloc(4);b.writeUInt32BE(n);return b; }
function chunk(type,data) {
  const body=Buffer.concat([Buffer.from(type),data]);
  return Buffer.concat([u32(data.length),body,u32(crc32(body))]);
}
function encode(grid) {
  const h=grid.length,w=grid[0].length;
  if (!w || !h || w>256 || h>256) throw new Error('Invalid dimensions');
  const header=Buffer.concat([u32(w),u32(h),Buffer.from([16,0,0,0,0])]);
  const stride=1+2*w, data=Buffer.alloc(h*stride); // zero filter byte per row
  for (let y=0;y<h;y++) {
    if(grid[y].length!==w)throw new Error('Invalid row');
    for(let x=0;x<w;x++){
      const p=grid[y][x];
      if(!Number.isFinite(p)||p<0||p>655350)throw new Error('Out of 16-bit pressure range');
      data.writeUInt16BE(Math.round(p/10),y*stride+1+x*2);
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))]);
}
module.exports={encode};
if (require.main===module) {
  try {
    const [file,index,id,dest]=process.argv.slice(2);
    if(!dest || !/^[0-9]+$/.test(index) || !fs.statSync(file).isFile() || fs.statSync(file).size>10*1024*1024)
      throw new Error('Usage: node tools/image.js input.json frameIndex padID output.png');
    const record=JSON.parse(fs.readFileSync(file,'utf8'));
    replay(record);
    const frame=record.frames[Number(index)],pad=frame?.pads.find(p=>p.id===id);
    if (!pad) throw new Error('No such frame or pad');
    fs.writeFileSync(dest,encode(pad.p_Pa),{flag:'wx'});
    console.log(JSON.stringify({id,t_ms:frame.t_ms,pitch_mm:pad.pitch_mm,Pa_per_code:10}));
  } catch(err) {console.error(err.message); process.exitCode=1;}
}
