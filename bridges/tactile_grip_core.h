/*
 * Tactile Grip Lab — Zero-Dependency C99 / C++17 Single-Header Edge Runtime
 * (bridges/tactile_grip_core.h)
 *
 * Implements stack-only, zero-heap-allocation, deterministic numerical parity
 * with Tactile Grip Lab's JavaScript reference kernels:
 *   - tgl_pad_features() : square-taxel grid integration, CoP, edge fraction, footprint
 *   - tgl_pinch_step()   : conservative friction reserve, overpressure/cone/load vetoes,
 *                          rate-limited pinch force advice (next_N_valid=0 NEVER means release)
 *   - tgl_shield_filter(): deterministic CBF tactile safety shield with hard-veto bitmasks,
 *                          mid-air anti-drop floor, overpressure cap, and slew-rate barrier
 *
 * DISCLAIMER: Read-only research edge runtime — not hardware-certified; never
 * drives actuators directly; next_N_valid==0 / safe_N_valid==0 NEVER means release.
 * License: MIT
 */
#ifndef TACTILE_GRIP_CORE_H
#define TACTILE_GRIP_CORE_H

#include <math.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define TGL_VERSION "0.4.0"
#define TGL_MAX_PADS 16

typedef enum {
  TGL_FOOTPRINT_NONE  = 0,
  TGL_FOOTPRINT_SPOT  = 1,
  TGL_FOOTPRINT_BAND  = 2,
  TGL_FOOTPRINT_PATCH = 3
} tgl_footprint_t;

typedef enum {
  TGL_STATE_HOLD    = 0,
  TGL_STATE_RAISE   = 1,
  TGL_STATE_TRIM    = 2,
  TGL_STATE_OBSERVE = 3,
  TGL_STATE_BLOCK   = 4,
  TGL_STATE_FAULT   = 5
} tgl_state_t;

typedef enum {
  TGL_REASON_NONE             = 0,
  TGL_REASON_SLIP             = 1,
  TGL_REASON_LIMIT            = 2,
  TGL_REASON_NO_MODEL_OR_SHEAR= 3,
  TGL_REASON_CONTACT          = 4,
  TGL_REASON_IMBALANCE        = 5,
  TGL_REASON_LOAD             = 6,
  TGL_REASON_INFEASIBLE       = 7,
  TGL_REASON_CONE             = 8,
  TGL_REASON_CONTACT_FLOOR    = 9,
  TGL_REASON_SENSOR_OR_FORMAT = 10,
  TGL_REASON_TWIST_INCOMPLETE = 11
} tgl_reason_t;

typedef enum {
  TGL_SHIELD_PASS    = 0,
  TGL_SHIELD_CLAMPED = 1,
  TGL_SHIELD_VETOED  = 2
} tgl_shield_status_t;

/* Hard-veto & clamp bitmask flags (matches src/shield.js) */
#define TGL_VETO_NON_FINITE         (1u << 0)
#define TGL_VETO_ADVISOR_BLOCK      (1u << 1)
#define TGL_VETO_BUCKLING_LATCHED   (1u << 2)
#define TGL_VETO_TENDON_CONFLICT    (1u << 3)
#define TGL_VETO_ARRAY_DEGRADED     (1u << 4)
#define TGL_VETO_HANDOVER_ABORT     (1u << 5)
#define TGL_VETO_ASSEMBLY_WEDGING   (1u << 6)
#define TGL_VETO_THERMAL_BURN       (1u << 7)
#define TGL_VETO_INFEASIBLE_ENV     (1u << 8)
#define TGL_CLAMP_MIDAIR_RELEASE    (1u << 9)
#define TGL_CLAMP_MIN_CONTACT       (1u << 10)
#define TGL_CLAMP_OVERPRESSURE      (1u << 11)
#define TGL_CLAMP_FORCE_LIMIT       (1u << 12)
#define TGL_CLAMP_SLEW_RATE         (1u << 13)

typedef struct {
  int status_ok;          /* 1 == "ok", 0 == fault/saturated/stale */
  int rows;
  int cols;
  double pitch_mm;
  const double *p_Pa;     /* row-major [rows * cols] */
  int has_shear;          /* 1 if shear_N is valid, 0 if unknown/null */
  double shear_x_N;
  double shear_y_N;
  int has_twist;          /* 1 if twist_Nmm is valid, 0 if unknown/null */
  double twist_Nmm;
} tgl_pad_input_t;

typedef struct {
  int valid;
  double normal_N;
  double peak_Pa;
  double area_mm2;
  double effective_mm2;
  int has_cop;
  double cop_x_mm;
  double cop_y_mm;
  int has_edge;
  double edge_fraction;
  int has_shear;
  double tangent_N;
  double up_N;
  double reserve_N;
  double utilization;
  double demand_N;
  tgl_footprint_t footprint;
} tgl_pad_features_t;

typedef struct {
  double load_N;
  double mu;
  double factor;
  double limit_N;
  double limit_Pa;
  double rate_N_s;
  double uncertainty_N;
} tgl_pinch_config_t;

typedef struct {
  tgl_state_t state;
  tgl_reason_t reason;
  int has_required_N;
  double required_N;
  int next_N_valid;       /* 0 == null (NEVER release or reuse stale command!) */
  double next_N[2];
  tgl_pad_features_t pads[2];
} tgl_pinch_result_t;

typedef struct {
  int side_b;             /* 0 == side A (e.g. thumb), 1 == side B (opposing fingers) */
  double share;           /* positive share; sum(side A)==1 and sum(side B)==1 */
  double limit_N;         /* <= global limit_N */
  double limit_Pa;        /* <= global limit_Pa */
  double mu;              /* <= global mu */
  int has_radius;         /* 1 if torsion_radius_mm is provided */
  double torsion_radius_mm;
} tgl_contact_spec_t;

typedef struct {
  int count;              /* 2..TGL_MAX_PADS */
  double load_N;
  double mu;
  double factor;
  double limit_N;
  double limit_Pa;
  double rate_N_s;
  double uncertainty_N;
  tgl_contact_spec_t contacts[TGL_MAX_PADS];
} tgl_multifinger_config_t;

typedef struct {
  tgl_state_t state;
  tgl_reason_t reason;
  int count;
  int critical_pad_index; /* -1 if unavailable */
  int has_required_N;
  double required_N;
  int next_N_valid;       /* 0 == null (NEVER release or reuse stale command!) */
  double next_N[TGL_MAX_PADS];
  tgl_pad_features_t pads[TGL_MAX_PADS];
} tgl_multifinger_result_t;

typedef struct {
  double limit_N;
  double limit_Pa;
  double pressure_headroom; /* default 0.92 */
  double rate_N_s;
  double min_contact_N;     /* default 0.5 */
} tgl_shield_config_t;

typedef struct {
  int phase_supported;      /* 0 == free, 1 == supported */
  double current_N;
  int has_required_N;
  double required_N;
  double peak_Pa;
  double dt_ms;
  uint32_t hard_veto_mask;  /* OR of TGL_VETO_* flags */
} tgl_shield_context_t;

typedef struct {
  tgl_shield_status_t status;
  int safe_N_valid;         /* 0 == null (fail-closed; NEVER release!) */
  double safe_N;
  int intervened;
  uint32_t reason_flags;
  double floor_N;
  double upper_cap_N;
} tgl_shield_result_t;

static inline int tgl_isfinite_range(double v, double lo, double hi) {
  return isfinite(v) && v >= lo && v <= hi;
}

