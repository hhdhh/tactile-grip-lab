// Zero-dependency TypeScript declarations for Tactile Grip Lab (v0.4.0-dev).
// Read-only research framework — no actuator write path.

export const VERSION: string;
export const DISCLAIMER: string;
export const ENGINES: readonly string[];

export type GraspModel = 'observe' | 'pinch' | 'tripod' | 'multifinger';
export type AdviceState = 'HOLD' | 'RAISE' | 'TRIM' | 'OBSERVE' | 'BLOCK' | 'FAULT';

export interface FingerSpec {
  id: string;
  side: 'a' | 'b';
  share: number;
}

export interface PadReading {
  id: string;
  status: 'ok' | 'saturated' | 'fault' | 'stale' | string;
  pitch_mm: number;
  p_Pa: number[][];
  shear_N?: [number, number] | null;
  twist_Nmm?: number | null;
}

export interface TactileFrame {
  t_ms: number;
  phase: 'free' | 'supported';
  slip: boolean;
  load_N?: number;
  pads: PadReading[];
  seq?: number;
}

export interface AdvisorConfig {
  model: GraspModel;
  load_N?: number;
  mu?: number;
  factor?: number;
  limit_N: number;
  limit_Pa: number;
  rate_N_s?: number;
  fingers?: FingerSpec[];
  contacts?: Record<string, { limit_N?: number; limit_Pa?: number; mu?: number; torsion_radius_mm?: number }>;
  motion_guard?: { speed_mm_s: number; dwell_ms: number; utilization: number };
}

export interface TactileRecording {
  version: 1;
  config: AdvisorConfig;
  hand_profile?: string;
  frames: TactileFrame[];
}

export interface PadFeatures {
  id: string;
  normal_N: number;
  peak_Pa: number;
  area_mm2: number;
  cop_mm: [number, number] | null;
  tangent_N?: number;
  up_N?: number;
  reserve_N?: number;
  utilization?: number;
  edge_fraction?: number;
  cop_speed_mm_s?: number;
  footprint?: 'none' | 'spot' | 'band' | 'patch';
}

export interface AdvisorResult {
  state: AdviceState;
  reason?: string;
  next_N: number[] | null;
  required_N?: number;
  load_N?: number;
  critical_pad?: string;
  motion_pad?: string;
  pads: PadFeatures[];
}

export namespace Grip {
  export function features(pad: PadReading): PadFeatures;
  export class Advisor {
    constructor(config: AdvisorConfig);
    step(frame: TactileFrame, now_ms: number): AdvisorResult;
  }
}

export namespace Input {
  export function convert(raw: unknown): TactileRecording;
  export class Converter {
    constructor(header: Record<string, unknown>);
    convert(frame: Record<string, unknown>): TactileFrame;
  }
}

export namespace Lab {
  export function parse(text: string): TactileRecording;
  export function open(record: unknown): { recording: TactileRecording; results: AdvisorResult[] };
  export function replay(record: unknown): AdvisorResult[];
  export function frame(cfg: AdvisorConfig, t_ms: number, q: number, opts?: Record<string, unknown>): TactileFrame;
  export class Session {
    constructor(header: Record<string, unknown>);
    push(frame: Record<string, unknown>, receiptTimeMs: number): { frame: TactileFrame; result: AdvisorResult };
  }
  export class Library {
    readonly size: number;
    learn(label: string, frame: TactileFrame): void;
    match(frame: TactileFrame): { label: string | null; distance?: number; reason?: string };
  }
}

export namespace Monitor {
  export function locateEvent(recording: TactileRecording, event: Record<string, unknown>): number;
  export function describeEventLocation(snapshot: Record<string, unknown>, event: Record<string, unknown>): string;
  export class Monitor {
    constructor(opts?: Record<string, unknown>);
    ingestHeader(header: Record<string, unknown>, nowMs?: number): void;
    ingestFrame(frame: Record<string, unknown>, nowMs?: number): Record<string, unknown>;
    snapshot(nowMs?: number): Record<string, unknown>;
  }
}

export namespace Sources {
  export function parseLine(line: string): Record<string, unknown>;
  export function streamLines(readable: unknown, onItem: (item: Record<string, unknown>) => void): Promise<void>;
}

export namespace Wrench {
  export function analyzeWrench(contacts: Record<string, unknown>[], opts?: Record<string, unknown>): Record<string, unknown>;
  export function fromPlanarFrame(frame: TactileFrame, result: AdvisorResult, cfg: AdvisorConfig, opts?: Record<string, unknown>): Record<string, unknown>;
}

export namespace Incipient {
  export class IncipientDetector {
    constructor(opts?: Record<string, unknown>);
    reset(): void;
    step(frame: TactileFrame, result: AdvisorResult): Record<string, unknown>;
  }
}

export namespace Fingerprint {
  export function extractFingerprint(frame: TactileFrame): Record<string, unknown>;
  export class CrossSensorBank {
    readonly size: number;
    learn(label: string, frame: TactileFrame): void;
    match(frame: TactileFrame): Record<string, unknown>;
    project2D(probe?: TactileFrame): Record<string, unknown>;
  }
}

