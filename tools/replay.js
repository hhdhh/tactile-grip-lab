#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const {parse,replay}=require('../src/lab');
try {
  const file=process.argv[2];
  if (!file || !fs.statSync(file).isFile() || fs.statSync(file).size>10*1024*1024)
    throw new Error('Expected a JSON recording up to 10 MiB');
  const data=parse(fs.readFileSync(file,'utf8'));
  const rows=replay(data);
  rows.forEach((r,i)=>console.log(JSON.stringify({t_ms:data.frames[i].t_ms,...r})));
} catch(error) {
  console.error('Replay failed:',error.message);
  process.exitCode=1;
}
