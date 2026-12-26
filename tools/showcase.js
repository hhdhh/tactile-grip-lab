#!/usr/bin/env node
// Generate a self-contained, zero-script, CSP-safe HTML Architecture & Evaluation Showcase Portal
// powered by live Audit, Policy Arena, Dexterous Hand Profiles, and Compliance Archetypes.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Hand = require('../src/hand');
const Compliance = require('../src/compliance');
const { runArena } = require('./arena');
const { runAudit } = require('./audit');

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function buildShowcaseHtml() {
  const audit = runAudit();
  const arena = runArena();
  const hands = Hand.listProfiles();
  const objects = Compliance.listObjects();
  const engineNames = Object.keys(audit.checks.engines.exports);
  const topScore = arena.leaderboard[0]?.score ?? 0;

  // SVG Horizontal Bar Chart for Policy Arena
  const barRows = arena.leaderboard.map((row, idx) => {
    const y = 32 + idx * 44;
    const maxW = 460;
    const w = Math.max(8, Math.round((row.score / 100) * maxW));
    const fill = row.score === 100 ? '#137369' : row.score >= 80 ? '#2b7a9b' : row.score >= 40 ? '#d98a26' : '#c9412b';
    return `
      <text x="16" y="${y + 18}" font-size="13" font-weight="600" fill="#173436">${esc(row.label)}</text>
      <rect x="240" y="${y + 4}" width="${maxW}" height="22" rx="4" fill="#e9efed"/>
      <rect x="240" y="${y + 4}" width="${w}" height="22" rx="4" fill="${fill}"/>
      <text x="${248 + w}" y="${y + 19}" font-size="12" font-family="Consolas,monospace" font-weight="700" fill="#142e32">${row.score}/100 (${row.passed}/${row.total})</text>
    `;
  }).join('');

  const handCards = hands.map(h => {
    const full = Hand.getProfile(h.id);
    return `
    <div class="mini-card">
      <strong>${esc(full.short)}</strong>
      <span class="tag">${full.dof}-DOF · ${full.underactuated ? '欠驱动' : '全驱动'}</span>
      <p>${esc(full.zones.map(z => z.id).join(' · '))}</p>
    </div>`;
  }).join('');

  const objCards = objects.map(o => `
    <div class="mini-card">
      <strong>${esc(o.short)}</strong>
      <span class="tag">k=${o.k_N_mm} N/mm${o.buckle_mm !== null ? ` · 屈曲 ${o.buckle_mm}mm` : ''}</span>
      <p>安全参考峰压 ${(o.safe_Pa / 1000).toFixed(0)} kPa</p>
    </div>`).join('');

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Tactile Grip Lab · 通用机器人触觉感知与反馈框架全景展示</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f6f2;color:#173234;font:14px/1.6 "Helvetica Neue",Arial,"Noto Sans CJK SC",sans-serif}
main{width:min(1040px,94%);margin:24px auto 48px}
.hero{background:linear-gradient(135deg,#103b3f,#1a5e63);color:#f5f7f2;padding:28px 32px;border-radius:12px}
.hero h1{margin:0 0 8px;font-size:28px;letter-spacing:-.5px}.hero p{margin:0;opacity:.92;max-width:780px}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-top:20px}
.kpi{background:rgba(255,255,255,.12);padding:12px 14px;border-radius:8px}.kpi strong{display:block;font:700 22px Consolas,monospace;color:#fff}
.kpi span{font-size:12px;opacity:.88}
section{background:#fff;border:1px solid #e1e8e5;border-radius:10px;padding:22px 24px;margin-top:18px}
h2{margin:0 0 12px;font-size:18px;color:#13383b}svg{width:100%;height:auto;display:block;background:#fbfcfa;border:1px solid #e5ebe8;border-radius:8px}
.chips{display:flex;flex-wrap:wrap;gap:7px}.chip{padding:4px 10px;border-radius:5px;background:#e8f2ef;color:#14564f;font:600 12px Consolas,monospace}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.mini-card{background:#f6f9f7;border:1px solid #e0e8e5;border-radius:8px;padding:12px 14px}
.mini-card strong{display:block;font-size:14px;color:#14383b}.tag{display:inline-block;margin:4px 0;padding:2px 6px;border-radius:4px;background:#e2efeb;color:#145750;font:600 11px Consolas,monospace}
.mini-card p{margin:4px 0 0;font-size:12px;color:#516666}
footer{margin-top:18px;font-size:12.5px;color:#526766;text-align:center}
@media(max-width:760px){.kpis{grid-template-columns:repeat(2,1fr)}}
</style></head><body><main>
<header class="hero">
  <h1>Tactile Grip Lab · 通用机器人触觉感知与自适应抓握框架</h1>
  <p>零第三方依赖 · 跨厂商标定（LUT / PAVA）· 5 大灵巧手构型 · 3D 力旋量 · 初滑剥离 · 物理闭环 · 柔顺防压溃 · 手内操作 · 双臂安全交接 · 视触融合 · CBF 护盾 · 热触觉防烫 · Sim-to-Real · 主动触探 · 预测世界模型 MPC · 只读 MCP 服务</p>
  <div class="kpis">
    <div class="kpi"><strong>${audit.checks.engines.count}</strong><span>核心引擎模块</span></div>
    <div class="kpi"><strong>${hands.length}</strong><span>灵巧手参考构型</span></div>
    <div class="kpi"><strong>${topScore}/100</strong><span>${arena.challenges.length} 任务策略竞技场</span></div>
    <div class="kpi"><strong>${audit.checks.zero_deps.ok ? '0' : 'ERR'}</strong><span>第三方依赖包</span></div>
    <div class="kpi"><strong>${audit.checks.build_pkg.allowlist_files ?? '—'}</strong><span>清单可审阅文件</span></div>
  </div>
</header>

<section><h2>分层系统架构（严格只读安全边界）</h2>
<svg viewBox="0 0 960 250" role="img" aria-label="Tactile Grip Lab 分层架构图">
  <defs><marker id="arr" orient="auto" refX="5" refY="3" markerWidth="6" markerHeight="6"><path fill="#2c6361" d="M0 0L6 3 0 6Z"/></marker></defs>
  <rect x="20" y="24" width="185" height="200" rx="8" fill="#eef6f4" stroke="#9ec3bc"/>
  <text x="112" y="48" text-anchor="middle" font-size="13" font-weight="700" fill="#133d40">1. 多源硬件与仿真桥接</text>
  <text x="112" y="76" text-anchor="middle" font-size="11.5" fill="#2c4e50">ROS 2 只读话题桥</text>
  <text x="112" y="100" text-anchor="middle" font-size="11.5" fill="#2c4e50">RS485 / Modbus-RTU</text>
  <text x="112" y="124" text-anchor="middle" font-size="11.5" fill="#2c4e50">CAN 2.0 / CAN-FD uSkin</text>
  <text x="112" y="148" text-anchor="middle" font-size="11.5" fill="#2c4e50">MuJoCo / Isaac 3D 投影</text>
  <text x="112" y="172" text-anchor="middle" font-size="11.5" fill="#2c4e50">多话题时钟严格对齐</text>
  <text x="112" y="196" text-anchor="middle" font-size="11.5" fill="#2c4e50">C99/C++17 零堆单头文件</text>

  <line x1="205" y1="124" x2="245" y2="124" stroke="#2c6361" stroke-width="2.2" marker-end="url(#arr)"/>
  <rect x="248" y="24" width="175" height="200" rx="8" fill="#f7f4eb" stroke="#d3bf8e"/>
  <text x="335" y="48" text-anchor="middle" font-size="13" font-weight="700" fill="#5e4314">2. 统一协议与健康层</text>
  <text x="335" y="80" text-anchor="middle" font-size="11.5" fill="#4f3e20">version:1 / taxels/1</text>
  <text x="335" y="106" text-anchor="middle" font-size="11.5" fill="#4f3e20">PAVA 分段线性 LUT</text>
  <text x="335" y="132" text-anchor="middle" font-size="11.5" fill="#4f3e20">安装旋转 0/90/180/270</text>
  <text x="335" y="158" text-anchor="middle" font-size="11.5" fill="#4f3e20">坏点/热零漂自检修复</text>
  <text x="335" y="184" text-anchor="middle" font-size="11.5" fill="#4f3e20">单调时钟 / 饱和否决</text>

  <line x1="423" y1="124" x2="463" y2="124" stroke="#2c6361" stroke-width="2.2" marker-end="url(#arr)"/>
  <rect x="466" y="24" width="230" height="200" rx="8" fill="#e9f4f1" stroke="#6aa9a1"/>
  <text x="581" y="48" text-anchor="middle" font-size="13" font-weight="700" fill="#0f4742">3. 安全内核与 ${audit.checks.engines.count} 大引擎</text>
  <text x="581" y="76" text-anchor="middle" font-size="11.5" fill="#184a48">Advisor + 3D 力旋量 + 初滑剥离</text>
  <text x="581" y="100" text-anchor="middle" font-size="11.5" fill="#184a48">灵巧手肌腱冲突 + 跨传感器 PCA</text>
  <text x="581" y="124" text-anchor="middle" font-size="11.5" fill="#184a48">物理粘滑沙盒 + 柔顺防压溃</text>
  <text x="581" y="148" text-anchor="middle" font-size="11.5" fill="#184a48">手内重力旋转 + Hann-FFT 纹理</text>
  <text x="581" y="172" text-anchor="middle" font-size="11.5" fill="#184a48">双臂交接 + 视触融合 + 精密插装</text>
  <text x="581" y="196" text-anchor="middle" font-size="11.5" fill="#184a48">CBF + 热触觉 + Sim2Real + NBV + MPC + 全周期</text>

  <line x1="696" y1="124" x2="736" y2="124" stroke="#2c6361" stroke-width="2.2" marker-end="url(#arr)"/>
  <rect x="739" y="24" width="200" height="200" rx="8" fill="#eef3f8" stroke="#8eb0cc"/>
  <text x="839" y="48" text-anchor="middle" font-size="13" font-weight="700" fill="#1d4261">4. 工作台与具身 AI 输出</text>
  <text x="839" y="78" text-anchor="middle" font-size="11.5" fill="#274763">单文件离线实验台 (28 预设)</text>
  <text x="839" y="104" text-anchor="middle" font-size="11.5" fill="#274763">40Hz 实时手掌 + /semantic.json</text>
  <text x="839" y="130" text-anchor="middle" font-size="11.5" fill="#274763">Python Gym 桥 + ARS RL 训练</text>
  <text x="839" y="156" text-anchor="middle" font-size="11.5" fill="#274763">全栈 VLA 词元 + .npy / RLDS</text>
  <text x="839" y="182" text-anchor="middle" font-size="11.5" fill="#274763">15 工具只读 MCP JSON-RPC 2.0</text>
  <text x="839" y="206" text-anchor="middle" font-size="11.5" fill="#274763">统一 SDK (.d.ts) + 13 门禁总检</text>
</svg></section>

<section><h2>多域闭环策略竞技场（${arena.challenges.length} 项物理 / 结构 / 插装 / 辨识 / 线缆 / 热防烫 / 主动触探 / 75ms MPC / 跨传感器迁移 / 全周期互锁评测）</h2>
<svg viewBox="0 0 840 ${48 + arena.leaderboard.length * 44}" role="img" aria-label="策略竞技场评分条形图">
  ${barRows}
</svg></section>

<section><h2>内置 ${engineNames.length} 个零依赖核心引擎</h2>
<div class="chips">${engineNames.map(n => `<span class="chip">src/${esc(n)}.js</span>`).join('')}</div></section>

<section><h2>5 大主流灵巧手参考构型</h2><div class="grid">${handCards}</div></section>
<section><h2>4 类柔顺 / 脆性物体动力学原型</h2><div class="grid">${objCards}</div></section>

<footer>Tactile Grip Lab (${esc(audit.channel)}) · 只读研究原型 · 不含执行器写入接口 · 空建议 (next_N: null) 永不等于松手指令</footer>
</main></body></html>`;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--out');
  const out = idx >= 0 && args[idx + 1] ? path.resolve(args[idx + 1]) : null;
  const force = args.includes('--force');
  const html = buildShowcaseHtml();
  if (out) {
    if (!force && fs.existsSync(out)) {
      console.error(`Refuse overwrite: ${out}`);
      process.exitCode = 1;
    } else {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, html, 'utf8');
      console.log(`created ${out}`);
    }
  } else {
    console.log(html);
  }
}

module.exports = { buildShowcaseHtml };
