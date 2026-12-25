// Tactile Grip Lab | MIT | Multi-Vendor Dexterous Hand Profiles, Grasp Taxonomy &
// Read-Only Underactuated Tendon-Conflict Analyzer.
// Nominal open-source reference topologies — verify against your unit's datasheet before hardware trials.
'use strict';
const Hand = ((wrenchApi) => {
  const PROFILES = Object.freeze({
    inspire_rh56: Object.freeze({
      id: 'inspire_rh56',
      name: '因时 RH56 风格（6-DOF 五指+掌心）',
      short: 'Inspire RH56',
      dof: 6,
      underactuated: true,
      note: 'Nominal 6-DOF underactuated reference topology (5 fingers + coupled index phalanx + palm). Verify datasheet before hardware use.',
      actuators: {
        thumb_flex: {name: '拇指屈曲', max_torque_Nmm: 180},
        index: {name: '食指耦合肌腱', max_torque_Nmm: 160},
        middle: {name: '中指肌腱', max_torque_Nmm: 150},
        ring: {name: '无名指肌腱', max_torque_Nmm: 130},
        pinky: {name: '小指肌腱', max_torque_Nmm: 110}
      },
      zones: [
        {id: 'T', name: '拇指尖', role: 'thumb', side: 'a', share: 0.65, actuator: 'thumb_flex', arm_mm: 18,
          limit_N: 8, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 9, grid: [12, 8, 1.5], ui_xy: [0.18, 0.52], pos_mm: [-35, 8, 2], normal: [1, 0, 0]},
        {id: 'Palm', name: '大鱼际掌心', role: 'palm', side: 'a', share: 0.35, actuator: null, arm_mm: 0,
          limit_N: 12, limit_Pa: 120000, mu: 0.60, torsion_radius_mm: 14, grid: [12, 12, 2.5], ui_xy: [0.46, 0.74], pos_mm: [-35, -10, -8], normal: [1, 0, 0]},
        {id: 'I', name: '食指尖', role: 'finger', side: 'b', share: 0.30, actuator: 'index', arm_mm: 22,
          limit_N: 4.5, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 7, grid: [12, 8, 1.5], ui_xy: [0.36, 0.16], pos_mm: [35, 6, 16], normal: [-1, 0, 0]},
        {id: 'I_mid', name: '食指中节', role: 'phalanx', side: 'b', share: 0.15, actuator: 'index', arm_mm: 12,
          limit_N: 4.0, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 7, grid: [8, 8, 1.8], ui_xy: [0.38, 0.36], pos_mm: [35, 4, 6], normal: [-1, 0, 0]},
        {id: 'M', name: '中指尖', role: 'finger', side: 'b', share: 0.25, actuator: 'middle', arm_mm: 22,
          limit_N: 4.5, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 7, grid: [12, 8, 1.5], ui_xy: [0.52, 0.11], pos_mm: [35, 0, 2], normal: [-1, 0, 0]},
        {id: 'R', name: '无名指尖', role: 'finger', side: 'b', share: 0.18, actuator: 'ring', arm_mm: 20,
          limit_N: 3.5, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 6.5, grid: [12, 8, 1.5], ui_xy: [0.67, 0.16], pos_mm: [35, -4, -10], normal: [-1, 0, 0]},
        {id: 'P', name: '小指尖', role: 'finger', side: 'b', share: 0.12, actuator: 'pinky', arm_mm: 18,
          limit_N: 2.8, limit_Pa: 120000, mu: 0.50, torsion_radius_mm: 6, grid: [10, 8, 1.5], ui_xy: [0.80, 0.27], pos_mm: [35, -8, -18], normal: [-1, 0, 0]}
      ]
    }),
    allegro_uskin: Object.freeze({
      id: 'allegro_uskin',
      name: 'Allegro + uSkin 风格（16-DOF 四指三轴）',
      short: 'Allegro + uSkin',
      dof: 16,
      underactuated: false,
      note: 'Nominal 4-finger 16-DOF hand with 4x4 3-axis magnetic taxel tips. Verify datasheet before hardware use.',
      actuators: {
        thumb: {name: '拇指驱动', max_torque_Nmm: 220},
        index: {name: '食指驱动', max_torque_Nmm: 180},
        middle: {name: '中指驱动', max_torque_Nmm: 180},
        ring: {name: '无名指驱动', max_torque_Nmm: 160}
      },
      zones: [
        {id: 'T', name: '拇指尖', role: 'thumb', side: 'a', share: 1.0, actuator: 'thumb', arm_mm: 20,
          limit_N: 8, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 9, grid: [4, 4, 4.7], ui_xy: [0.20, 0.54], pos_mm: [-35, 0, 0], normal: [1, 0, 0]},
        {id: 'I', name: '食指尖', role: 'finger', side: 'b', share: 0.40, actuator: 'index', arm_mm: 22,
          limit_N: 5, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 8, grid: [4, 4, 4.7], ui_xy: [0.38, 0.16], pos_mm: [35, 0, 14], normal: [-1, 0, 0]},
        {id: 'M', name: '中指尖', role: 'finger', side: 'b', share: 0.35, actuator: 'middle', arm_mm: 22,
          limit_N: 5, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 8, grid: [4, 4, 4.7], ui_xy: [0.56, 0.12], pos_mm: [35, 0, 0], normal: [-1, 0, 0]},
        {id: 'R', name: '无名指尖', role: 'finger', side: 'b', share: 0.25, actuator: 'ring', arm_mm: 20,
          limit_N: 4.5, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 7.5, grid: [4, 4, 4.7], ui_xy: [0.73, 0.18], pos_mm: [35, 0, -14], normal: [-1, 0, 0]}
      ]
    }),
    paxini_dexh13: Object.freeze({
      id: 'paxini_dexh13',
      name: '帕西尼 DexH13 风格（13-DOF 四指多维）',
      short: 'PaXini DexH13',
      dof: 13,
      underactuated: true,
      note: 'Nominal 4-finger 13-DOF multi-axis tactile reference topology (fingertips + index phalanx + palm). Verify datasheet before hardware use.',
      actuators: {
        thumb: {name: '拇指驱动', max_torque_Nmm: 200},
        index: {name: '食指耦合驱动', max_torque_Nmm: 170},
        middle: {name: '中指驱动', max_torque_Nmm: 170},
        ring: {name: '无名指驱动', max_torque_Nmm: 150}
      },
      zones: [
        {id: 'T', name: '拇指尖', role: 'thumb', side: 'a', share: 0.70, actuator: 'thumb', arm_mm: 19,
          limit_N: 8, limit_Pa: 120000, mu: 0.58, torsion_radius_mm: 9, grid: [8, 8, 2.0], ui_xy: [0.19, 0.52], pos_mm: [-35, 4, 4], normal: [1, 0, 0]},
        {id: 'Palm', name: '掌心触觉区', role: 'palm', side: 'a', share: 0.30, actuator: null, arm_mm: 0,
          limit_N: 10, limit_Pa: 120000, mu: 0.60, torsion_radius_mm: 12, grid: [8, 10, 3.0], ui_xy: [0.47, 0.73], pos_mm: [-35, -6, -8], normal: [1, 0, 0]},
        {id: 'I', name: '食指尖', role: 'finger', side: 'b', share: 0.30, actuator: 'index', arm_mm: 21,
          limit_N: 5, limit_Pa: 120000, mu: 0.58, torsion_radius_mm: 8, grid: [8, 8, 2.0], ui_xy: [0.38, 0.16], pos_mm: [35, 2, 14], normal: [-1, 0, 0]},
        {id: 'I_mid', name: '食指中节', role: 'phalanx', side: 'b', share: 0.10, actuator: 'index', arm_mm: 11,
          limit_N: 4, limit_Pa: 120000, mu: 0.58, torsion_radius_mm: 7, grid: [6, 8, 2.0], ui_xy: [0.40, 0.36], pos_mm: [35, 2, 6], normal: [-1, 0, 0]},
        {id: 'M', name: '中指尖', role: 'finger', side: 'b', share: 0.35, actuator: 'middle', arm_mm: 21,
          limit_N: 5, limit_Pa: 120000, mu: 0.58, torsion_radius_mm: 8, grid: [8, 8, 2.0], ui_xy: [0.56, 0.12], pos_mm: [35, 0, -2], normal: [-1, 0, 0]},
        {id: 'R', name: '无名指尖', role: 'finger', side: 'b', share: 0.25, actuator: 'ring', arm_mm: 19,
          limit_N: 4.5, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 7.5, grid: [8, 8, 2.0], ui_xy: [0.73, 0.18], pos_mm: [35, -2, -14], normal: [-1, 0, 0]}
      ]
    }),
    shadow_5f: Object.freeze({
      id: 'shadow_5f',
      name: 'Shadow 五指风格（20-DOF 全驱动）',
      short: 'Shadow 5F',
      dof: 20,
      underactuated: false,
      note: 'Nominal 5-finger 20-DOF fully actuated reference topology. Verify datasheet before hardware use.',
      actuators: {
        thumb: {name: '拇指驱动', max_torque_Nmm: 240},
        index: {name: '食指驱动', max_torque_Nmm: 180},
        middle: {name: '中指驱动', max_torque_Nmm: 180},
        ring: {name: '无名指驱动', max_torque_Nmm: 150},
        pinky: {name: '小指驱动', max_torque_Nmm: 120}
      },
      zones: [
        {id: 'T', name: '拇指尖', role: 'thumb', side: 'a', share: 1.0, actuator: 'thumb', arm_mm: 20,
          limit_N: 8, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 9, grid: [16, 12, 1.25], ui_xy: [0.18, 0.52], pos_mm: [-35, 0, 0], normal: [1, 0, 0]},
        {id: 'I', name: '食指尖', role: 'finger', side: 'b', share: 0.35, actuator: 'index', arm_mm: 22,
          limit_N: 4.5, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 7.5, grid: [16, 12, 1.25], ui_xy: [0.36, 0.16], pos_mm: [35, 0, 16], normal: [-1, 0, 0]},
        {id: 'M', name: '中指尖', role: 'finger', side: 'b', share: 0.30, actuator: 'middle', arm_mm: 22,
          limit_N: 4.5, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 7.5, grid: [16, 12, 1.25], ui_xy: [0.52, 0.11], pos_mm: [35, 0, 5], normal: [-1, 0, 0]},
        {id: 'R', name: '无名指尖', role: 'finger', side: 'b', share: 0.20, actuator: 'ring', arm_mm: 20,
          limit_N: 3.5, limit_Pa: 120000, mu: 0.55, torsion_radius_mm: 7, grid: [16, 12, 1.25], ui_xy: [0.67, 0.16], pos_mm: [35, 0, -6], normal: [-1, 0, 0]},
        {id: 'P', name: '小指尖', role: 'finger', side: 'b', share: 0.15, actuator: 'pinky', arm_mm: 18,
          limit_N: 2.5, limit_Pa: 120000, mu: 0.50, torsion_radius_mm: 6, grid: [16, 12, 1.25], ui_xy: [0.80, 0.27], pos_mm: [35, 0, -16], normal: [-1, 0, 0]}
      ]
    }),
    unitree_dex3: Object.freeze({
      id: 'unitree_dex3',
      name: '宇树 Dex3 风格（7-DOF 三指+掌心）',
      short: 'Unitree Dex3',
      dof: 7,
      underactuated: false,
      note: 'Nominal 3-finger + palm 7-DOF reference topology. Verify datasheet before hardware use.',
      actuators: {
        thumb: {name: '拇指驱动', max_torque_Nmm: 190},
        index: {name: '食指驱动', max_torque_Nmm: 170},
        middle: {name: '中指驱动', max_torque_Nmm: 170}
      },
      zones: [
        {id: 'T', name: '拇指尖', role: 'thumb', side: 'a', share: 0.65, actuator: 'thumb', arm_mm: 18,
          limit_N: 8, limit_Pa: 120000, mu: 0.58, torsion_radius_mm: 9, grid: [8, 6, 2.2], ui_xy: [0.22, 0.54], pos_mm: [-35, 2, 4], normal: [1, 0, 0]},
        {id: 'Palm', name: '掌心触觉区', role: 'palm', side: 'a', share: 0.35, actuator: null, arm_mm: 0,
          limit_N: 10, limit_Pa: 120000, mu: 0.60, torsion_radius_mm: 12, grid: [8, 8, 3.0], ui_xy: [0.49, 0.72], pos_mm: [-35, -4, -8], normal: [1, 0, 0]},
        {id: 'I', name: '食指尖', role: 'finger', side: 'b', share: 0.50, actuator: 'index', arm_mm: 21,
          limit_N: 5.5, limit_Pa: 120000, mu: 0.58, torsion_radius_mm: 8, grid: [8, 6, 2.2], ui_xy: [0.41, 0.16], pos_mm: [35, 0, 12], normal: [-1, 0, 0]},
        {id: 'M', name: '中指尖', role: 'finger', side: 'b', share: 0.50, actuator: 'middle', arm_mm: 21,
          limit_N: 5.5, limit_Pa: 120000, mu: 0.58, torsion_radius_mm: 8, grid: [8, 6, 2.2], ui_xy: [0.64, 0.16], pos_mm: [35, 0, -12], normal: [-1, 0, 0]}
      ]
    })
  });

  function listProfiles() {
    return Object.values(PROFILES).map(p => ({
      id: p.id, name: p.name, short: p.short, dof: p.dof,
      zones: p.zones.length, underactuated: p.underactuated
    }));
  }

  function getProfile(id) {
    const p = PROFILES[id];
    if (!p) throw new Error(`UNKNOWN_HAND_PROFILE:${id}`);
    return p;
  }

  // Generate an Advisor-compatible multifinger config from a dexterous hand profile.
  function buildConfig(profileId, overrides = {}) {
    const p = getProfile(profileId);
    const maxLimitN = Math.max(8, ...p.zones.map(z => z.limit_N));
    const maxLimitPa = Math.max(120000, ...p.zones.map(z => z.limit_Pa));
    const maxMu = overrides.mu ?? Math.max(...p.zones.map(z => z.mu));
    const contacts = {};
    for (const z of p.zones) {
      contacts[z.id] = {
        limit_N: Math.min(maxLimitN, z.limit_N),
        limit_Pa: Math.min(maxLimitPa, z.limit_Pa),
        mu: Math.min(maxMu, z.mu)
      };
    }
    return {
      model: 'multifinger',
      fingers: p.zones.map(z => ({id: z.id, side: z.side, share: z.share})),
      load_N: overrides.load_N ?? 2.943,
      mu: maxMu,
      factor: overrides.factor ?? 1.4,
      limit_N: overrides.limit_N ?? maxLimitN,
      limit_Pa: overrides.limit_Pa ?? maxLimitPa,
      rate_N_s: overrides.rate_N_s ?? 2,
      contacts
    };
  }

  function classifyTaxonomy(activeZones) {
    if (!activeZones.length) return 'NO_CONTACT';
    if (activeZones.length === 1) return 'SINGLE_TOUCH';
    const hasPalm = activeZones.some(z => z.role === 'palm');
    const hasPhalanx = activeZones.some(z => z.role === 'phalanx');
    if (hasPalm || hasPhalanx) return 'POWER_PALM_ENVELOPING';
    if (activeZones.length === 2) return 'PRECISION_PINCH';
    if (activeZones.length === 3) return 'TRIPOD';
    return 'MULTI_FINGER_PRECISION';
  }

  // Read-only anatomical zone mapping, tendon torque projection and underactuation conflict detection.
  function analyzeHand(profileId, frame, result, opts = {}) {
    const p = getProfile(profileId);
    const padById = new Map((result?.pads || []).map((pad, idx) => [pad.id, {pad, idx}]));
    const zones = p.zones.map(z => {
      const entry = padById.get(z.id);
      const pad = entry?.pad;
      const nextN = entry && result?.next_N ? result.next_N[entry.idx] : null;
      const normalN = pad?.normal_N ?? 0;
      const peakPa = pad?.peak_Pa ?? 0;
      const active = normalN >= 0.05;
      const peakRatio = peakPa / z.limit_Pa;
      const forceRatio = normalN / z.limit_N;
      return {
        id: z.id, name: z.name, role: z.role, side: z.side, share: z.share,
        actuator: z.actuator, arm_mm: z.arm_mm, ui_xy: z.ui_xy,
        active, normal_N: normalN, next_N: nextN, peak_Pa: peakPa,
        reserve_N: pad?.reserve_N ?? null, utilization: pad?.utilization ?? null,
        peak_ratio: Number(peakRatio.toFixed(4)), force_ratio: Number(forceRatio.toFixed(4))
      };
    });

    const activeZones = zones.filter(z => z.active);
    const grasp_taxonomy = classifyTaxonomy(activeZones);

    // Aggregate read-only equivalent actuator torque and detect underactuated tendon conflicts.
    const actuators = [];
    const tendon_conflicts = [];
    for (const [actId, spec] of Object.entries(p.actuators)) {
      const coupled = zones.filter(z => z.actuator === actId);
      const tauNmm = coupled.reduce((s, z) => s + z.normal_N * z.arm_mm, 0);
      const refTauNmm = coupled.every(z => z.next_N !== null) && coupled.length
        ? coupled.reduce((s, z) => s + z.next_N * z.arm_mm, 0) : null;
      const util = tauNmm / spec.max_torque_Nmm;
      let conflict = false;
      if (coupled.length >= 2) {
        const wantsRaise = result?.state === 'RAISE' ||
          (Number.isFinite(result?.required_N) && coupled.some(z => z.normal_N / z.share < result.required_N - 1e-6)) ||
          coupled.some(z => z.next_N !== null && z.next_N > z.normal_N + 1e-6);
        const nearLimit = coupled.find(z => z.peak_ratio >= 0.85 || z.force_ratio >= 0.85);
        const raisePad = coupled.find(z => z.id !== nearLimit?.id && (z.reserve_N === null || z.reserve_N < 0.25 || wantsRaise));
        if (wantsRaise && nearLimit && raisePad) {
          conflict = true;
          tendon_conflicts.push({
            actuator: actId,
            actuator_name: spec.name,
            raise_pad: raisePad.id,
            limiting_pad: nearLimit.id,
            peak_ratio: nearLimit.peak_ratio,
            force_ratio: nearLimit.force_ratio,
            reason: 'TENDON_COUPLED_LIMIT'
          });
        }
      }
      actuators.push({
        id: actId, name: spec.name, coupled_pads: coupled.map(z => z.id),
        torque_Nmm: Number(tauNmm.toFixed(2)),
        ref_torque_Nmm: refTauNmm === null ? null : Number(refTauNmm.toFixed(2)),
        max_torque_Nmm: spec.max_torque_Nmm,
        utilization: Number(util.toFixed(4)),
        conflict
      });
    }

    // Optional 3D anatomical hand wrench calculation via src/wrench.js.
    let wrench = null;
    if (wrenchApi && result?.pads?.length) {
      const contacts = [];
      for (const z of p.zones) {
        const entry = padById.get(z.id);
        if (!entry) continue;
        contacts.push({
          id: z.id, pos_mm: z.pos_mm, normal: z.normal,
          normal_N: entry.pad.normal_N, shear_N: entry.pad.shear_N,
          twist_Nmm: entry.pad.twist_Nmm ?? 0,
          mu: opts.mu !== undefined ? Math.min(opts.mu, z.mu) : z.mu,
          torsion_radius_mm: z.torsion_radius_mm
        });
      }
      if (contacts.length) {
        const supported = frame?.phase === 'supported';
        const load = result?.load_N ?? opts.load_N ?? 0;
        wrench = wrenchApi.analyzeWrench(contacts, {
          com_mm: opts.com_mm ?? [0, 0, 0],
          supported,
          external_force_N: [0, 0, supported ? 0 : -load],
          external_torque_Nmm: [0, 0, 0]
        });
      }
    }

    return {
      profile: {id: p.id, name: p.name, short: p.short, dof: p.dof, underactuated: p.underactuated, note: p.note},
      grasp_taxonomy,
      active_zone_count: activeZones.length,
      zones,
      actuators,
      tendon_conflicts,
      wrench,
      advisory_only: true
    };
  }

  return {PROFILES, listProfiles, getProfile, buildConfig, analyzeHand};
})(typeof module !== 'undefined' ? require('./wrench') : (typeof Wrench !== 'undefined' ? Wrench : null));
if (typeof module !== 'undefined') module.exports = Hand;