static inline int tgl_pad_features(const tgl_pad_input_t *in, tgl_pad_features_t *out) {
  int r, c;
  double sum = 0.0, x = 0.0, y = 0.0, peak = 0.0;
  double edge = 0.0, squares = 0.0, xx = 0.0, yy = 0.0, xy = 0.0;
  int active = 0;

  if (!in || !out) return 0;
  out->valid = 0;
  out->has_cop = 0;
  out->has_edge = 0;
  out->has_shear = 0;
  out->footprint = TGL_FOOTPRINT_NONE;
  out->reserve_N = 0.0;
  out->utilization = 0.0;
  out->demand_N = 0.0;

  if (!in->status_ok || !in->p_Pa || in->rows <= 0 || in->cols <= 0 || in->rows > 256 || in->cols > 256) return 0;
  if (!tgl_isfinite_range(in->pitch_mm, 0.001, 1000.0)) return 0;

  for (r = 0; r < in->rows; r++) {
    for (c = 0; c < in->cols; c++) {
      double p = in->p_Pa[r * in->cols + c];
      double cx = (double)c + 0.5;
      double cy = (double)r + 0.5;
      if (!tgl_isfinite_range(p, 0.0, 1e9)) return 0;
      sum += p;
      x += cx * p;
      y += cy * p;
      squares += p * p;
      if (r == 0 || c == 0 || r == in->rows - 1 || c == in->cols - 1) edge += p;
      xx += cx * cx * p;
      yy += cy * cy * p;
      xy += cx * cy * p;
      if (p > peak) peak = p;
      if (p >= 1000.0) active++;
    }
  }

  if (in->has_shear) {
    if (!tgl_isfinite_range(in->shear_x_N, -1e6, 1e6) || !tgl_isfinite_range(in->shear_y_N, -1e6, 1e6)) return 0;
    out->has_shear = 1;
    out->tangent_N = hypot(in->shear_x_N, in->shear_y_N);
    out->up_N = in->shear_y_N;
  } else {
    out->tangent_N = 0.0;
    out->up_N = 0.0;
  }

  {
    double d = in->pitch_mm;
    double count = squares > 0.0 ? (sum * sum) / squares : 0.0;
    out->normal_N = sum * d * d * 1e-6;
    out->peak_Pa = peak;
    out->area_mm2 = (double)active * d * d;
    out->effective_mm2 = count * d * d;
    if (sum > 0.0) {
      out->has_cop = 1;
      out->cop_x_mm = x * d / sum;
      out->cop_y_mm = y * d / sum;
      out->has_edge = 1;
      out->edge_fraction = edge / sum;
    }
    if (active > 0 && sum > 0.0) {
      double mx = x / sum, my = y / sum;
      double vx = xx / sum - mx * mx + (1.0 / 12.0);
      double vy = yy / sum - my * my + (1.0 / 12.0);
      double vxy = xy / sum - mx * my;
      double spread = hypot(vx - vy, 2.0 * vxy);
      double ratio = (vx + vy + spread) / (vx + vy - spread);
      out->footprint = count < 2.0 ? TGL_FOOTPRINT_SPOT : (ratio >= 6.25 ? TGL_FOOTPRINT_BAND : TGL_FOOTPRINT_PATCH);
    }
  }

  out->valid = 1;
  return 1;
}

static inline void tgl_pinch_step(
  const tgl_pinch_config_t *cfg,
  const tgl_pad_input_t pads_in[2],
  int phase_supported,
  int slip_flag,
  double dt_s,
  tgl_pinch_result_t *out
) {
  int i;
  double e, required_N, low, high, up, step_N;

  out->state = TGL_STATE_FAULT;
  out->reason = TGL_REASON_SENSOR_OR_FORMAT;
  out->has_required_N = 0;
  out->required_N = 0.0;
  out->next_N_valid = 0;
  out->next_N[0] = 0.0;
  out->next_N[1] = 0.0;

  if (!cfg || !pads_in || !out) return;
  if (!tgl_isfinite_range(cfg->load_N, 0.01, 1e5) || !tgl_isfinite_range(cfg->mu, 0.001, 10.0) ||
      !tgl_isfinite_range(cfg->factor, 1.01, 10.0) || !tgl_isfinite_range(cfg->limit_N, 0.01, 1e5) ||
      !tgl_isfinite_range(cfg->limit_Pa, 1.0, 1e9) || !tgl_isfinite_range(cfg->rate_N_s, 0.001, 1e4) ||
      !tgl_isfinite_range(cfg->uncertainty_N, 0.0, 1e5) || !tgl_isfinite_range(dt_s, 0.0, 0.1)) {
    return;
  }

  for (i = 0; i < 2; i++) {
    if (!tgl_pad_features(&pads_in[i], &out->pads[i])) return;
  }

  e = cfg->uncertainty_N;
  if (slip_flag) { out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_SLIP; return; }
  for (i = 0; i < 2; i++) {
    if (out->pads[i].normal_N + e >= cfg->limit_N || out->pads[i].peak_Pa >= cfg->limit_Pa) {
      out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_LIMIT; return;
    }
  }
  if (!out->pads[0].has_shear || !out->pads[1].has_shear) {
    out->state = TGL_STATE_OBSERVE; out->reason = TGL_REASON_NO_MODEL_OR_SHEAR; return;
  }
  for (i = 0; i < 2; i++) {
    if (out->pads[i].normal_N - e < 0.05) {
      out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_CONTACT; return;
    }
  }

  for (i = 0; i < 2; i++) {
    double cap = cfg->mu * (out->pads[i].normal_N - e);
    double eq = out->pads[i].tangent_N + e;
    double half_load = cfg->load_N * 0.5;
    double req_t = half_load > out->pads[i].tangent_N ? half_load : out->pads[i].tangent_N;
    out->pads[i].reserve_N = cap - eq;
    out->pads[i].utilization = eq / cap;
    out->pads[i].demand_N = cfg->factor * (req_t + e) / cfg->mu + e;
  }

  required_N = out->pads[0].demand_N > out->pads[1].demand_N ? out->pads[0].demand_N : out->pads[1].demand_N;
  out->has_required_N = 1;
  out->required_N = required_N;

  low = out->pads[0].normal_N < out->pads[1].normal_N ? out->pads[0].normal_N : out->pads[1].normal_N;
  high = out->pads[0].normal_N > out->pads[1].normal_N ? out->pads[0].normal_N : out->pads[1].normal_N;
  if (high > 1.1 * low) { out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_IMBALANCE; return; }

  up = out->pads[0].up_N + out->pads[1].up_N;
  if (!phase_supported && (fabs(up - cfg->load_N) > 0.1 * cfg->load_N || out->pads[0].up_N < 0.0 || out->pads[1].up_N < 0.0)) {
    out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_LOAD; return;
  }

  for (i = 0; i < 2; i++) {
    if (required_N + e >= cfg->limit_N || out->pads[i].peak_Pa * required_N / out->pads[i].normal_N >= cfg->limit_Pa) {
      out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_INFEASIBLE; return;
    }
  }
  if (out->pads[0].reserve_N <= 0.0 || out->pads[1].reserve_N <= 0.0) {
    out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_CONE; return;
  }

  out->state = TGL_STATE_HOLD;
  out->reason = TGL_REASON_NONE;
  if (low < required_N - 1e-9) out->state = TGL_STATE_RAISE;
  else if (phase_supported && low > 1.05 * required_N) out->state = TGL_STATE_TRIM;

  if (out->state == TGL_STATE_TRIM && (required_N - e < 0.05)) {
    out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_CONTACT_FLOOR; return;
  }

  step_N = cfg->rate_N_s * dt_s;
  for (i = 0; i < 2; i++) {
    double diff = required_N - out->pads[i].normal_N;
    double delta = 0.0;
    if (out->state == TGL_STATE_RAISE) {
      delta = diff < step_N ? diff : step_N;
      if (delta < 0.0) delta = 0.0;
    } else if (out->state == TGL_STATE_TRIM) {
      double neg = -step_N / 4.0;
      delta = diff > neg ? diff : neg;
    }
    out->next_N[i] = out->pads[i].normal_N + delta;
  }
  out->next_N_valid = 1;
}

