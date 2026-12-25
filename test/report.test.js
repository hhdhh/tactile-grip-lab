'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {generateReportHtml,buildCrossSensorPca}=require('../tools/report');
const root=path.resolve(__dirname,'..');

test('report generator produces self-contained CSP-safe SVG research dashboard and protects existing files',t=>{
  const html=generateReportHtml();
  a.ok(html.includes('<svg'));
  a.ok(html.includes('多策略最高峰压对比'));
  a.ok(html.includes('跨传感器物理触觉指纹 2D PCA 空间投影'));
  a.ok(!html.includes('<script'));
  const pca=buildCrossSensorPca();
  a.equal(pca.points.length,8);

  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tactile-report-'));
  const dest=path.join(dir,'report.html');
  t.after(()=>{fs.rmSync(dir,{recursive:true,force:true});});

  const ok=spawnSync(process.execPath,['tools/report.js','--out',dest],{cwd:root,encoding:'utf8'});
  a.equal(ok.status,0,ok.stderr);
  a.ok(fs.statSync(dest).size > 3000);

  // Refuses silent overwrite without --force.
  const deny=spawnSync(process.execPath,['tools/report.js','--out',dest],{cwd:root,encoding:'utf8'});
  a.notEqual(deny.status,0);
});
