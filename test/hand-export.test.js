'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {Monitor}=require('../src/monitor');
const Hand=require('../src/hand');
const root=path.resolve(__dirname,'..');

test('Python dexterous hand adapter streams all 5 vendor profiles cleanly into Monitor and Hand analyzer',()=>{
  for(const [arg,profileId,expectZones] of [
    ['inspire','inspire_rh56',7],
    ['allegro_uskin','allegro_uskin',4],
    ['paxini','paxini_dexh13',6],
    ['shadow','shadow_5f',5],
    ['dex3','unitree_dex3',4]
  ]){
    const p=spawnSync('python3',['bridges/hand_adapter.py','--hand',arg,'--frames','3','--hz','50'],
      {cwd:root,encoding:'utf8',timeout:4000});
    a.equal(p.status,0,p.stderr);
    const [head,...frames]=p.stdout.trim().split('\n').map(JSON.parse);
    a.equal(head.hand_profile,profileId);
    a.equal(frames.length,3);
    const m=new Monitor('stdin',0);
    m.ingest(head,frames[0].t_ms);
    let snap;
    for(const f of frames)snap=m.ingest(f,f.t_ms);
    a.equal(snap.health,'LIVE');
    a.equal(snap.frame.pads.length,expectZones);
    a.ok(['HOLD','RAISE'].includes(snap.result.state));
    const handReport=Hand.analyzeHand(profileId,snap.frame,snap.result);
    a.equal(handReport.zones.length,expectZones);
    a.ok(handReport.wrench && handReport.wrench.covered_axes===12);
  }
});

test('dataset exporter produces valid NumPy v1.0 .npy binary tensors and RLDS JSONL verifiable in Python',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tactile-ds-'));
  t.after(()=>{fs.rmSync(dir,{recursive:true,force:true});});
  const exp=spawnSync(process.execPath,['tools/export-dataset.js','examples/dexterous.json','--out-dir',dir],
    {cwd:root,encoding:'utf8'});
  a.equal(exp.status,0,exp.stderr);

  const meta=JSON.parse(fs.readFileSync(path.join(dir,'metadata.json'),'utf8'));
  a.deepEqual(meta.padded_shape,[4,5,3,2]);
  a.deepEqual(meta.mask_shape,[5,3,2]);
  const rlds=fs.readFileSync(path.join(dir,'episode.rlds.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  a.equal(rlds.length,4);
  a.equal(rlds[0].observation.fingerprint_10d.length,10);
  a.equal(rlds[3].advisor.reason,'CONE');

  // Verify exact NumPy v1.0 binary header & float32/uint8 payload in Python stdlib (no numpy required!).
  const pyCheck=`
import ast, struct, sys
def read_npy(path):
    with open(path, 'rb') as f:
        assert f.read(6) == b'\\x93NUMPY'
        major, minor = struct.unpack('BB', f.read(2))
        assert (major, minor) == (1, 0)
        hlen = struct.unpack('<H', f.read(2))[0]
        hdr = ast.literal_eval(f.read(hlen).decode('ascii').strip())
        raw = f.read()
    return hdr, raw
hdr, raw = read_npy(sys.argv[1])
assert hdr['descr'] == '<f4' and hdr['shape'] == (4, 5, 3, 2) and hdr['fortran_order'] is False
vals = struct.unpack('<' + 'f' * (4*5*3*2), raw)
assert abs(vals[0] - 40000.0) < 1e-2, vals[0]
mhdr, mraw = read_npy(sys.argv[2])
assert mhdr['descr'] == '|u1' and mhdr['shape'] == (5, 3, 2)
assert sum(mraw) == 4 + 6 + 6 + 4 + 4
print('NPY_OK')
`;
  const py=spawnSync('python3',['-c',pyCheck,path.join(dir,'tactile_pressure.npy'),path.join(dir,'tactile_mask.npy')],
    {encoding:'utf8'});
  a.equal(py.status,0,py.stderr);
  a.match(py.stdout,/NPY_OK/);
});
