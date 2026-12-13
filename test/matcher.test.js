'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {Library,frame}=require('../src/lab');
const x={model:'pinch',load_N:3};
const f=(q=4,opts={})=>frame(x,0,q,opts);
test('imprint comparison ignores overall pressure scale and abstains on ties',()=>{
  const bank=new Library();
  bank.learn('wide',f());bank.learn('narrow',f(4,{spot:true}));
  a.equal(bank.match(f(3)).label,'wide');
  a.equal(bank.match(f(2,{spot:true})).label,'narrow');
  bank.learn('second wide',f());
  const tied=bank.match(f());a.equal(tied.label,null);a.equal(tied.reason,'AMBIGUOUS');
});
test('reject empty, mismatched, unknown and invalid examples; store copies only',()=>{
  const bank=new Library(), input=f();
  a.equal(bank.match(input).reason,'EMPTY');
  bank.learn('mug',input);input.pads[0].p_Pa[0][0]=1e6;
  a.equal(bank.match(f()).label,'mug');
  a.equal(bank.match(f(4,{spot:true})).reason,'DISTANT');
  a.equal(bank.match(f(0)).reason,'NO_CONTACT');
  const mismatch=f();mismatch.pads[0].pitch_mm=9;
  a.equal(bank.match(mismatch).reason,'GEOMETRY');
  a.throws(()=>bank.learn('bad',f(0)));
  a.throws(()=>bank.learn('mug',mismatch));
  a.throws(()=>bank.learn('',f()));
});