export namespace Hand {
  export const PROFILES: Record<string, Record<string, unknown>>;
  export function listProfiles(): Record<string, unknown>[];
  export function getProfile(id: string): Record<string, unknown> | null;
  export function buildConfig(id: string, opts?: Record<string, unknown>): AdvisorConfig;
  export function analyzeHand(id: string, frame: TactileFrame, result: AdvisorResult, opts?: Record<string, unknown>): Record<string, unknown>;
}

export namespace Physics {
  export function runEpisode(opts?: Record<string, unknown>): Record<string, unknown>;
  export class ClosedLoopSandbox {
    constructor(opts?: Record<string, unknown>);
    step(): Record<string, unknown>;
  }
}

export namespace Compliance {
  export function listObjects(): Record<string, unknown>[];
  export function getObject(id: string): Record<string, unknown> | null;
  export function simulateTouchFrame(objectId: string, t_ms: number, compression_mm: number, opts?: Record<string, unknown>): Record<string, unknown>;
  export class ComplianceAnalyzer {
    constructor(opts?: Record<string, unknown>);
    step(frame: TactileFrame, result: AdvisorResult | null, opts?: Record<string, unknown>): Record<string, unknown>;
  }
}

export namespace Pipeline {
  export interface PipelinePlugin {
    name: string;
    critical?: boolean;
    onFrame(ctx: Readonly<Record<string, unknown>>): Record<string, unknown> | void;
  }
  export class TactilePipeline {
    constructor(header: Record<string, unknown>, opts?: Record<string, unknown>);
    use(plugin: PipelinePlugin): this;
    reset(): void;
    step(frame: TactileFrame, now_ms?: number): Record<string, unknown>;
  }
  export function runRecording(rec: TactileRecording, opts?: Record<string, unknown>): Record<string, unknown>;
}

export namespace Manipulation {
  export function computePivotCorridor(opts: Record<string, unknown>): Record<string, unknown>;
  export function planFingerGait(profileId: string, frame: TactileFrame, result: AdvisorResult, opts?: Record<string, unknown>): Record<string, unknown>;
  export class PivotSimulator {
    constructor(opts?: Record<string, unknown>);
    step(): Record<string, unknown>;
  }
}

export namespace Texture {
  export function synthesizeSignal(kind: string, samples?: number, fsHz?: number, amp?: number): number[];
  export function analyzeWindow(samples: number[], fsHz?: number): Record<string, unknown>;
}

export namespace Bimanual {
  export function evaluateCoCarry(left: Record<string, unknown>, right: Record<string, unknown>, opts?: Record<string, unknown>): Record<string, unknown>;
  export class HandoverSimulator {
    constructor(opts?: Record<string, unknown>);
    step(): Record<string, unknown>;
  }
}

export namespace Semantic {
  export const DISCLAIMER: string;
  export function tokenizeStep(input: Record<string, unknown>): {
    tokens: string[];
    token_string: string;
    summary_zh: string;
    summary_en: string;
    disclaimer: string;
  };
}

export namespace Health {
  export function injectFaults(pad: PadReading, opts?: Record<string, unknown>): PadReading;
  export function analyzePad(pad: PadReading, opts?: Record<string, unknown>): Record<string, unknown>;
}

export namespace VisuoTactile {
  export function fusePose(vision: Record<string, unknown>, tactile: Record<string, unknown>, opts?: Record<string, unknown>): Record<string, unknown>;
  export class OcclusionSimulator {
    constructor(opts?: Record<string, unknown>);
    step(): Record<string, unknown>;
  }
}

export namespace Assembly {
  export const DISCLAIMER: string;
  export function evaluateInsertion(obs?: Record<string, unknown>, geom?: Record<string, unknown>): Record<string, unknown>;
  export class InsertionSimulator {
    constructor(opts?: Record<string, unknown>);
    step(): Record<string, unknown>;
  }
}

export namespace Estimator {
  export const MU_GRID: readonly number[];
  export const DISCLAIMER: string;
  export function listArchetypes(): Record<string, unknown>[];
  export function getArchetype(id: string): Record<string, unknown> | null;
  export class OnlinePropertyEstimator {
    constructor(opts?: Record<string, unknown>);
    reset(): void;
    update(obs?: Record<string, unknown>): Record<string, unknown>;
    snapshot(ratio?: number, shearN?: number): Record<string, unknown>;
  }
  export class UnknownObjectSimulator {
    constructor(opts?: Record<string, unknown>);
    step(): Record<string, unknown>;
    run(steps?: number): Record<string, unknown>;
  }
}

export namespace Cable {
  export const DISCLAIMER: string;
  export function extractCablePose(pad: PadReading): Record<string, unknown>;
  export function synthesizeCablePad(opts?: Record<string, unknown>): PadReading;
  export function evaluateCableSlide(pose: Record<string, unknown>, obs?: Record<string, unknown>, cfg?: Record<string, unknown>): Record<string, unknown>;
  export class CableFollowSimulator {
    constructor(opts?: Record<string, unknown>);
    step(): Record<string, unknown>;
    run(steps?: number): Record<string, unknown>;
  }
}

