// All producers supply a header, then raw packets. No device writes.
'use strict';
const fs=require('node:fs');
const {setTimeout:delay,setImmediate:yieldTurn}=require('node:timers/promises');
const Lab=require('./lab');
const monotonic=()=>Number(process.hrtime.bigint())/1e6;

async function readLines(stream,deliver,limit=1024*1024){
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let partial=[],length=0,count=0;
  function append(part){
    length+=part.length;
    if(length>limit)throw new Error('LINE_SIZE');
    if(part.length)partial.push(part);
    if(partial.length>256)partial=[Buffer.concat(partial)];
  }
  function flush(){
    let row;
    try {row=JSON.parse(decoder.decode(Buffer.concat(partial)));}
    catch {throw new Error('JSON');}
    length=0;partial=[];deliver(row);
  }
  for await(const chunk of stream){
    const buf=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
    let start=0,end;
    while((end=buf.indexOf(10,start))!==-1){
      append(buf.subarray(start,end));flush();start=end+1;
      if(++count%32===0)await yieldTurn();
    }
    append(buf.subarray(start));
  }
  if(length)flush();
}

async function replay(path,deliver,wait=delay,signal){
  if(!fs.statSync(path).isFile() || fs.statSync(path).size>10*1024*1024)throw new Error('FILE_SIZE');
  const {frames,...header}=Lab.parse(fs.readFileSync(path,'utf8'));
  if(!Array.isArray(frames)||!frames.length||frames.length>5000)throw new Error('RECORDING');
  deliver(header);
  let last;
  for(const f of frames){
    if(signal?.aborted)return;
    if(last!==undefined){
      const delta=f?.t_ms-last;
      if(!Number.isFinite(delta)||delta<=0||delta>100)throw new Error('GAP');
      await wait(delta,undefined,{signal});
      if(signal?.aborted)return;
    }
    deliver(f);last=f.t_ms;
  }
}
module.exports={monotonic,readLines,replay};
