'use strict';
// Transport supervision is independent of the force advisor. All local times
// are monotonic milliseconds supplied by the caller, including on silent ticks.
const {Session}=require('./lab');
const Wrench=require('./wrench');
const {IncipientDetector}=require('./incipient');
const Hand=require('./hand');
const {ComplianceAnalyzer}=require('./compliance');
const Health=require('./health');
const Semantic=require('./semantic');
const WorldModel=require('./worldmodel');

function summarizeArrayHealth(pads){
  if(!Array.isArray(pads) || !pads.length)return null;
  let worst=null, totalFaults=0;
  for(const pad of pads){
    const h=Health.analyzePad(pad);
    totalFaults+=h.fault_count;
    if(!worst || h.health_score<worst.health_score)worst=h;
  }
  return {
    worst_pad:worst.id,
    status:worst.status,
    health_score:worst.health_score,
    fault_count:totalFaults,
    faulty_ratio:worst.faulty_ratio,
    baseline_drift_Pa:worst.baseline_drift_Pa??0
  };
}
const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(o,k)).map(k=>[k,o[k]]));
function wireFrame(f){
  const pads=f.pads.map(p=>pick(p,['id','pitch_mm','status','p_Pa','shear_N','t_ms','twist_Nmm']));
  return {...pick(f,['t_ms','phase','slip','load_N','seq']),pads};
}

const check=(ok,code)=>{ if (!ok) throw new Error(code); };
const observation=c=>pick({...c,model:'observe'},['model','limit_N','limit_Pa','max_skew_ms','uncertainty_N']);
// Export only the calibration-independent, public portion of a session.
function publicConfig(c){
  const cfg=pick(c,['model','limit_N','limit_Pa','load_N','mu','factor','rate_N_s','max_skew_ms','uncertainty_N']);
  if(c.fingers)cfg.fingers=c.fingers.map(f=>pick(f,['id','side','share']));
  if(c.motion_guard)cfg.motion_guard=pick(c.motion_guard,['speed_mm_s','dwell_ms','utilization']);
  if(c.contacts)cfg.contacts=structuredClone(c.contacts); // validated by Advisor
  return cfg;
}
const timedOut=100;

