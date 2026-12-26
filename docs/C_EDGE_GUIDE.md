# 嵌入式 C99 / C++17 单头文件边缘运行时指南

> **边界声明**：[bridges/tactile_grip_core.h](../bridges/tactile_grip_core.h) 是纯栈分配、零 `malloc`、零第三方依赖的只读触觉特征计算与安全滤波参考头文件。它不包含硬件驱动或执行器写入路径，未经过真机安全认证；`next_N_valid == 0` 或 `safe_N_valid == 0` **永不代表松手或零力指令**。

---

## 1. 设计目标与实时特性

- **单头文件即插即用**：仅需 `#include "tactile_grip_core.h"`，兼容纯 **C99**（`-std=c99`）与 **C++17**（`-std=c++17`，含 `extern "C"` 保护）。
- **硬实时友好**：全栈变量、零堆内存分配（`0 malloc`）、确定性 $O(R \times C)$ 复杂度，单步 CBF 护盾执行耗时 `< 5 μs`，适配 STM32 / FreeRTOS / Jetson RT-Preempt 与 ROS 2 `ros2_control` 1 kHz 回路。
- **跨语言数值一致**：由 [test/c-parity.test.js](../test/c-parity.test.js) 在每次 `node --test` 中调用 `gcc -Wall -Wextra -Werror` 与 `g++ -Werror` 自动编译，逐帧核验双指（`pinch.json`）、五指灵巧手含抗扭与不确定度（`dexterous.json`）、120 帧对抗性 CBF 安全护盾与 75 ms 时延短视界世界模型 MPC（含尖点冲突 `HORIZON_INFEASIBLE` 同毫秒拦截）与 Node.js 内核的数值一致性。

---

## 2. 七个核心入口函数

| API | 对应 JS 内核 | 适用场景 |
|---|---|---|
| `tgl_project_canonical(src, ..., dst, ...)` | `Transfer.projectPadToCanonical()` | 异构触觉阵列精确 2D 面积重叠盒积分重映射（法向力守恒误差 `< 1e-9 N`） |
| `tgl_pad_features(&in, &out)` | `Grip.features()` | 任意单触面网格积分、峰压、有效面积、压力中心 CoP、边缘占比与印迹形态 |
| `tgl_pinch_step(&cfg, pads, ...)` | `Grip.Advisor` (`pinch`) | 双指平行夹爪快速集成（2 触面） |
| `tgl_multifinger_step(&cfg, pads, ...)` | `Grip.Advisor` (`tripod` / `multifinger`) | 2–16 指对向灵巧手（支持逐指 `limit_N` / `limit_Pa` / `mu` / `torsion_radius_mm` 抗扭预算与 `uncertainty_N`） |
| `tgl_worldmodel_observe(&wm, ...)` | `WorldModel.TactileWorldModel` | 滑动窗趋势回归 + Smith Predictor 时延补偿 + 200 ms 视界 MPC（提前预测 `tts_ms`，冲突时 `recommended_N_valid == 0` fail-closed） |
| `tgl_lifecycle_step(&lc, ...)` | `Lifecycle.TactileLifecycleFSM` | 全周期 10 态取放接触相态状态机与防空中误放安全互锁（悬空/未满驻留/故障时 `can_release == 0`） |
| `tgl_shield_filter(&scfg, proposed_N, &sctx, &sout)` | `Shield.TactileSafetyShield` | RL / VLA / 外部控制输出前的确定性 CBF 包络滤波与 7 类硬否决位掩码 |

---

## 3. 最小 C++17 / ROS 2 `ros2_control` 集成示例

```cpp
#include "bridges/tactile_grip_core.h"

void on_tactile_tick(const tgl_multifinger_config_t& cfg,
                     const tgl_pad_input_t* pads,
                     double proposed_vla_force_N,
                     uint32_t hardware_veto_mask,
                     double dt_s) {
  tgl_multifinger_result_t adv{};
  tgl_multifinger_step(&cfg, pads, /*phase_supported=*/0, /*slip_flag=*/0, dt_s, &adv);

  uint32_t veto_mask = hardware_veto_mask;
  if (adv.state == TGL_STATE_BLOCK || adv.state == TGL_STATE_FAULT) {
    veto_mask |= TGL_VETO_ADVISOR_BLOCK;
  }

  tgl_shield_config_t scfg{ cfg.limit_N, cfg.limit_Pa, 0.92, cfg.rate_N_s, 0.5 };
  tgl_shield_context_t sctx{
    /*phase_supported=*/0,
    /*current_N=*/adv.pads[0].normal_N,
    /*has_required_N=*/adv.has_required_N,
    /*required_N=*/adv.required_N,
    /*peak_Pa=*/adv.pads[0].peak_Pa,
    /*dt_ms=*/dt_s * 1000.0,
    /*hard_veto_mask=*/veto_mask
  };
  tgl_shield_result_t safe{};
  tgl_shield_filter(&scfg, proposed_vla_force_N, &sctx, &safe);

  if (!safe.safe_N_valid) {
    // Fail-closed: 停动保持或交由独立安全监督器接管，绝不发送零力/松手指令！
    return;
  }
  // 此处 safe.safe_N 满足 [floor_N, upper_cap_N] 与变化率屏障（仍需经独立硬件安全监督器复核）
}
```

编译命令：
```sh
gcc -std=c99 -O2 -Wall -Wextra -Werror -Ibridges your_node.c -lm -o your_node
g++ -std=c++17 -O2 -Wall -Wextra -Werror -Ibridges your_node.cpp -lm -o your_node
```
