#!/usr/bin/env node
// Line-delimited telemetry only. This process cannot drive an actuator.
'use strict';
const {Session}=require('../src/lab');
const {once}=require('node:events');
const limit=10*1024*1024;
let line=0,session;
async function consume(text){
  line++;
  if (Buffer.byteLength(text)>limit) throw new Error('LINE_SIZE');
  let row;
  try { row=JSON.parse(text); } catch { throw new Error('JSON'); }
  if (!session) {
    if (row?.frames!==undefined) throw new Error('HEADER_ONLY');
    session=new Session(row);
    return;
  }
  // Same clock as replay by default. A producer may supply an explicit receipt time.
  const {result,frame}=session.push(row,row?.now_ms===undefined ? row?.t_ms : row.now_ms);
  if(!process.stdout.write(JSON.stringify({t_ms:frame.t_ms,...result})+'\n')) await once(process.stdout,'drain');
}
async function main(){
  let pending='';
  process.stdin.setEncoding('utf8');
  for await(const chunk of process.stdin) {
    const lines=(pending+chunk).split('\n');pending=lines.pop();
    for(const text of lines) await consume(text);
    if(pending.length>limit) {line++;throw new Error('LINE_SIZE');}
  }
  if(pending)await consume(pending);
  if(line<2)throw new Error('EMPTY_STREAM');
}
main().catch(err=>{console.error(`line ${line}: ${err.message}`);process.exitCode=1;});
