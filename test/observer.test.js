'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {Receiver,describeEventLocation}=require('../web/live');
const sample={instance:'a',session:1,source:'stdin',clock:'monotonic',health:'LIVE',
  seq:1,count:1,timeout_ms:100,age_ms:8,sent_ms:900,frame:{t_ms:12},result:{state:'HOLD',next_N:[4,4]}};
test('heartbeats and old deliveries cannot extend advice; only a fresh frame restores it',()=>{
  const r=new Receiver();a.equal(r.inspect(0).health,'DISCONNECTED');
  r.receive(sample,10,905);a.deepEqual(r.inspect(15).advice,[4,4]);
  r.receive(sample,50,905);a.equal(r.inspect(98).health,'STALE');a.equal(r.inspect(99).advice,null);
  r.receive({...sample,count:2},102,1100);a.equal(r.inspect(103).advice,null);
  r.receive({...sample,count:3},110,910);a.deepEqual(r.inspect(115).advice,[4,4]);
  r.disconnect();a.equal(r.inspect(117).advice,null);r.receive({...sample,count:3},118,910);
  a.equal(r.inspect(119).advice,null);
  r.receive({...sample,count:4},120,905);a.deepEqual(r.inspect(121).advice,[4,4]);
});
test('pause, EOF, missing shear, block, stale, unknown clocks always withdraw advice',()=>{
  const r=new Receiver();r.receive(sample,0,900);a.equal(r.inspect(10,true).advice,null);
  for(const patch of [{health:'FAULT'},{health:'EOF'},{health:'STALE'},{clock:'unknown'},
    {result:{state:'BLOCK',next_N:[4,4]}},{result:{state:'OBSERVE',next_N:null}},{age_ms:null},{sent_ms:1500}]){
    const client=new Receiver();client.receive({...sample,...patch},5,910);a.equal(client.inspect(6).advice,null);
  }
  r.receive({...sample,health:'STALE',result:null},20,920);
  r.receive(sample,22,922);a.equal(r.inspect(24).advice,null);
});
test('session changes drop history; previous identifiers cannot replace newer samples',()=>{
  const r=new Receiver();r.receive({...sample,count:55},0,900);
  r.receive({...sample,session:2,count:0,frame:null,result:null,health:'WAIT'},1,901);
  r.receive(sample,2,902);a.equal(r.inspect(3).sample.session,2);a.equal(r.inspect(3).sample.frame,null);
  r.receive({...sample,instance:'b'},10,910);a.equal(r.inspect(11).sample.instance,'b');
});

test('a dead connection cannot restart its lease via a same-count heartbeat',()=>{
  const r=new Receiver();r.receive(sample,1,900);a.equal(r.inspect(1700).health,'DISCONNECTED');
  r.receive(sample,1701,902);a.equal(r.inspect(1701).advice,null);
  const x=new Receiver();x.receive({...sample,clock:'replay'},50,900);a.equal(x.inspect(51).advice,null);
});
test('late snapshots from a retired server instance cannot revive a previous trial',()=>{
  const r=new Receiver();r.receive(sample,1,900);
  r.receive({...sample,instance:'b',health:'WAIT',count:0,frame:null,result:null},30,920);
  r.receive({...sample,count:2},35,930);a.equal(r.inspect(36).sample.instance,'b');a.equal(r.inspect(36).advice,null);
});

test('event location description separates current clip, continuation offset, previous clip and unlocatable events',()=>{
  const curSnap={session:1,recorded:2,first_frame_no:1,continuation:false,previous_range:null};
  const noFrame=describeEventLocation(curSnap,{session:1,kind:'START',reason:'HEADER',frame_no:0,t_ms:null});
  a.equal(noFrame.locatable,false);a.equal(noFrame.reason,'NO_FRAME');a.match(noFrame.badge,/尚无帧/);a.match(noFrame.hint,/不可定位/);

  const gap=describeEventLocation(curSnap,{session:1,kind:'GAP',reason:'MISSING_SEQUENCE',frame_no:2,t_ms:35,seq:7,missing:2});
  a.equal(gap.locatable,true);a.equal(gap.clip_frame_no,2);a.match(gap.badge,/第 2 帧/);a.match(gap.detail,/源序号 7/);a.match(gap.detail,/缺失 2 帧/);

  const contSnap={session:1,recorded:2,first_frame_no:3,continuation:true,
    previous_range:{session:1,first_frame_no:1,last_frame_no:2}};
  const inCont=describeEventLocation(contSnap,{session:1,kind:'GAP',reason:'MISSING_SEQUENCE',frame_no:3,t_ms:60,seq:9,missing:1});
  a.equal(inCont.locatable,true);a.equal(inCont.clip_frame_no,1);a.match(inCont.hint,/当前片段第 1 帧/);
  const inPrev=describeEventLocation(contSnap,{session:1,kind:'GAP',reason:'MISSING_SEQUENCE',frame_no:2,t_ms:35,seq:7,missing:2});
  a.equal(inPrev.locatable,false);a.equal(inPrev.in_previous,true);a.match(inPrev.hint,/上一段/);a.match(inPrev.hint,/不可定位/);

  const nextSess={session:2,recorded:2,first_frame_no:1,continuation:false,
    previous_range:{session:1,first_frame_no:3,last_frame_no:4}};
  const staleSessPrev=describeEventLocation(nextSess,{session:1,kind:'GAP',reason:'MISSING_SEQUENCE',frame_no:3,t_ms:60,seq:9,missing:1});
  a.equal(staleSessPrev.locatable,false);a.equal(staleSessPrev.in_previous,true);a.match(staleSessPrev.hint,/上一段/);
  const staleSessGone=describeEventLocation(nextSess,{session:1,kind:'GAP',reason:'MISSING_SEQUENCE',frame_no:2,t_ms:35,seq:7,missing:2});
  a.equal(staleSessGone.locatable,false);a.equal(staleSessGone.in_previous,false);a.match(staleSessGone.hint,/不可定位/);
});