static inline void tgl_multifinger_step(
  const tgl_multifinger_config_t *cfg,
  const tgl_pad_input_t *pads_in,
  int phase_supported,
  int slip_flag,
  double dt_s,
  tgl_multifinger_result_t *out
) {
  int i, n, cnt_a = 0, cnt_b = 0, crit = 0;
  double sum_a = 0.0, sum_b = 0.0, e, req_N = 0.0, low = 1e30, high = -1e30, up = 0.0, step_N;
  double q[TGL_MAX_PADS];

  out->state = TGL_STATE_FAULT;
  out->reason = TGL_REASON_SENSOR_OR_FORMAT;
  out->count = 0;
  out->critical_pad_index = -1;
  out->has_required_N = 0;
  out->required_N = 0.0;
  out->next_N_valid = 0;

  if (!cfg || !pads_in || !out || cfg->count < 2 || cfg->count > TGL_MAX_PADS) return;
  n = cfg->count;
  out->count = n;
  for (i = 0; i < n; i++) out->next_N[i] = 0.0;

  if (!tgl_isfinite_range(cfg->load_N, 0.01, 1e5) || !tgl_isfinite_range(cfg->mu, 0.001, 10.0) ||
      !tgl_isfinite_range(cfg->factor, 1.01, 10.0) || !tgl_isfinite_range(cfg->limit_N, 0.01, 1e5) ||
      !tgl_isfinite_range(cfg->limit_Pa, 1.0, 1e9) || !tgl_isfinite_range(cfg->rate_N_s, 0.001, 1e4) ||
      !tgl_isfinite_range(cfg->uncertainty_N, 0.0, 1e5) || !tgl_isfinite_range(dt_s, 0.0, 0.1)) {
    return;
  }

  for (i = 0; i < n; i++) {
    const tgl_contact_spec_t *cs = &cfg->contacts[i];
    if (!tgl_isfinite_range(cs->share, 1e-4, 1.0)) return;
    if (!tgl_isfinite_range(cs->limit_N, 0.01, cfg->limit_N) ||
        !tgl_isfinite_range(cs->limit_Pa, 1.0, cfg->limit_Pa) ||
        !tgl_isfinite_range(cs->mu, 0.001, cfg->mu)) return;
    if (cs->has_radius && !tgl_isfinite_range(cs->torsion_radius_mm, 0.001, 1e5)) return;
    if (cs->side_b) { sum_b += cs->share; cnt_b++; } else { sum_a += cs->share; cnt_a++; }
    if (!tgl_pad_features(&pads_in[i], &out->pads[i])) return;
    if (pads_in[i].has_twist && !tgl_isfinite_range(pads_in[i].twist_Nmm, -1e9, 1e9)) return;
  }
  if (cnt_a <= 0 || cnt_b <= 0 || fabs(sum_a - 1.0) > 1e-6 || fabs(sum_b - 1.0) > 1e-6) return;

  e = cfg->uncertainty_N;
  if (slip_flag) { out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_SLIP; return; }
  for (i = 0; i < n; i++) {
    if (out->pads[i].normal_N + e >= cfg->contacts[i].limit_N || out->pads[i].peak_Pa >= cfg->contacts[i].limit_Pa) {
      out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_LIMIT; return;
    }
  }
  for (i = 0; i < n; i++) {
    if (!out->pads[i].has_shear) {
      out->state = TGL_STATE_OBSERVE; out->reason = TGL_REASON_NO_MODEL_OR_SHEAR; return;
    }
  }
  for (i = 0; i < n; i++) {
    if ((pads_in[i].has_twist ? 1 : 0) != (cfg->contacts[i].has_radius ? 1 : 0)) {
      out->state = TGL_STATE_OBSERVE; out->reason = TGL_REASON_TWIST_INCOMPLETE; return;
    }
  }
  for (i = 0; i < n; i++) {
    if (out->pads[i].normal_N - e < 0.05) {
      out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_CONTACT; return;
    }
  }

  for (i = 0; i < n; i++) {
    const tgl_contact_spec_t *cs = &cfg->contacts[i];
    double cap = cs->mu * (out->pads[i].normal_N - e);
    double twist = pads_in[i].has_twist ? fabs(pads_in[i].twist_Nmm) / cs->torsion_radius_mm : 0.0;
    double eq = out->pads[i].tangent_N + twist + e;
    double share_load = cfg->load_N * cs->share * 0.5;
    double req_t = share_load > out->pads[i].tangent_N ? share_load : out->pads[i].tangent_N;
    double d_per_side;
    q[i] = out->pads[i].normal_N / cs->share;
    if (q[i] < low) low = q[i];
    if (q[i] > high) high = q[i];
    out->pads[i].reserve_N = cap - eq;
    out->pads[i].utilization = eq / cap;
    out->pads[i].demand_N = cfg->factor * (req_t + twist + e) / cs->mu + e;
    d_per_side = out->pads[i].demand_N / cs->share;
    if (i == 0 || d_per_side > req_N) req_N = d_per_side;
    if (out->pads[i].reserve_N < out->pads[crit].reserve_N) crit = i;
    up += out->pads[i].up_N;
  }

  out->critical_pad_index = crit;
  out->has_required_N = 1;
  out->required_N = req_N;

  if (high > 1.1 * low) { out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_IMBALANCE; return; }
  if (!phase_supported) {
    if (fabs(up - cfg->load_N) > 0.1 * cfg->load_N) { out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_LOAD; return; }
    for (i = 0; i < n; i++) {
      if (out->pads[i].up_N < 0.0) { out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_LOAD; return; }
    }
  }
  for (i = 0; i < n; i++) {
    const tgl_contact_spec_t *cs = &cfg->contacts[i];
    if (req_N * cs->share + e >= cs->limit_N || out->pads[i].peak_Pa * req_N / q[i] >= cs->limit_Pa) {
      out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_INFEASIBLE; return;
    }
  }
  for (i = 0; i < n; i++) {
    if (out->pads[i].reserve_N <= 0.0) { out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_CONE; return; }
  }

  out->state = TGL_STATE_HOLD;
  out->reason = TGL_REASON_NONE;
  if (low < req_N - 1e-9) out->state = TGL_STATE_RAISE;
  else if (phase_supported && low > 1.05 * req_N) out->state = TGL_STATE_TRIM;

  if (out->state == TGL_STATE_TRIM) {
    for (i = 0; i < n; i++) {
      if (cfg->contacts[i].share * req_N - e < 0.05) {
        out->state = TGL_STATE_BLOCK; out->reason = TGL_REASON_CONTACT_FLOOR; return;
      }
    }
  }

  step_N = cfg->rate_N_s * dt_s;
  for (i = 0; i < n; i++) {
    double diff = req_N - q[i];
    double delta = 0.0;
    if (out->state == TGL_STATE_RAISE) {
      delta = diff < step_N ? diff : step_N;
      if (delta < 0.0) delta = 0.0;
    } else if (out->state == TGL_STATE_TRIM) {
      double neg = -step_N / 4.0;
      delta = diff > neg ? diff : neg;
    }
    out->next_N[i] = out->pads[i].normal_N + delta * cfg->contacts[i].share;
  }
  out->next_N_valid = 1;
}