export namespace Shield {
  export const DISCLAIMER: string;
  export class TactileSafetyShield {
    constructor(opts?: Record<string, unknown>);
    reset(): void;
    filter(proposedN: number, ctx?: Record<string, unknown>): Record<string, unknown>;
    summary(): Record<string, unknown>;
  }
  export function runAdversarialBenchmark(): Record<string, unknown>;
}

export namespace Thermal {
  export const MATERIALS: Record<string, Record<string, unknown>>;
  export const DISCLAIMER: string;
  export function listMaterials(): Record<string, unknown>[];
  export function getMaterial(id: string): Record<string, unknown> | null;
  export function classifyEffusivity(eHat: number): string;
  export class ThermalContactEstimator {
    constructor(opts?: Record<string, unknown>);
    reset(): void;
    update(obs?: Record<string, unknown>): Record<string, unknown>;
  }
  export class ThermalContactSimulator {
    constructor(opts?: Record<string, unknown>);
    reset(): void;
    step(): Record<string, unknown>;
    run(steps?: number): Record<string, unknown>;
  }
  export function runThermalBenchmark(): Record<string, unknown>;
}

export namespace Sim2Real {
  export const REGIMES: Record<string, Record<string, unknown>>;
  export const DISCLAIMER: string;
  export function createRng(seed?: number): () => number;
  export function wilsonCI95(successes: number, total: number): [number, number];
  export function sampleHardwareDomain(regimeId: string, rng: () => number): Record<string, unknown>;
  export function runSingleTrial(domain: Record<string, unknown>, policyId: string, seed: number): Record<string, unknown>;
  export function runSim2RealSuite(opts?: { trialsPerRegime?: number; seed?: number }): Record<string, unknown>;
}

export namespace Exploration {
  export const N_BINS: number;
  export const BIN_DEG: number;
  export const SHAPES: Record<string, Record<string, unknown>>;
  export const DISCLAIMER: string;
  export function listShapes(): Record<string, unknown>[];
  export function getShape(id: string): Record<string, unknown> | null;
  export function sampleTrueContour(shapeId: string): number[];
  export class TactileShapeBelief {
    constructor(opts?: Record<string, unknown>);
    reset(): void;
    observe(binIdx: number, radiusMm: number, opts?: Record<string, unknown>): Record<string, unknown>;
    selectNextTouch(curBin?: number): Record<string, unknown>;
    recommendAntipodalGrasp(): Record<string, unknown> | null;
    evaluateAgainst(trueContour: number[]): Record<string, unknown>;
    snapshot(): Record<string, unknown>;
  }
  export function runExplorationEpisode(shapeId: string, strategy: string, opts?: Record<string, unknown>): Record<string, unknown>;
  export function runExplorationBenchmark(opts?: { touches?: number; seed?: number }): Record<string, unknown>;
}

export namespace WorldModel {
  export const SCENARIOS: Record<string, Record<string, unknown>>;
  export const DISCLAIMER: string;
  export class TactileWorldModel {
    constructor(opts?: Record<string, unknown>);
    reset(): void;
    observe(obs?: Record<string, unknown>): Record<string, unknown>;
  }
  export function runScenarioEpisode(scenarioId: string, policyId: string): Record<string, unknown>;
  export function runWorldModelBenchmark(): Record<string, unknown>;
}

export namespace Transfer {
  export const SENSOR_ARCHETYPES: Record<string, Record<string, unknown>>;
  export const DISCLAIMER: string;
  export function padSummary(pad: PadReading): Record<string, unknown>;
  export function projectPadToCanonical(pad: PadReading, targetSpec?: Record<string, unknown>): Record<string, unknown>;
  export class OnlineRecalibrator {
    constructor(opts?: Record<string, unknown>);
    reset(): void;
    observeUnloaded(pad: PadReading): Record<string, unknown>;
    observeReferenceLoad(pad: PadReading, referenceNormalN: number): Record<string, unknown>;
    apply(pad: PadReading): Record<string, unknown>;
    snapshot(): Record<string, unknown>;
  }
  export function synthesizePhysicalLoad(archetypeId: string, opts?: Record<string, unknown>): Record<string, unknown>;
  export function runTransferBenchmark(): Record<string, unknown>;
}

export namespace Lifecycle {
  export const PHASES: readonly string[];
  export const DEFAULT_CFG: Readonly<Record<string, number>>;
  export const LIFECYCLE_SCENARIOS: readonly Record<string, unknown>[];
  export const DISCLAIMER: string;
  export function evaluateReleaseGate(obs?: Record<string, unknown>, cfg?: Record<string, unknown>): {
    can_release: boolean;
    release_gate: string;
    reason: string;
  };
  export class TactileLifecycleFSM {
    constructor(cfg?: Record<string, unknown>);
    reset(): void;
    step(obs?: Record<string, unknown>): Record<string, unknown>;
  }
  export function runLifecycleEpisode(scenarioId: string, controllerId: string): Record<string, unknown>;
  export function runLifecycleBenchmark(): Record<string, unknown>;
}

export function createPipeline(header: Record<string, unknown>, opts?: Record<string, unknown>): Pipeline.TactilePipeline;
