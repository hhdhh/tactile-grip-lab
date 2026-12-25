'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const Wrench=require('../src/wrench');
const {Advisor}=require('../src/grip');
const Lab=require('../src/lab');
const near=(x,y,eps=1e-4)=>a.ok(Math.abs(x-y)<eps,`${x} != ${y}`);

test('symmetric pinch at zero CoM offset is 3D balanced with conservative 8-sided inscribed cone',()=>{
  const contacts=[
    {id:'L',pos_mm:[-35,0,0],normal:[1,0,0],normal_N:4,shear_N:[0,1.4715],mu:0.6},
    {id:'R',pos_mm:[35,0,0],normal:[-1,0,0],normal_N:4,shear_N:[0,1.4715],mu:0.6}
  ];
  const r=Wrench.analyzeWrench(contacts,{com_mm:[0,0,0],external_force_N:[0,0,-2.943]});
  a.equal(r.status,'BALANCED');
  near(r.force_residual_mag_N,0,1e-6);
  near(r.torque_residual_mag_Nmm,0,1e-6);
  // Inscribed octagon factor cos(pi/8) ≈ 0.92388 is strictly smaller than circular cone 1.0.
  near(r.inscribed_factor,Math.cos(Math.PI/8),1e-6);
  a.ok(r.min_inscribed_margin_N < r.contacts[0].cone_margin_N);
  // Two hard point contacts along X cannot resist spin around the pinch axis (±Mx) -> 10/12 axes.
  a.equal(r.covered_axes,10);a.match(r.weakest_axis,/^[+-]Mx$/);
  // Adding soft-finger torsional friction closes the remaining ±Mx axes -> 12/12 axes.
  const soft=Wrench.analyzeWrench(contacts.map(c=>({...c,torsion_radius_mm:8})),{com_mm:[0,0,0],external_force_N:[0,0,-2.943]});
  a.equal(soft.covered_axes,12);a.ok(soft.min_axis_capacity_N>0);
});

test('30 mm eccentric CoM offset reproduces the 88.29 N·mm tipping torque blind spot from DESIGN.md',()=>{
  // Planar pinch sees identical normal/shear and thinks reserve is +0.93 N,
  // while 3D wrench analysis detects the exact 2.943 N * 30 mm = 88.29 N·mm tipping torque!
  const contacts=[
    {id:'L',pos_mm:[-35,0,0],normal:[1,0,0],normal_N:4,shear_N:[0,1.4715],mu:0.6},
    {id:'R',pos_mm:[35,0,0],normal:[-1,0,0],normal_N:4,shear_N:[0,1.4715],mu:0.6}
  ];
  const r=Wrench.analyzeWrench(contacts,{com_mm:[0,30,0],external_force_N:[0,0,-2.943]});
  a.equal(r.status,'TIPPING_RISK');
  a.equal(r.reason,'UNBALANCED_TORQUE');
  near(r.torque_residual_mag_Nmm,2.943*30,0.05);
  near(r.residual_torque_Nmm[0],-2.943*30,0.05);
});

test('missing shear degrades cleanly to OBSERVE; cone violation flags SLIP_RISK',()=>{
  const noShear=[
    {id:'L',pos_mm:[-35,0,0],normal:[1,0,0],normal_N:4,shear_N:null,mu:0.6},
    {id:'R',pos_mm:[35,0,0],normal:[-1,0,0],normal_N:4,shear_N:[0,1.4715],mu:0.6}
  ];
  const obs=Wrench.analyzeWrench(noShear,{external_force_N:[0,0,-2.943]});
  a.equal(obs.status,'OBSERVE');a.equal(obs.reason,'SHEAR_INCOMPLETE');

  const slip=[
    {id:'L',pos_mm:[-35,0,0],normal:[1,0,0],normal_N:4,shear_N:[0,2.6],mu:0.6},
    {id:'R',pos_mm:[35,0,0],normal:[-1,0,0],normal_N:4,shear_N:[0,0.343],mu:0.6}
  ];
  const bad=Wrench.analyzeWrench(slip,{external_force_N:[0,0,-2.943]});
  a.equal(bad.status,'SLIP_RISK');a.equal(bad.weakest_contact,'L');
});

test('fromPlanarFrame bridges pinch, tripod and 5-finger multifinger frames into 3D analysis',()=>{
  const cfg={model:'multifinger',fingers:[
    {id:'T',side:'a',share:1},{id:'I',side:'b',share:0.35},{id:'M',side:'b',share:0.3},
    {id:'R',side:'b',share:0.2},{id:'P',side:'b',share:0.15}
  ],load_N:2.943,mu:0.6,factor:1.4,limit_N:8,limit_Pa:120000,rate_N_s:2};
  const f=Lab.frame(cfg,0,4);
  const res=new Advisor(cfg).step(f,0);
  const w0=Wrench.fromPlanarFrame(f,res,cfg,{com_offset_mm:[0,0,0]});
  const w30=Wrench.fromPlanarFrame(f,res,cfg,{com_offset_mm:[0,30,0]});
  a.equal(w0.contacts.length,5);
  a.ok(w30.torque_residual_mag_Nmm > w0.torque_residual_mag_Nmm + 70);
  a.equal(w30.status,'TIPPING_RISK');
});
