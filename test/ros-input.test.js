const test=require('node:test');
const a=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {join}=require('node:path');
const {Monitor}=require('../src/monitor');
const fixture=require('../examples/mixed.json');
const {frames,...header}=fixture;
function convert(rows){
  return spawnSync('python3',['bridges/ros2_input.py','--convert-stdin'],{
    cwd:join(__dirname,'..'),encoding:'utf8',input:rows.map(x=>JSON.stringify(x)).join('\n')+'\n'
  });
}
test('ROS message conversion works without ROS, preserves sampling time and never trusts a remote clock',()=>{
  const p=convert([{...header,clock:'monotonic'},...frames]);a.equal(p.status,0,p.stderr);
  const lines=p.stdout.trim().split('\n').map(line=>JSON.parse(line));
  a.equal(lines[0].clock,'unknown');a.equal(lines[0].fixture,'ros2');a.equal(lines[3].t_ms,60);
  const m=new Monitor('stdin',0);m.ingest(lines.shift(),0);
  for(const [i,f] of lines.entries()){
    const s=m.ingest(f,1000+i*25);a.equal(s.health,'LIVE');a.equal(s.result.next_N,null);
    a.equal(s.result.state,'OBSERVE');a.equal(s.result.pads[0].normal_N,4);
  }
});
test('missing header, raw commands, invalid timestamps and snapshots are rejected',()=>{
  for(const rows of [[frames[0]],[header,{command:'move'}],[fixture],
    [header,{...frames[0],t_ms:-1}],[header,{...frames[0],t_ms:null}],[header]]){
    const p=convert(rows);a.notEqual(p.status,0);a.match(p.stderr,/bridge:/);
  }
});