static inline void tgl_shield_filter(
  const tgl_shield_config_t *cfg,
  double proposed_N,
  const tgl_shield_context_t *ctx,
  tgl_shield_result_t *out
) {
  uint32_t vetoes = ctx ? ctx->hard_veto_mask : 0u;
  double dt_s, max_step, floor_N, pressure_cap, upper_cap, safe_N, slew_lo, slew_hi;
  double headroom;

  out->status = TGL_SHIELD_VETOED;
  out->safe_N_valid = 0;
  out->safe_N = 0.0;
  out->intervened = 1;
  out->reason_flags = 0u;
  out->floor_N = 0.0;
  out->upper_cap_N = 0.0;

  if (!cfg || !ctx) { out->reason_flags = TGL_VETO_NON_FINITE; return; }
  if (!isfinite(proposed_N)) vetoes |= TGL_VETO_NON_FINITE;

  if (vetoes != 0u) {
    out->status = TGL_SHIELD_VETOED;
    out->safe_N_valid = 0;
    out->intervened = 1;
    out->reason_flags = vetoes;
    return;
  }

  headroom = cfg->pressure_headroom;
  if (headroom < 0.5) headroom = 0.5;
  if (headroom > 0.99) headroom = 0.99;

  dt_s = ctx->dt_ms / 1000.0;
  if (dt_s < 0.001) dt_s = 0.001;
  max_step = cfg->rate_N_s * dt_s;

  if (!ctx->phase_supported) {
    double req = ctx->has_required_N ? ctx->required_N : ctx->current_N;
    floor_N = cfg->min_contact_N;
    if (ctx->current_N > floor_N) floor_N = ctx->current_N;
    if (req > floor_N) floor_N = req;
  } else {
    floor_N = cfg->min_contact_N;
  }

  pressure_cap = (ctx->peak_Pa > 100.0 && ctx->current_N > 0.1)
    ? ctx->current_N * ((headroom * cfg->limit_Pa) / ctx->peak_Pa)
    : cfg->limit_N;
  upper_cap = cfg->limit_N < pressure_cap ? cfg->limit_N : pressure_cap;

  out->floor_N = floor_N;
  out->upper_cap_N = upper_cap;

  if (!ctx->phase_supported && upper_cap < floor_N - 1e-6) {
    out->status = TGL_SHIELD_VETOED;
    out->safe_N_valid = 0;
    out->intervened = 1;
    out->reason_flags = TGL_VETO_INFEASIBLE_ENV;
    return;
  }

  safe_N = proposed_N;
  if (safe_N < floor_N - 1e-6) {
    safe_N = floor_N;
    out->reason_flags |= ctx->phase_supported ? TGL_CLAMP_MIN_CONTACT : TGL_CLAMP_MIDAIR_RELEASE;
  }
  if (safe_N > upper_cap + 1e-6) {
    safe_N = upper_cap;
    out->reason_flags |= (pressure_cap < cfg->limit_N) ? TGL_CLAMP_OVERPRESSURE : TGL_CLAMP_FORCE_LIMIT;
  }

  slew_lo = ctx->current_N - max_step;
  if (!ctx->phase_supported && ctx->current_N > slew_lo) slew_lo = ctx->current_N;
  if (ctx->phase_supported && cfg->min_contact_N > slew_lo) slew_lo = cfg->min_contact_N;
  slew_hi = ctx->current_N + max_step;

  if (safe_N < slew_lo - 1e-6) {
    safe_N = slew_lo;
    out->reason_flags |= TGL_CLAMP_SLEW_RATE;
  } else if (safe_N > slew_hi + 1e-6) {
    safe_N = upper_cap < slew_hi ? upper_cap : slew_hi;
    out->reason_flags |= TGL_CLAMP_SLEW_RATE;
  }

  out->safe_N = safe_N;
  out->safe_N_valid = 1;
  out->intervened = out->reason_flags != 0u ? 1 : 0;
  out->status = out->intervened ? TGL_SHIELD_CLAMPED : TGL_SHIELD_PASS;
}

/* ---------- Short-Horizon Predictive World Model & Smith-Predictor MPC ---------- */

#define TGL_WM_MAX_WINDOW 20
#define TGL_WM_MAX_PIPELINE 24

typedef enum {
  TGL_WM_SAFE = 0,
  TGL_WM_PREDICTIVE_SLIP_IMMINENT = 1,
  TGL_WM_PREDICTIVE_OVERPRESSURE = 2,
  TGL_WM_HORIZON_INFEASIBLE = 3,
  TGL_WM_FAULT = 4
} tgl_wm_status_t;

typedef enum {
  TGL_WM_REASON_NONE = 0,
  TGL_WM_REASON_INVALID_OBS = 1,
  TGL_WM_REASON_NON_MONOTONIC = 2,
  TGL_WM_REASON_STALE_GAP = 3,
  TGL_WM_REASON_SLIP_VS_OVERPRESSURE = 4,
  TGL_WM_REASON_SLEW_UNREACHABLE = 5,
  TGL_WM_REASON_PEAK_LIMIT = 6
} tgl_wm_reason_t;

typedef struct {
  double dt_ms;
  int horizon_steps;
  int window_size;
  double max_gap_ms;
  double latency_ms;
  double safety_factor;
  double max_force_N;
  double peak_limit_kPa;
  double max_rate_N_s;
  double damping_rate_s;
} tgl_wm_config_t;

typedef struct {
  double t_ms;
  double normal_N;
  double shear_N;
  double mu_safe;
  double peak_kPa;
} tgl_wm_sample_t;

typedef struct {
  tgl_wm_config_t cfg;
  tgl_wm_sample_t history[TGL_WM_MAX_WINDOW];
  int history_len;
  double cmd_pipeline[TGL_WM_MAX_PIPELINE];
  int pipeline_len;
  int has_alpha;
  double alpha_ema;
  int has_last_t;
  double last_t_ms;
} tgl_worldmodel_t;

typedef struct {
  tgl_wm_status_t status;
  tgl_wm_reason_t reason;
  int recommended_N_valid; /* 0 = fail-closed (never means release/zero!) */
  double recommended_N;
  int has_tts;
  int tts_ms;
  double current_reserve_N;
  double min_hold_reserve_N;
  double min_mpc_reserve_N;
  double force_ceiling_N;
  double shear_rate_pos_N_s;
  double mu_rate_neg_per_s;
} tgl_wm_result_t;

