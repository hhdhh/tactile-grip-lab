#!/usr/bin/env node
// Unified CLI entrypoint for Tactile Grip Lab. Zero dependencies; dispatches cleanly
// to the standalone tools while keeping every direct tool command 100% compatible.
'use strict';
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Hand = require('../src/hand');
const Compliance = require('../src/compliance');

const COMMANDS = {
  live:      { script: 'live.js',           desc: '启动本机回环只读实时触觉工作台 (127.0.0.1:8765)' },
  replay:    { script: 'replay.js',         desc: '离线回放 JSON/JSONL 记录并逐帧输出评估结果' },
  diff:      { script: 'replay-diff.js',    desc: '逐帧对比两份触觉记录或两种策略配置的决策与安全余量差异' },
  stream:    { script: 'stream.js',         desc: '从标准输入逐行评估 JSONL 触觉流' },
  doctor:    { script: 'doctor.js',         desc: '体检记录时序、缺帧、标定、卡死格点与饱和度' },
  calibrate: { script: 'calibrate.js',      desc: '使用保序回归 (PAVA) 拟合单调分段线性标定 LUT' },
  benchmark: { script: 'benchmark.js',      desc: '运行 6 场景 × 3 策略软件消融对比评测' },
  arena:     { script: 'arena.js',          desc: '运行 12 大闭环物理/结构/插装/辨识/线缆/热防烫/主动触探/75ms MPC/跨传感器迁移竞技场排行榜' },
  shield:    { script: 'shield-bench.js',   desc: '运行对抗性 VLA 幻觉安全护盾评测（CBF 包络滤波）' },
  thermal:   { script: 'thermal-bench.js',  desc: '运行瞬态热触觉材质蓄热系数辨识与高温防烫评测' },
  sim2real:  { script: 'sim2real-bench.js', desc: '运行 Sim-to-Real 硬件扰动域随机化压测（支持 --latex / --html）' },
  explore:   { script: 'explore-bench.js',  desc: '运行主动触觉轮廓重建与信息增益 NBV 触探评测（支持 --html）' },
  worldmodel:{ script: 'worldmodel-bench.js', desc: '运行 75 ms 时延下短视界触觉世界模型与 MPC 预测评测（支持 --latex / --html）' },
  transfer:  { script: 'transfer-bench.js', desc: '运行跨传感器物理重映射与在线零漂/老化再标定评测（支持 --latex / --html）' },
  lifecycle: { script: 'lifecycle-bench.js', desc: '运行全周期取放接触相态状态机与防空中误放安全互锁评测（支持 --latex / --html）' },
  stress:    { script: 'stress.js',         desc: '运行纳秒级吞吐量与 p50/p95/p99 实时延迟压力评测' },
  'stream-bench': { script: 'stream-bench.js', desc: '压测本机回环实时工作台 HTTP/SSE 延迟抖动与只读安全守卫' },
  report:    { script: 'report.js',         desc: '生成离线自包含 CSP 安全 SVG 研究报告' },
  showcase:  { script: 'showcase.js',       desc: '生成自包含无脚本 SVG 全景架构与策略竞技场展示页' },
  'paper-bundle': { script: 'paper-bundle.js', desc: '一键导出可复现论文研究产物包（7 份 SVG 报告 + LaTeX 表格 + SHA-256 清单）' },
  'eval-trials':  { script: 'eval-trials.js',  desc: '统计评估台架试验 trials.csv（Wilson 95% CI / 提前量分布 / 极值告警）' },
  export:    { script: 'export-dataset.js', desc: '导出标准 NumPy v1.0 (.npy) 张量与 RLDS JSONL 数据集' },
  annotate:  { script: 'annotate.js',       desc: '通过 TactilePipeline 自动标注事件并生成多轨 SVG 时间轴报告' },
  audit:     { script: 'audit.js',          desc: '一键审计零依赖、回环只读安全、CSP 与 28 核心引擎健康状态' },
  'release-check': { script: 'release-check.js', desc: '一键运行本地发布候选 13 门禁总检（审计/SDK/扫参/竞技场/压测/护盾/Sim2Real/主动触探/世界模型/跨传感器迁移/全周期相态互锁/单测）' },
  scaffold:  { script: 'scaffold.js',       desc: '一键生成自定义传感器适配器、灵巧手构型或 Pipeline 插件脚手架' },
  image:     { script: 'image.js',          desc: '导出 16 位数值灰度 PNG（10 Pa / code）' },
  verify:    { script: 'verify-browser.js', desc: '运行零依赖无头 Chrome CDP 浏览器端到端验收' },
  build:     { script: 'build.js',          desc: '重新打包或校验离线单文件 demo.html' },
  package:   { script: 'package.js',        desc: '校验文件清单或创建本地候选 ZIP 归档（不发布）' }
};

function printHelp() {
  console.log('Tactile Grip Lab · 统一命令行工具 (v0.4.0-dev · 研究软件)\n');
  console.log('用法: node tools/tactile.js <command> [args...]\n');
  console.log('可用命令:');
  console.log(`  ${'info'.padEnd(11)} 查看框架内置引擎、灵巧手构型与柔顺物体原型 (--json)`);
  for (const [k, v] of Object.entries(COMMANDS)) {
    console.log(`  ${k.padEnd(11)} ${v.desc}`);
  }
}

function printInfo(asJson) {
  const info = {
    name: 'Tactile Grip Lab',
    channel: 'v0.4.0-dev',
    zero_dependencies: true,
    read_only_research_prototype: true,
    models: ['observe', 'pinch', 'tripod', 'multifinger'],
    engines: ['grip', 'input', 'lab', 'monitor', 'sources', 'wrench', 'incipient', 'fingerprint', 'hand', 'physics', 'compliance', 'pipeline', 'manipulation', 'texture', 'bimanual', 'semantic', 'health', 'visuotactile', 'assembly', 'estimator', 'cable', 'shield', 'thermal', 'sim2real', 'exploration', 'worldmodel', 'transfer', 'lifecycle'],
    hand_profiles: Hand.listProfiles().map(p => ({ id: p.id, short: p.short, dof: p.dof, underactuated: p.underactuated })),
    compliance_objects: Compliance.listObjects().map(o => ({ id: o.id, short: o.short, k_N_mm: o.k_N_mm, buckle_mm: o.buckle_mm })),
    commands: ['info', ...Object.keys(COMMANDS)]
  };
  if (asJson) {
    console.log(JSON.stringify(info, null, 2));
    return;
  }
  console.log(`${info.name} (${info.channel}) · 零第三方依赖 · 只读研究原型`);
  console.log(`核心引擎 (${info.engines.length}): ${info.engines.join(', ')}`);
  console.log(`灵巧手参考构型 (${info.hand_profiles.length}): ${info.hand_profiles.map(p => `${p.id}(${p.dof}-DOF)`).join(', ')}`);
  console.log(`柔顺物体原型 (${info.compliance_objects.length}): ${info.compliance_objects.map(o => o.id).join(', ')}`);
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }
  if (cmd === 'info') {
    printInfo(rest.includes('--json'));
    return;
  }
  const entry = COMMANDS[cmd];
  if (!entry) {
    console.error(`Unknown command: ${cmd}\nRun "node tools/tactile.js help" to list commands.`);
    process.exitCode = 1;
    return;
  }
  const target = path.join(__dirname, entry.script);
  const res = spawnSync(process.execPath, [target, ...rest], { stdio: 'inherit' });
  if (res.error) throw res.error;
  process.exitCode = res.status ?? 1;
}

if (require.main === module) main();
module.exports = { COMMANDS };
