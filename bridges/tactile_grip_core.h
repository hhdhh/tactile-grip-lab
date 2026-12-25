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

#define TGL_VERSION "0.4.0-dev"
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

#ifdef __cplusplus
}
#endif

#endif /* TACTILE_GRIP_CORE_H */