static inline double tgl_clamp(double v, double lo, double hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

static inline void tgl_worldmodel_init(tgl_worldmodel_t *wm, const tgl_wm_config_t *cfg) {
  if (!wm) return;
  if (cfg) {
    wm->cfg = *cfg;
  } else {
    wm->cfg.dt_ms = 25.0;
    wm->cfg.horizon_steps = 8;
    wm->cfg.window_size = 6;
    wm->cfg.max_gap_ms = 150.0;
    wm->cfg.latency_ms = 75.0;
    wm->cfg.safety_factor = 1.25;
    wm->cfg.max_force_N = 12.0;
    wm->cfg.peak_limit_kPa = 180.0;
    wm->cfg.max_rate_N_s = 12.0;
    wm->cfg.damping_rate_s = 1.2;
  }
  if (wm->cfg.horizon_steps < 3) wm->cfg.horizon_steps = 3;
  if (wm->cfg.horizon_steps > 20) wm->cfg.horizon_steps = 20;
  if (wm->cfg.window_size < 3) wm->cfg.window_size = 3;
  if (wm->cfg.window_size > TGL_WM_MAX_WINDOW) wm->cfg.window_size = TGL_WM_MAX_WINDOW;
  wm->history_len = 0;
  wm->pipeline_len = 0;
  wm->has_alpha = 0;
  wm->alpha_ema = 14.0;
  wm->has_last_t = 0;
  wm->last_t_ms = 0.0;
}

static inline void tgl_wm_fit_linear(const tgl_wm_sample_t *s, int n, int field, double *slope_out, double *std_out) {
  int i;
  double t_last, sw = 0.0, st = 0.0, sy = 0.0, stt = 0.0, sty = 0.0, denom, slope, intercept, sse = 0.0;
  if (n < 2) {
    *slope_out = 0.0;
    *std_out = 0.0;
    return;
  }
  t_last = s[n - 1].t_ms;
  for (i = 0; i < n; i++) {
    double w = 1.0 + (double)i * 0.5;
    double tau = (s[i].t_ms - t_last) / 1000.0;
    double y = (field == 0) ? s[i].shear_N : s[i].mu_safe;
    sw += w;
    st += w * tau;
    sy += w * y;
    stt += w * tau * tau;
    sty += w * tau * y;
  }
  denom = sw * stt - st * st;
  if (fabs(denom) < 1e-12) {
    *slope_out = 0.0;
    *std_out = 0.0;
    return;
  }
  slope = (sw * sty - st * sy) / denom;
  intercept = (sy - slope * st) / sw;
  for (i = 0; i < n; i++) {
    double tau = (s[i].t_ms - t_last) / 1000.0;
    double y = (field == 0) ? s[i].shear_N : s[i].mu_safe;
    double err = y - (intercept + slope * tau);
    sse += err * err;
  }
  *slope_out = slope;
  *std_out = (n > 2) ? sqrt(sse / (double)(n - 2)) : 0.0;
}

static inline void tgl_worldmodel_observe(
  tgl_worldmodel_t *wm,
  double t_ms,
  double normal_N,
  double shear_N,
  double mu_safe,
  double peak_kPa,
  int supported,
  tgl_wm_result_t *out
) {
  int i, k, delay_steps, active_start, active_len, horizon_infeasible = 0;
  double inst_alpha, t_slope, t_std, mu_slope, mu_std;
  double shear_rate_pos, mu_rate_neg, sigma_T, n_ceil_p, n_ceil;
  double dt_s, max_step, pred_n_after_delay, cur_res, min_hold_res, max_safe_req;
  double prev_hold_res, backward_mpc, sim_n, mpc_min_res;
  tgl_wm_reason_t inf_reason = TGL_WM_REASON_NONE;
  double h_pred_T[20], h_pred_mu[20];

  if (!wm || !out) return;
  out->status = TGL_WM_FAULT;
  out->reason = TGL_WM_REASON_INVALID_OBS;
  out->recommended_N_valid = 0;
  out->recommended_N = 0.0;
  out->has_tts = 0;
  out->tts_ms = 0;
  out->current_reserve_N = 0.0;
  out->min_hold_reserve_N = 0.0;
  out->min_mpc_reserve_N = 0.0;
  out->force_ceiling_N = 0.0;
  out->shear_rate_pos_N_s = 0.0;
  out->mu_rate_neg_per_s = 0.0;

  if (!isfinite(t_ms) || !isfinite(normal_N) || normal_N < 0.0 ||
      !isfinite(shear_N) || shear_N < 0.0 || !isfinite(mu_safe) || mu_safe <= 0.02 ||
      !isfinite(peak_kPa) || peak_kPa < 0.0) {
    return;
  }

  if (wm->has_last_t) {
    double dt = t_ms - wm->last_t_ms;
    if (dt <= 0.0) { out->reason = TGL_WM_REASON_NON_MONOTONIC; return; }
    if (dt > wm->cfg.max_gap_ms) { out->reason = TGL_WM_REASON_STALE_GAP; return; }
  }
  wm->has_last_t = 1;
  wm->last_t_ms = t_ms;

  inst_alpha = normal_N > 0.25 ? (peak_kPa / normal_N) : (wm->has_alpha ? wm->alpha_ema : 14.0);
  wm->alpha_ema = wm->has_alpha ? (0.65 * wm->alpha_ema + 0.35 * inst_alpha) : inst_alpha;
  wm->has_alpha = 1;

  if (wm->history_len == wm->cfg.window_size) {
    for (i = 1; i < wm->history_len; i++) wm->history[i - 1] = wm->history[i];
    wm->history_len--;
  }
  wm->history[wm->history_len].t_ms = t_ms;
  wm->history[wm->history_len].normal_N = normal_N;
  wm->history[wm->history_len].shear_N = shear_N;
  wm->history[wm->history_len].mu_safe = mu_safe;
  wm->history[wm->history_len].peak_kPa = peak_kPa;
  wm->history_len++;

  tgl_wm_fit_linear(wm->history, wm->history_len, 0, &t_slope, &t_std);
  tgl_wm_fit_linear(wm->history, wm->history_len, 1, &mu_slope, &mu_std);
  (void)mu_std;

  shear_rate_pos = tgl_clamp(t_slope > 0.0 ? t_slope : 0.0, 0.0, 25.0);
  mu_rate_neg = tgl_clamp(mu_slope < 0.0 ? mu_slope : 0.0, -2.0, 0.0);
  sigma_T = t_std < 0.6 ? t_std : 0.6;

  n_ceil_p = wm->cfg.peak_limit_kPa / (wm->alpha_ema > 1e-3 ? wm->alpha_ema : 1e-3);
  n_ceil = wm->cfg.max_force_N < n_ceil_p ? wm->cfg.max_force_N : n_ceil_p;

  dt_s = wm->cfg.dt_ms / 1000.0;
  max_step = wm->cfg.max_rate_N_s * dt_s;
  delay_steps = (int)floor(wm->cfg.latency_ms / wm->cfg.dt_ms + 0.5);
  if (delay_steps < 0) delay_steps = 0;
  if (delay_steps > TGL_WM_MAX_PIPELINE - 2) delay_steps = TGL_WM_MAX_PIPELINE - 2;

  /* Smith Predictor: propagate in-flight queued commands through slew limit */
  pred_n_after_delay = normal_N;
  active_len = wm->pipeline_len < delay_steps ? wm->pipeline_len : delay_steps;
  active_start = wm->pipeline_len - active_len;
  for (i = 0; i < active_len; i++) {
    pred_n_after_delay = tgl_clamp(wm->cmd_pipeline[active_start + i],
      pred_n_after_delay - max_step, pred_n_after_delay + max_step);
  }

  cur_res = mu_safe * normal_N - shear_N;
  min_hold_res = cur_res;
  max_safe_req = (wm->cfg.safety_factor * shear_N) / mu_safe;
  prev_hold_res = cur_res;
  backward_mpc = max_safe_req;
  if (cur_res <= 0.0) { out->has_tts = 1; out->tts_ms = 0; }

  for (k = 1; k <= wm->cfg.horizon_steps; k++) {
    double tau_s = (double)k * dt_s;
    double tau_eff = wm->cfg.damping_rate_s > 0.0
      ? (1.0 - exp(-wm->cfg.damping_rate_s * tau_s)) / wm->cfg.damping_rate_s
      : tau_s;
    double pred_T = shear_N + shear_rate_pos * tau_eff + 1.25 * sigma_T;
    double pred_mu = mu_safe + mu_rate_neg * tau_eff;
    double hold_res, hard_req, safe_req, req_now, max_reach;
    int actionable, reach_steps;
    if (pred_T < 0.0) pred_T = 0.0;
    if (pred_mu < 0.08) pred_mu = 0.08;
    h_pred_T[k - 1] = pred_T;
    h_pred_mu[k - 1] = pred_mu;

    hold_res = pred_mu * normal_N - pred_T;
    hard_req = pred_T / pred_mu;
    safe_req = (wm->cfg.safety_factor * pred_T) / pred_mu;
    if (hold_res < min_hold_res) min_hold_res = hold_res;
    if (safe_req > max_safe_req) max_safe_req = safe_req;

    if (!out->has_tts && hold_res <= 0.0) {
      double denom_r = prev_hold_res - hold_res;
      double frac = prev_hold_res > 0.0 ? prev_hold_res / (denom_r > 1e-6 ? denom_r : 1e-6) : 0.0;
      frac = tgl_clamp(frac, 0.0, 1.0);
      out->has_tts = 1;
      out->tts_ms = (int)floor((((double)(k - 1) + frac) * wm->cfg.dt_ms) + 0.5);
    }
    prev_hold_res = hold_res;

    if (hard_req > n_ceil + 1e-6) {
      horizon_infeasible = 1;
      inf_reason = TGL_WM_REASON_SLIP_VS_OVERPRESSURE;
    }

    actionable = k - delay_steps - 1;
    if (actionable < 0) actionable = 0;
    req_now = safe_req - (double)actionable * max_step;
    if (req_now > backward_mpc) backward_mpc = req_now;

    reach_steps = k - delay_steps;
    if (reach_steps < 1) reach_steps = 1;
    max_reach = pred_n_after_delay + (double)reach_steps * max_step;
    if (max_reach > n_ceil) max_reach = n_ceil;
    if (k == wm->cfg.horizon_steps && hard_req > max_reach + 0.45) {
      horizon_infeasible = 1;
      if (inf_reason == TGL_WM_REASON_NONE) inf_reason = TGL_WM_REASON_SLEW_UNREACHABLE;
    }
  }

  if (peak_kPa > wm->cfg.peak_limit_kPa + 1e-3) {
    horizon_infeasible = 1;
    inf_reason = TGL_WM_REASON_PEAK_LIMIT;
  }

  {
    double push_cmd;
    int max_pipe = delay_steps + 2;
    if (max_pipe < 1) max_pipe = 1;
    if (max_pipe > TGL_WM_MAX_PIPELINE) max_pipe = TGL_WM_MAX_PIPELINE;

    if (horizon_infeasible) {
      out->status = TGL_WM_HORIZON_INFEASIBLE;
      out->reason = inf_reason;
      out->recommended_N_valid = 0;
      push_cmd = pred_n_after_delay < n_ceil ? pred_n_after_delay : n_ceil;
    } else {
      double desired = max_safe_req > backward_mpc ? max_safe_req : backward_mpc;
      double next_N;
      if (desired > n_ceil) desired = n_ceil;
      next_N = tgl_clamp(desired, pred_n_after_delay - max_step, pred_n_after_delay + max_step);
      if (!supported && next_N < pred_n_after_delay) next_N = pred_n_after_delay;
      if (next_N > n_ceil) next_N = n_ceil;
      out->recommended_N = next_N;
      out->recommended_N_valid = 1;
      out->reason = TGL_WM_REASON_NONE;
      push_cmd = next_N;
      if (out->has_tts) out->status = TGL_WM_PREDICTIVE_SLIP_IMMINENT;
      else if (wm->alpha_ema * next_N >= wm->cfg.peak_limit_kPa * 0.92) out->status = TGL_WM_PREDICTIVE_OVERPRESSURE;
      else out->status = TGL_WM_SAFE;
    }

    if (wm->pipeline_len >= max_pipe) {
      for (i = 1; i < wm->pipeline_len; i++) wm->cmd_pipeline[i - 1] = wm->cmd_pipeline[i];
      wm->pipeline_len--;
    }
    wm->cmd_pipeline[wm->pipeline_len++] = push_cmd;
  }

  mpc_min_res = cur_res;
  sim_n = normal_N;
  for (i = 0; i < wm->cfg.horizon_steps; i++) {
    double mpc_res;
    if (i < active_len) {
      sim_n = tgl_clamp(wm->cmd_pipeline[active_start + i], sim_n - max_step, sim_n + max_step);
    } else if (!horizon_infeasible) {
      double target_step = sim_n + max_step;
      if (target_step > max_safe_req) target_step = max_safe_req;
      if (target_step > n_ceil) target_step = n_ceil;
      sim_n = target_step;
    }
    mpc_res = h_pred_mu[i] * sim_n - h_pred_T[i];
    if (mpc_res < mpc_min_res) mpc_min_res = mpc_res;
  }

  out->current_reserve_N = cur_res;
  out->min_hold_reserve_N = min_hold_res;
  out->min_mpc_reserve_N = mpc_min_res;
  out->force_ceiling_N = n_ceil;
  out->shear_rate_pos_N_s = shear_rate_pos;
  out->mu_rate_neg_per_s = mu_rate_neg;
}

/* ---------- Exact 2D Area-Overlap Conservative Cross-Sensor Projection ---------- */

typedef struct {
  int valid;
  double source_normal_N;
  double canonical_normal_N;
  double force_conservation_error_N;
  double coverage_ratio;
} tgl_project_stats_t;

static inline int tgl_project_canonical(
  const double *src_p_Pa,
  int s_rows,
  int s_cols,
  double ds_mm,
  double *dst_p_Pa,
  int t_rows,
  int t_cols,
  double dt_mm,
  tgl_project_stats_t *stats
) {
  int r, c, tr, tc, total_dst;
  double ws, hs, wt, ht, s_area, t_area, f_in = 0.0, f_out = 0.0;

  if (stats) {
    stats->valid = 0;
    stats->source_normal_N = 0.0;
    stats->canonical_normal_N = 0.0;
    stats->force_conservation_error_N = 0.0;
    stats->coverage_ratio = 0.0;
  }
  if (!src_p_Pa || !dst_p_Pa || s_rows <= 0 || s_cols <= 0 || t_rows <= 0 || t_cols <= 0) return 0;
  if (s_rows > 256 || s_cols > 256 || t_rows > 256 || t_cols > 256) return 0;
  if (!tgl_isfinite_range(ds_mm, 0.001, 1000.0) || !tgl_isfinite_range(dt_mm, 0.001, 1000.0)) return 0;

  total_dst = t_rows * t_cols;
  for (r = 0; r < total_dst; r++) dst_p_Pa[r] = 0.0;

  ws = (double)s_cols * ds_mm;
  hs = (double)s_rows * ds_mm;
  wt = (double)t_cols * dt_mm;
  ht = (double)t_rows * dt_mm;
  s_area = ds_mm * ds_mm * 1e-6;
  t_area = dt_mm * dt_mm * 1e-6;

  for (r = 0; r < s_rows; r++) {
    double sy0 = -hs * 0.5 + (double)r * ds_mm;
    double sy1 = sy0 + ds_mm;
    int tr_start = (int)floor((sy0 + ht * 0.5) / dt_mm);
    int tr_end = (int)floor((sy1 + ht * 0.5 - 1e-12) / dt_mm);
    if (tr_start < 0) tr_start = 0;
    if (tr_end >= t_rows) tr_end = t_rows - 1;
    for (c = 0; c < s_cols; c++) {
      double p = src_p_Pa[r * s_cols + c];
      double sx0, sx1;
      int tc_start, tc_end;
      if (!tgl_isfinite_range(p, 0.0, 1e9)) return 0;
      f_in += p * s_area;
      if (p == 0.0) continue;
      sx0 = -ws * 0.5 + (double)c * ds_mm;
      sx1 = sx0 + ds_mm;
      tc_start = (int)floor((sx0 + wt * 0.5) / dt_mm);
      tc_end = (int)floor((sx1 + wt * 0.5 - 1e-12) / dt_mm);
      if (tc_start < 0) tc_start = 0;
      if (tc_end >= t_cols) tc_end = t_cols - 1;
      for (tr = tr_start; tr <= tr_end; tr++) {
        double ty0 = -ht * 0.5 + (double)tr * dt_mm;
        double ty1 = ty0 + dt_mm;
        double ov_y = (sy1 < ty1 ? sy1 : ty1) - (sy0 > ty0 ? sy0 : ty0);
        if (ov_y <= 0.0) continue;
        for (tc = tc_start; tc <= tc_end; tc++) {
          double tx0 = -wt * 0.5 + (double)tc * dt_mm;
          double tx1 = tx0 + dt_mm;
          double ov_x = (sx1 < tx1 ? sx1 : tx1) - (sx0 > tx0 ? sx0 : tx0);
          if (ov_x <= 0.0) continue;
          dst_p_Pa[tr * t_cols + tc] += p * (ov_x * ov_y * 1e-6);
        }
      }
    }
  }

  for (r = 0; r < total_dst; r++) {
    f_out += dst_p_Pa[r];
    dst_p_Pa[r] /= t_area;
  }

  if (stats) {
    stats->valid = 1;
    stats->source_normal_N = f_in;
    stats->canonical_normal_N = f_out;
    stats->force_conservation_error_N = fabs(f_out - f_in);
    stats->coverage_ratio = f_in > 1e-9 ? (f_out / f_in) : 1.0;
  }
  return 1;
}

/* ---------- Manipulation Lifecycle Contact-Phase FSM & Anti-Midair-Release Interlock ---------- */

typedef enum {
  TGL_LC_APPROACH = 0,
  TGL_LC_UNILATERAL_CONTACT = 1,
  TGL_LC_TOUCHDOWN = 2,
  TGL_LC_LOAD_RAMP = 3,
  TGL_LC_LIFT_HOLD = 4,
  TGL_LC_PLACE_DESCENT = 5,
  TGL_LC_TABLE_CONTACT = 6,
  TGL_LC_UNLOAD_VERIFY = 7,
  TGL_LC_SAFE_RELEASE = 8,
  TGL_LC_FAULT_SAFE_HOLD = 9
} tgl_lc_phase_t;

typedef enum {
  TGL_LC_INTENT_APPROACH = 0,
  TGL_LC_INTENT_LIFT = 1,
  TGL_LC_INTENT_HOLD = 2,
  TGL_LC_INTENT_PLACE = 3,
  TGL_LC_INTENT_RELEASE = 4
} tgl_lc_intent_t;

typedef enum {
  TGL_LC_FAULT_NONE = 0,
  TGL_LC_FAULT_NON_FINITE = 1,
  TGL_LC_FAULT_SENSOR_DROPOUT = 2,
  TGL_LC_FAULT_NON_MONOTONIC = 3,
  TGL_LC_FAULT_STALE_GAP = 4,
  TGL_LC_FAULT_PEAK_LIMIT = 5,
  TGL_LC_FAULT_TABLE_OVERLOAD = 6,
  TGL_LC_FAULT_LATCHED = 7
} tgl_lc_fault_t;

typedef struct {
  double contact_thresh_N;
  double balance_max_ratio;
  double mu_safe;
  double safety_factor;
  double lift_shear_thresh_N;
  double unload_frac;
  double unload_abs_N;
  double upward_contact_N;
  double overload_reaction_N;
  double peak_limit_kPa;
  int dwell_frames;
  double stale_ms;
  double approach_N;
  double touchdown_hold_N;
  double release_step_N;
  double center_gain_mm_per_N;
} tgl_lc_config_t;

typedef struct {
  tgl_lc_config_t cfg;
  tgl_lc_phase_t phase;
  int has_last_t;
  double last_t_ms;
  double peak_hold_shear_N;
  int dwell_count;
  int premature_release_blocks;
} tgl_lc_state_t;

typedef struct {
  tgl_lc_phase_t phase;
  int recommended_N_valid;
  double recommended_N;
  int can_lift;
  int can_release;
  int halt_descent;
  double center_shift_mm;
  int premature_release_vetoed;
  int premature_release_blocks;
  int dwell_count;
  tgl_lc_fault_t fault;
} tgl_lc_result_t;

static inline void tgl_lifecycle_init(tgl_lc_state_t *st, const tgl_lc_config_t *cfg) {
  if (!st) return;
  if (cfg) {
    st->cfg = *cfg;
  } else {
    st->cfg.contact_thresh_N = 0.35;
    st->cfg.balance_max_ratio = 2.2;
    st->cfg.mu_safe = 0.45;
    st->cfg.safety_factor = 1.45;
    st->cfg.lift_shear_thresh_N = 0.85;
    st->cfg.unload_frac = 0.30;
    st->cfg.unload_abs_N = 0.35;
    st->cfg.upward_contact_N = 0.25;
    st->cfg.overload_reaction_N = 1.80;
    st->cfg.peak_limit_kPa = 160.0;
    st->cfg.dwell_frames = 3;
    st->cfg.stale_ms = 150.0;
    st->cfg.approach_N = 0.60;
    st->cfg.touchdown_hold_N = 1.20;
    st->cfg.release_step_N = 1.60;
    st->cfg.center_gain_mm_per_N = 2.5;
  }
  st->phase = TGL_LC_APPROACH;
  st->has_last_t = 0;
  st->last_t_ms = 0.0;
  st->peak_hold_shear_N = 0.0;
  st->dwell_count = 0;
  st->premature_release_blocks = 0;
}

static inline double tgl_lc_required_pad_N(const tgl_lc_config_t *c, double load_N) {
  double needed = ((load_N > 0.0 ? load_N : 0.0) / (2.0 * c->mu_safe)) * c->safety_factor;
  return needed > c->touchdown_hold_N ? needed : c->touchdown_hold_N;
}

static inline void tgl_lifecycle_step(
  tgl_lc_state_t *st,
  double t_ms,
  double fL,
  double fR,
  double shear_z_N,
  double peak_kPa,
  double expected_weight_N,
  tgl_lc_intent_t intent,
  int sensor_ok,
  tgl_lc_result_t *out
) {
  const tgl_lc_config_t *c;
  int left_c, right_c, bal_ok;
  double mean_N, min_N, max_N, ratio, req_N, unload_cut;

  if (!out) return;
  out->phase = TGL_LC_FAULT_SAFE_HOLD;
  out->recommended_N_valid = 0;
  out->recommended_N = 0.0;
  out->can_lift = 0;
  out->can_release = 0;
  out->halt_descent = 1;
  out->center_shift_mm = 0.0;
  out->premature_release_vetoed = 0;
  out->premature_release_blocks = st ? st->premature_release_blocks : 0;
  out->dwell_count = 0;
  out->fault = TGL_LC_FAULT_NON_FINITE;

  if (!st) return;
  c = &st->cfg;
  if (!isfinite(t_ms) || !isfinite(fL) || !isfinite(fR) || !isfinite(shear_z_N) || !isfinite(peak_kPa) || fL < -1e-6 || fR < -1e-6) {
    st->phase = TGL_LC_FAULT_SAFE_HOLD;
    st->dwell_count = 0;
    out->fault = TGL_LC_FAULT_NON_FINITE;
    return;
  }
  if (!sensor_ok) {
    st->last_t_ms = t_ms;
    st->has_last_t = 1;
    st->phase = TGL_LC_FAULT_SAFE_HOLD;
    st->dwell_count = 0;
    out->fault = TGL_LC_FAULT_SENSOR_DROPOUT;
    return;
  }
  if (st->has_last_t) {
    double dt = t_ms - st->last_t_ms;
    if (dt <= 0.0) {
      st->phase = TGL_LC_FAULT_SAFE_HOLD;
      st->dwell_count = 0;
      out->fault = TGL_LC_FAULT_NON_MONOTONIC;
      return;
    }
    if (dt > c->stale_ms) {
      st->last_t_ms = t_ms;
      st->phase = TGL_LC_FAULT_SAFE_HOLD;
      st->dwell_count = 0;
      out->fault = TGL_LC_FAULT_STALE_GAP;
      return;
    }
  }
  st->last_t_ms = t_ms;
  st->has_last_t = 1;

  if (peak_kPa > c->peak_limit_kPa) {
    st->phase = TGL_LC_FAULT_SAFE_HOLD;
    st->dwell_count = 0;
    out->fault = TGL_LC_FAULT_PEAK_LIMIT;
    return;
  }
  if (shear_z_N < -c->overload_reaction_N) {
    st->phase = TGL_LC_FAULT_SAFE_HOLD;
    st->dwell_count = 0;
    out->fault = TGL_LC_FAULT_TABLE_OVERLOAD;
    return;
  }
  if (st->phase == TGL_LC_FAULT_SAFE_HOLD) {
    out->fault = TGL_LC_FAULT_LATCHED;
    return;
  }

  if (!isfinite(expected_weight_N) || expected_weight_N < 0.0) expected_weight_N = 1.6;
  left_c = fL >= c->contact_thresh_N;
  right_c = fR >= c->contact_thresh_N;
  mean_N = 0.5 * (fL + fR);
  min_N = fL < fR ? fL : fR;
  max_N = fL > fR ? fL : fR;
  ratio = min_N > 1e-6 ? (max_N / min_N) : (max_N >= c->contact_thresh_N ? 1e9 : 1.0);
  bal_ok = left_c && right_c && (ratio <= c->balance_max_ratio);

  out->fault = TGL_LC_FAULT_NONE;
  out->halt_descent = 0;
  out->recommended_N_valid = 1;
  out->recommended_N = tgl_lc_required_pad_N(c, expected_weight_N > shear_z_N ? expected_weight_N : shear_z_N);

  if (st->phase == TGL_LC_APPROACH) {
    out->recommended_N = c->approach_N;
    if (bal_ok) {
      st->phase = TGL_LC_TOUCHDOWN;
      out->recommended_N = c->touchdown_hold_N;
    } else if ((left_c != right_c) || (left_c && right_c && ratio > c->balance_max_ratio)) {
      double mag = fabs(fL - fR) * c->center_gain_mm_per_N + 1.5;
      if (mag > 8.0) mag = 8.0;
      st->phase = TGL_LC_UNILATERAL_CONTACT;
      out->center_shift_mm = (fL > fR ? 1.0 : -1.0) * mag;
      out->recommended_N = max_N > c->approach_N ? max_N : c->approach_N;
    }
  } else if (st->phase == TGL_LC_UNILATERAL_CONTACT) {
    if (bal_ok) {
      st->phase = TGL_LC_TOUCHDOWN;
      out->recommended_N = c->touchdown_hold_N;
    } else if (!left_c && !right_c) {
      st->phase = TGL_LC_APPROACH;
      out->recommended_N = c->approach_N;
    } else {
      double mag = fabs(fL - fR) * c->center_gain_mm_per_N + 1.5;
      double cap = max_N < c->touchdown_hold_N ? max_N : c->touchdown_hold_N;
      if (mag > 8.0) mag = 8.0;
      out->center_shift_mm = (fL >= fR ? 1.0 : -1.0) * mag;
      out->recommended_N = cap > c->approach_N ? cap : c->approach_N;
    }
  } else if (st->phase == TGL_LC_TOUCHDOWN) {
    out->recommended_N = c->touchdown_hold_N;
    if (!bal_ok && (left_c != right_c)) {
      st->phase = TGL_LC_UNILATERAL_CONTACT;
      out->center_shift_mm = fL > fR ? 2.0 : -2.0;
    } else if (intent == TGL_LC_INTENT_LIFT || intent == TGL_LC_INTENT_HOLD || mean_N >= c->touchdown_hold_N * 0.9) {
      st->phase = TGL_LC_LOAD_RAMP;
      out->recommended_N = tgl_lc_required_pad_N(c, expected_weight_N);
    }
  } else if (st->phase == TGL_LC_LOAD_RAMP) {
    req_N = tgl_lc_required_pad_N(c, expected_weight_N > shear_z_N ? expected_weight_N : shear_z_N);
    out->recommended_N = req_N;
    out->can_lift = bal_ok && (mean_N >= req_N * 0.95);
    if (shear_z_N >= c->lift_shear_thresh_N) {
      if (shear_z_N > st->peak_hold_shear_N) st->peak_hold_shear_N = shear_z_N;
      st->phase = TGL_LC_LIFT_HOLD;
    } else if (intent == TGL_LC_INTENT_RELEASE && shear_z_N > c->unload_abs_N) {
      st->premature_release_blocks += 1;
      out->premature_release_vetoed = 1;
    }
  } else if (st->phase == TGL_LC_LIFT_HOLD) {
    double ref_load = expected_weight_N;
    if (shear_z_N > st->peak_hold_shear_N) st->peak_hold_shear_N = shear_z_N;
    if (st->peak_hold_shear_N > ref_load) ref_load = st->peak_hold_shear_N;
    out->recommended_N = tgl_lc_required_pad_N(c, ref_load);
    out->can_lift = 1;
    if (intent == TGL_LC_INTENT_RELEASE) {
      st->premature_release_blocks += 1;
      out->premature_release_vetoed = 1;
    } else if (intent == TGL_LC_INTENT_PLACE) {
      st->phase = TGL_LC_PLACE_DESCENT;
    }
  } else if (st->phase == TGL_LC_PLACE_DESCENT) {
    if (shear_z_N > st->peak_hold_shear_N) st->peak_hold_shear_N = shear_z_N;
    if (expected_weight_N > st->peak_hold_shear_N) st->peak_hold_shear_N = expected_weight_N;
    unload_cut = st->peak_hold_shear_N * c->unload_frac;
    if (c->unload_abs_N > unload_cut) unload_cut = c->unload_abs_N;
    if (shear_z_N <= unload_cut || shear_z_N <= -c->upward_contact_N) {
      out->halt_descent = 1;
      st->dwell_count = fabs(shear_z_N) <= c->unload_abs_N ? 1 : 0;
      st->phase = TGL_LC_TABLE_CONTACT;
    } else if (intent == TGL_LC_INTENT_RELEASE) {
      st->premature_release_blocks += 1;
      out->premature_release_vetoed = 1;
    }
  } else if (st->phase == TGL_LC_TABLE_CONTACT) {
    int target_prev = c->dwell_frames - 1;
    if (target_prev < 1) target_prev = 1;
    out->halt_descent = 1;
    unload_cut = st->peak_hold_shear_N * c->unload_frac;
    if (c->unload_abs_N > unload_cut) unload_cut = c->unload_abs_N;
    if (shear_z_N > unload_cut) {
      st->dwell_count = 0;
      st->phase = TGL_LC_PLACE_DESCENT;
      out->halt_descent = 0;
    } else {
      if (fabs(shear_z_N) <= c->unload_abs_N) st->dwell_count += 1;
      else st->dwell_count = 0;
      if (st->dwell_count >= target_prev) st->phase = TGL_LC_UNLOAD_VERIFY;
    }
  } else if (st->phase == TGL_LC_UNLOAD_VERIFY) {
    out->halt_descent = 1;
    unload_cut = st->peak_hold_shear_N * c->unload_frac;
    if (c->unload_abs_N > unload_cut) unload_cut = c->unload_abs_N;
    if (shear_z_N > unload_cut) {
      st->dwell_count = 0;
      st->phase = TGL_LC_PLACE_DESCENT;
      out->halt_descent = 0;
    } else {
      if (fabs(shear_z_N) <= c->unload_abs_N) st->dwell_count += 1;
      if (st->dwell_count >= c->dwell_frames) {
        double next_r = mean_N - c->release_step_N;
        st->phase = TGL_LC_SAFE_RELEASE;
        out->can_release = 1;
        out->recommended_N = next_r > 0.0 ? next_r : 0.0;
      } else {
        out->recommended_N = c->touchdown_hold_N;
      }
    }
  } else if (st->phase == TGL_LC_SAFE_RELEASE) {
    double next_r = mean_N - c->release_step_N;
    out->halt_descent = 1;
    out->can_release = 1;
    out->recommended_N = next_r > 0.0 ? next_r : 0.0;
  }

  out->phase = st->phase;
  out->dwell_count = st->dwell_count;
  out->premature_release_blocks = st->premature_release_blocks;
}

#ifdef __cplusplus
}
#endif

#endif /* TACTILE_GRIP_CORE_H */