class Monitor {
  constructor(source,now,{maxFrames=5000,maxBytes=8*1024*1024}={}){
    this.maxFrames=maxFrames;this.maxBytes=maxBytes;this.previous=null;
    this.receipts=[];this.fixture=null;this.lastBlock=null;this.clipStart=null;
    this.source=source;this.session=0;this.events=[];
    this.clock='unknown';this.health='WAIT';this.since=now;this.count=0;
    this.frame=null;this.result=null;this.clip=[];this.times=[];this.lost=null;this.seq=null;
    this.detector=new IncipientDetector({peel_speed_mm_s:3,dwell_frames:2});
    this.complianceAnalyzer=new ComplianceAnalyzer();
    this.worldModel=new WorldModel.TactileWorldModel({latency_ms:75});
    this.wrench=null;this.incipient=null;this.handProfile=null;this.hand=null;this.compliance=null;
    this.array_health=null;this.worldmodel=null;this.semantic=null;
  }
  note(kind,reason,now,extra=null){
    this.events.push({session:this.session,kind,reason,at_ms:now,frame_no:this.count,t_ms:this.frame?.t_ms??null,...(extra||{})});
    if(this.events.length>64)this.events.shift();
  }
  stop(health,reason,now){
    if(this.health===health && this.reason===reason)return;
    // A historical map remains inspectable after EOF/stall, never a control target.
    if(this.result)this.lastPads=this.result.pads.map(({demand_N,...p})=>p);
    this.health=health;this.reason=reason;this.result=null;this.wrench=null;this.incipient=null;this.hand=null;this.compliance=null;
    this.array_health=null;this.worldmodel=null;this.semantic=null;
    this.note(health,reason,now);
  }
  fail(reason,now){this.stop('FAULT',reason,now);}
  end(now){
    if(['WAIT','LIVE'].includes(this.health))this.stop('EOF','SOURCE_END',now);
    else this.note('EOF','SOURCE_END',now);
  }
  tick(now){
    if(this.health==='WAIT' && now-this.since>1000)this.stop('STALE','NO_SAMPLE',now);
    if(this.clock!=='replay' && this.health==='LIVE' && now-this.stamp>timedOut)this.stop('STALE','SILENCE',now);
  }
  start(header,now){
    check(header && header.frames===undefined && header.pads===undefined,'HEADER');
    check(!this.risk,'RISK_LATCH');
    if(this.session)check(!['LIVE','WAIT'].includes(this.health),'ACTIVE_HEADER');
    const epoch=header.epoch;
    if(this.session || epoch!==undefined)
      check(Number.isSafeInteger(epoch) && epoch>(this.epoch??0),'EPOCH');
    const clock=this.source==='file'?'replay':header.clock==='monotonic'?'monotonic':'unknown';
    const config=clock==='unknown'?observation(header.config):header.config;
    const input=new Session({...header,config});
    if(this.clip.length)this.previous=this.record();
    this.receipts=[];this.bytes=0;this.continuation=false;this.lastBlock=null;this.clipStart=null;
    this.fixture=['ros2','synthetic'].includes(header.fixture)?header.fixture:null;
    this.clock=clock;this.input=input;this.config=config.model==='observe'?observation(config):publicConfig(config);this.epoch=epoch;
    this.session++;this.count=0;this.since=now;this.health='WAIT';this.reason=null;
    this.frame=null;this.result=null;this.lastPads=null;this.clip=[];this.stamp=null;
    this.seq=null;this.lost=null;this.times=[];
    this.detector.reset();this.complianceAnalyzer.reset();
    this.worldModel=new WorldModel.TactileWorldModel({
      latency_ms:75,
      max_force_N:Number.isFinite(this.config.limit_N)?this.config.limit_N:12,
      peak_limit_kPa:Number.isFinite(this.config.limit_Pa)?this.config.limit_Pa/1000:180,
      max_rate_N_s:Number.isFinite(this.config.rate_N_s)?Math.max(this.config.rate_N_s,4):12,
      safety_factor:Number.isFinite(this.config.factor)?this.config.factor:1.25
    });
    this.wrench=null;this.incipient=null;this.hand=null;this.compliance=null;
    this.array_health=null;this.worldmodel=null;this.semantic=null;
    this.handProfile=typeof header.hand_profile==='string' && Object.hasOwn(Hand.PROFILES,header.hand_profile)?header.hand_profile:null;
    this.note('START','HEADER',now);
  }
  accept(row,now){
    check(row && row.epoch===this.epoch,'EPOCH');
    const seq=row.seq;
    if(seq!==undefined || this.seq!==null){
      check(Number.isSafeInteger(seq) && seq>=0 && (!this.count || this.seq!==null && seq>this.seq),'SEQUENCE');
    }
    // Only the native monotonic clock is allowed to time a live recommendation.
    const trusted=this.clock==='monotonic';
    const {frame,result}=this.input.push(row,trusted?now:row.t_ms);
    const clean=wireFrame(frame);
    const bytes=Buffer.byteLength(JSON.stringify(clean))+40;
    check(bytes<=this.maxBytes,'CAPTURE_SIZE');
    const rotated=this.clip.length>=this.maxFrames || bytes+this.bytes>this.maxBytes;
    if(rotated){
      this.previous=this.record();this.continuation=true;
      this.clip=[];this.receipts=[];this.bytes=0;this.clipStart=null;
    }
    this.count++;
    if(this.clipStart===null)this.clipStart=this.count;
    this.bytes+=bytes;this.receipts.push(now);
    this.frame=clean;this.result=result;
    this.wrench=Wrench.fromPlanarFrame(clean,result,this.config);
    this.incipient=this.detector.step(clean,result);
    this.compliance=this.complianceAnalyzer.step(clean,result);
    this.hand=this.handProfile?Hand.analyzeHand(this.handProfile,clean,result,{mu:this.config.mu,load_N:result.load_N??this.config.load_N}):null;
    this.array_health=summarizeArrayHealth(clean.pads);
    this.worldmodel=null;
    if(this.config.model!=='observe' && Number.isFinite(this.config.mu) && result?.pads?.length){
      const crit=result.pads.find(p=>p.id===result.critical_pad) || result.pads[0];
      if(crit && Number.isFinite(crit.normal_N) && Number.isFinite(crit.tangent_N)){
        const wmOut=this.worldModel.observe({
          t_ms:clean.t_ms,
          normal_N:crit.normal_N,
          shear_N:crit.tangent_N,
          mu_safe:this.config.mu,
          peak_kPa:crit.peak_Pa/1000,
          supported:clean.phase==='supported'
        });
        this.worldmodel={
          pad:crit.id,status:wmOut.status,tts_ms:wmOut.tts_ms,
          current_reserve_N:wmOut.current_reserve_N,
          min_hold_reserve_N:wmOut.min_hold_reserve_N,
          min_mpc_reserve_N:wmOut.min_mpc_reserve_N,
          recommended_N:wmOut.recommended_N,
          force_ceiling_N:wmOut.force_ceiling_N,
          trends:wmOut.trends
        };
      }
    }
    this.semantic=Semantic.tokenizeStep({
      result,
      analyses:{wrench:this.wrench,incipient:this.incipient,compliance:this.compliance,hand:this.hand},
      health:this.array_health,
      worldmodel:this.worldmodel
    });
    this.stamp=trusted?Math.min(frame.t_ms,...frame.pads.map(p=>p.t_ms??frame.t_ms)):now;
    this.health='LIVE';this.clip.push(this.frame);
    if(rotated)this.note('SEGMENT','HISTORY_BOUNDARY',now);
    if(seq!==undefined){
      const gap=this.seq===null?0:seq-this.seq-1;
      this.lost=(this.lost??0)+gap;this.seq=seq;
      if(gap)this.note('GAP','MISSING_SEQUENCE',now,{seq,missing:gap});
    }
    this.times.push(now);
    while(this.times.length>2048 || now-this.times[0]>1000)this.times.shift();
    if(result.motion_event && !this.risk)this.risk=result.motion_event;
    const block=result.state==='BLOCK'?result.reason:null;
    if(block && this.lastBlock!==block)this.note('BLOCK',block,now);
    this.lastBlock=block;
  }
  ingest(row,now){
    this.tick(now);
    try {
      if(row?.heartbeat===true && Object.keys(row).length===1)return this.snapshot(now);
      if(row?.config!==undefined)this.start(row,now);
      else if(!this.input)this.fail('HEADER',now);
      else if(['LIVE','WAIT'].includes(this.health))this.accept(row,now);
    } catch(err){this.fail(/^[A-Z_]+$/.test(err.message)?err.message:'FORMAT',now);}
    return this.snapshot(now);
  }
  record(which){
    if(which==='previous')return this.previous;
    if(!this.clip.length)return null;
    // A rolling suffix cannot reconstruct the original advisor history. Replay
    // it as observe-only, never as a fresh grasp with a cleared risk latch.
    const config=this.continuation?observation(this.config):this.config;
    return {version:1,config,frames:this.clip.slice(),capture:{source:this.source,
      session:this.session,first_frame_no:this.clipStart,fixture:this.fixture,clock:this.clock,
      continuation:this.continuation,received_ms:this.receipts.slice(),health:this.health,
      reason:this.reason,motion_event:this.risk??null}};
  }
  snapshot(now){
    this.tick(now);
    const ms=this.times.at(-1)-this.times[0];
    const hz=this.health==='LIVE' && ms>0 ? 1000*(this.times.length-1)/ms : 0;
    const prev=this.previous;
    const previous_range=prev?{session:prev.capture.session,first_frame_no:prev.capture.first_frame_no,
      last_frame_no:prev.capture.first_frame_no+prev.frames.length-1}:null;
    return {session:this.session,source:this.source,fixture:this.fixture,clock:this.clock,
      health:this.health,reason:this.reason??null,seq:this.seq,count:this.count,hz,lost:this.lost,
      age_ms:this.stamp==null?null:now-this.stamp,timeout_ms:timedOut,frame:this.frame,
      result:this.result,last_pads:this.lastPads??null,
      wrench:this.health==='LIVE'?this.wrench:null,
      incipient:this.health==='LIVE'?this.incipient:null,
      hand:this.health==='LIVE'?this.hand:null,
      compliance:this.health==='LIVE'?this.compliance:null,
      array_health:this.health==='LIVE'?this.array_health:null,
      worldmodel:this.health==='LIVE'?this.worldmodel:null,
      semantic:this.health==='LIVE'?this.semantic:null,
      events:this.events.slice(-8),recorded:this.clip.length,
      first_frame_no:this.clip.length?this.clipStart:null,continuation:!!this.continuation,
      previous:!!prev,previous_range,risk:this.risk??null};
  }
}
function locateEvent(recording,event){
  if(!recording || !Array.isArray(recording.frames) || !recording.frames.length)
    return {locatable:false,reason:'NO_RECORDING'};
  if(!event || !Number.isSafeInteger(event.frame_no) || event.frame_no<1)
    return {locatable:false,reason:'NO_FRAME'};
  const cap=recording.capture;
  if(cap && cap.session!==undefined && event.session!==cap.session)
    return {locatable:false,reason:'SESSION_MISMATCH'};
  const start=Number.isSafeInteger(cap?.first_frame_no) && cap.first_frame_no>=1 ? cap.first_frame_no : 1;
  const index=event.frame_no-start;
  if(index<0 || index>=recording.frames.length)
    return {locatable:false,reason:'OUT_OF_RANGE'};
  const frame=recording.frames[index];
  if(event.t_ms!=null && frame.t_ms!==event.t_ms)
    return {locatable:false,reason:'TIME_MISMATCH'};
  if(event.seq!=null && frame.seq!=null && frame.seq!==event.seq)
    return {locatable:false,reason:'SEQUENCE_MISMATCH'};
  return {locatable:true,index,clip_frame_no:index+1,frame_no:event.frame_no,t_ms:frame.t_ms};
}
module.exports={Monitor,locateEvent};
