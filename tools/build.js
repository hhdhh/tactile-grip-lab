#!/usr/bin/env node
// One offline HTML, including the exact same estimator used by the CLI.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n');
const html=read('web/index.html').replace('<!-- STYLE -->',()=>`<style>${read('web/style.css')}</style>`)
  .replace('<!-- SCRIPTS -->',()=>['src/grip.js','src/input.js','src/lab.js','src/wrench.js','src/incipient.js','src/fingerprint.js','src/hand.js','src/physics.js','src/compliance.js','src/manipulation.js','src/texture.js','src/bimanual.js','src/semantic.js','src/health.js','src/visuotactile.js','src/assembly.js','src/estimator.js','src/cable.js','src/shield.js','src/thermal.js','src/exploration.js','src/worldmodel.js','src/transfer.js','src/lifecycle.js','web/view.js'].map(f=>`<script>\n${read(f)}</script>`).join('\n'));
if (process.argv.includes('--check')) {
  if (html!==read('demo.html')) throw new Error('Rebuild demo.html with node tools/build.js');
} else fs.writeFileSync(path.join(root,'demo.html'),html);
