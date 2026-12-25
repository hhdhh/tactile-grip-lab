// Tactile Grip Lab | MIT | 3D Grasp Matrix, Wrench Residual & Inscribed Friction Cone Analyzer.
// Offline / read-only diagnostic layer. Not a real-time 3D actuator controller.
'use strict';
const Wrench = (() => {
  const ok = (v, why) => { if (!v) throw new Error(why); };
  const fin = x => Number.isFinite(x);
  const vec3 = v => Array.isArray(v) && v.length === 3 && v.every(fin);
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
  const add = (a, b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
  const scale = (a, s) => [a[0]*s, a[1]*s, a[2]*s];
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const norm = a => Math.hypot(a[0], a[1], a[2]);
  const unit = (a, why='VECTOR') => {
    const m = norm(a); ok(m > 1e-9, why);
    return [a[0]/m, a[1]/m, a[2]/m];
  };

  // Build an orthonormal local contact frame [tx, ty, n] where n points INTO the object.
  // When normal is horizontal, ty aligns with world +Z so planar shear_N=[horiz, up] maps cleanly.
  function contactFrame(normal, tangentX) {
    const n = unit(normal, 'NORMAL');
    let tx, ty;
    if (tangentX !== undefined) {
      ok(vec3(tangentX), 'TANGENT');
      const proj = sub(tangentX, scale(n, dot(tangentX, n)));
      tx = unit(proj, 'TANGENT');
      ty = unit(cross(n, tx), 'TANGENT');
    } else {
      const ref = Math.abs(n[2]) < 0.95 ? [0, 0, 1] : [1, 0, 0];
      const projY = sub(ref, scale(n, dot(ref, n)));
      ty = unit(projY, 'TANGENT');
      tx = unit(cross(ty, n), 'TANGENT');
    }
    return {tx, ty, n};
  }

  // Analyze 3D static wrench balance & conservative inscribed polyhedral friction cone capacity.
  function analyzeWrench(contacts, opts = {}) {
    ok(Array.isArray(contacts) && contacts.length > 0 && contacts.length <= 16, 'CONTACTS');
    const sides = opts.cone_sides ?? 8;
    ok(Number.isInteger(sides) && sides >= 4 && sides <= 32, 'CONE_SIDES');
    const com = opts.com_mm ?? [0, 0, 0];
    const extForce = opts.external_force_N ?? [0, 0, 0];
    const extTorque = opts.external_torque_Nmm ?? [0, 0, 0];
    ok(vec3(com) && vec3(extForce) && vec3(extTorque), 'EXTERNAL_WRENCH');
    const inscribedFactor = Math.cos(Math.PI / sides);

    let sumForce = [0, 0, 0], sumTorque = [0, 0, 0];
    let rSqSum = 0;
    const perContact = [];
    const coneWrenches = []; // per-contact inscribed pyramid boundary wrenches

    for (const c of contacts) {
      ok(c && typeof c === 'object' && typeof c.id === 'string' && c.id.length > 0, 'CONTACT');
      ok(vec3(c.pos_mm) && vec3(c.normal), 'CONTACT_GEOM');
      ok(fin(c.normal_N) && c.normal_N >= 0, 'NORMAL_FORCE');
      ok(fin(c.mu) && c.mu > 0 && c.mu <= 10, 'MU');
      const {tx, ty, n} = contactFrame(c.normal, c.tangent_x);
      const r = sub(c.pos_mm, com);
      rSqSum += dot(r, r);
      const hasShear = c.shear_N != null;
      if (hasShear) ok(Array.isArray(c.shear_N) && c.shear_N.length === 2 && c.shear_N.every(fin), 'SHEAR');
      const sx = hasShear ? c.shear_N[0] : 0, sy = hasShear ? c.shear_N[1] : 0;
      const twist = c.twist_Nmm ?? 0;
      ok(fin(twist), 'TWIST');
      const radius = c.torsion_radius_mm;
      if (radius !== undefined) ok(fin(radius) && radius > 0, 'RADIUS');
      const force = add(scale(n, c.normal_N), add(scale(tx, sx), scale(ty, sy)));
      const torque = add(cross(r, force), scale(n, twist));
      sumForce = add(sumForce, force);
      sumTorque = add(sumTorque, torque);

      const tangent = hasShear ? Math.hypot(sx, sy) : null;
      const twistEq = radius ? Math.abs(twist) / radius : 0;
      const capCircular = c.mu * c.normal_N;
      const capInscribed = capCircular * inscribedFactor;
      const coneMargin = tangent === null ? null : capCircular - (tangent + twistEq);
      const inscribedMargin = tangent === null ? null : capInscribed - (tangent + twistEq);
      const utilization = tangent === null || capCircular <= 0 ? null : (tangent + twistEq) / capCircular;

      // Inscribed K-sided friction pyramid rays at current normal force N_i.
      const muIn = c.mu * inscribedFactor;
      const rays = [];
      for (let k = 0; k < sides; k++) {
        const ang = (2 * Math.PI * k) / sides;
        const fEdge = add(scale(n, c.normal_N),
          scale(add(scale(tx, Math.cos(ang)), scale(ty, Math.sin(ang))), muIn * c.normal_N));
        const tEdge = cross(r, fEdge);
        rays.push([...fEdge, ...tEdge]);
      }
      coneWrenches.push({rays, maxTwist: radius ? muIn * c.normal_N * radius : 0, n});
      perContact.push({
        id: c.id, pos_mm: [...c.pos_mm], normal: n, lever_mm: r,
        force_N: force, torque_Nmm: torque, normal_N: c.normal_N,
        tangent_N: tangent, cone_margin_N: coneMargin,
        inscribed_margin_N: inscribedMargin, utilization
      });
    }

    const netForce = add(sumForce, extForce);
    const netTorque = add(sumTorque, extTorque);
    const forceResidual = norm(netForce);
    const torqueResidual = norm(netTorque);
    const charRadius = Math.max(10, Math.sqrt(rSqSum / contacts.length));

    // Directional support of the Minkowski sum of inscribed friction cones along all 12 principal axes.
    // A positive support in every direction indicates 6D directional opposition (necessary for wrench closure).
    const axisNames = ['+Fx','-Fx','+Fy','-Fy','+Fz','-Fz','+Mx','-Mx','+My','-My','+Mz','-Mz'];
    const axisCapacity = {};
    let minAxisN = Infinity, weakestAxis = null, coveredAxes = 0;
    for (let idx = 0; idx < 12; idx++) {
      const dim = idx >> 1, sign = idx % 2 === 0 ? 1 : -1;
      let totalSupport = 0;
      for (const cw of coneWrenches) {
        let best = 0;
        for (const ray of cw.rays) {
          const val = sign * (dim < 3 ? ray[dim] : ray[dim] / charRadius);
          if (val > best) best = val;
        }
        if (dim >= 3 && cw.maxTwist > 0) {
          best += Math.abs(cw.n[dim - 3]) * cw.maxTwist / charRadius;
        }
        totalSupport += best;
      }
      axisCapacity[axisNames[idx]] = Number(totalSupport.toFixed(4));
      if (totalSupport > 1e-6) coveredAxes++;
      if (totalSupport < minAxisN) { minAxisN = totalSupport; weakestAxis = axisNames[idx]; }
    }

    // Estimate maximum opposing torque the inscribed cones can generate around the residual torque axis.
    let opposingTorqueCap = 0;
    if (torqueResidual > 1e-6) {
      const tDir = scale(netTorque, -1 / torqueResidual);
      for (const cw of coneWrenches) {
        let best = 0;
        for (const ray of cw.rays) {
          const proj = dot(tDir, [ray[3], ray[4], ray[5]]);
          if (proj > best) best = proj;
        }
        if (cw.maxTwist > 0) best += Math.abs(dot(tDir, cw.n)) * cw.maxTwist;
        opposingTorqueCap += best;
      }
    }

    const validMargins = perContact.filter(p => p.inscribed_margin_N !== null);
    const weakestContact = validMargins.length
      ? validMargins.reduce((a, b) => b.inscribed_margin_N < a.inscribed_margin_N ? b : a)
      : null;

    // Diagnostic classification (never a hardware safety certificate).
    const forceTol = Math.max(0.15, 0.1 * norm(extForce));
    const torqueTol = Math.max(20, 0.25 * norm(extForce) * charRadius);
    let status = 'BALANCED', reason = null;
    if (validMargins.length < perContact.length) { status = 'OBSERVE'; reason = 'SHEAR_INCOMPLETE'; }
    else if (weakestContact && weakestContact.cone_margin_N <= 0) { status = 'SLIP_RISK'; reason = 'CONE_EXCEEDED'; }
    else if (opts.supported) { status = 'SUPPORTED'; reason = null; }
    else if (torqueResidual > torqueTol) { status = 'TIPPING_RISK'; reason = 'UNBALANCED_TORQUE'; }
    else if (forceResidual > forceTol) { status = 'FORCE_IMBALANCE'; reason = 'UNBALANCED_FORCE'; }
    else if (weakestContact && weakestContact.inscribed_margin_N <= 0) { status = 'MARGINAL'; reason = 'POLYHEDRAL_MARGIN'; }

    return {
      status, reason,
      cone_sides: sides, inscribed_factor: inscribedFactor, char_radius_mm: charRadius,
      contact_force_N: sumForce, contact_torque_Nmm: sumTorque,
      residual_force_N: netForce, residual_torque_Nmm: netTorque,
      force_residual_mag_N: forceResidual, torque_residual_mag_Nmm: torqueResidual,
      opposing_torque_cap_Nmm: opposingTorqueCap,
      covered_axes: coveredAxes, min_axis_capacity_N: minAxisN, weakest_axis: weakestAxis,
      axis_capacity_N: axisCapacity,
      weakest_contact: weakestContact?.id ?? null,
      min_inscribed_margin_N: weakestContact?.inscribed_margin_N ?? null,
      contacts: perContact
    };
  }

  // Project a planar Tactile Grip Lab frame + Advisor result onto a 3D cylindrical object
  // so eccentric CoM offsets and tipping moments become observable alongside planar metrics.
  function fromPlanarFrame(frame, result, config, geom = {}) {
    const radius = geom.cup_radius_mm ?? 35;
    const comOffset = geom.com_offset_mm ?? [0, 0, 0];
    const load = result?.load_N ?? config?.load_N ?? 0;
    const pads = result?.pads ?? [];
    const model = config?.model ?? 'observe';
    const fingers = config?.fingers;

    const contacts = pads.map((p, i) => {
      let side = 'a', rank = 0, sideCount = 1;
      if (model === 'pinch') { side = i === 0 ? 'a' : 'b'; }
      else if (model === 'tripod') { side = i === 0 ? 'a' : 'b'; rank = i === 0 ? 0 : i - 1; sideCount = i === 0 ? 1 : 2; }
      else if (model === 'multifinger' && fingers?.[i]) {
        side = fingers[i].side;
        const peers = fingers.filter(f => f.side === side);
        sideCount = peers.length;
        rank = peers.findIndex(f => f.id === p.id);
      } else {
        side = i % 2 === 0 ? 'a' : 'b';
        sideCount = Math.ceil(pads.length / 2);
        rank = Math.floor(i / 2);
      }
      // Spread multi-finger pads vertically along the cylinder wall (±14 mm) and use CoP offset.
      const spreadZ = sideCount > 1 ? ((sideCount - 1) / 2 - rank) * (28 / Math.max(1, sideCount - 1)) : 0;
      const padH = p.rows * p.pitch_mm, padW = p.cols * p.pitch_mm;
      const copDy = p.cop_mm ? (p.cop_mm[0] - padW / 2) : 0;
      const copDz = p.cop_mm ? (padH / 2 - p.cop_mm[1]) : 0;
      const x = side === 'a' ? -radius : radius;
      const normal = side === 'a' ? [1, 0, 0] : [-1, 0, 0];
      const mu = config?.contacts?.[p.id]?.mu ?? config?.mu ?? 0.5;
      const torsion_radius_mm = config?.contacts?.[p.id]?.torsion_radius_mm;
      return {
        id: p.id,
        pos_mm: [x, side === 'a' ? copDy : -copDy, spreadZ + copDz],
        normal,
        normal_N: p.normal_N,
        shear_N: p.shear_N,
        twist_Nmm: p.twist_Nmm ?? 0,
        mu,
        ...(torsion_radius_mm !== undefined ? {torsion_radius_mm} : {})
      };
    });

    const supported = frame?.phase === 'supported';
    return analyzeWrench(contacts, {
      com_mm: comOffset,
      supported,
      external_force_N: [0, 0, supported ? 0 : -load],
      external_torque_Nmm: [0, 0, 0],
      cone_sides: geom.cone_sides ?? 8
    });
  }

  return {analyzeWrench, fromPlanarFrame};
})();
if (typeof module !== 'undefined') module.exports = Wrench;
