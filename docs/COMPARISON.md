# v0.2 设计取舍：从传感器读数到可复查的反馈

[中文首页](../README.md) · [English](../README.en.md) · [接入协议](PROTOCOL.md) · [验证方法](VALIDATION.md)

一只手在往杯里加水时需要更大的摩擦容量。如果同一时刻杯沿又压在某个指尖上，继续夹紧未必合理。我们把问题拆成三层：先确认读数可信，再描述接触，最后判断能否给出建议。显示、样本比对和控制互不授权。

## 七个参考方向

下表来自公开仓库说明与代码阅读，说明本项目如何取舍，并非相同台架下的性能排名。链接指向上游项目，具体代码和许可可能演进。本版本没有复制它们的源码、数据、模型或二进制组件。

| 参考项目与可核对出处 | 借鉴什么 | 为什么不直接照搬 | 本项目的落点 |
|---|---|---|---|
| [Slip-Aware · HoldMode](https://github.com/Gabrieleenx/Slip-Aware-Object-Manipulation-with-Parallel-Grippers/blob/main/src/controlled_slippage.py#L64-L98) | 保持物体还要考虑抗扭需求 | 速度、接触半径、摩擦参数和内环依赖具体夹爪。用两指平均值可能掩盖个别触面不足 | 保留逐指余量，扭矩与经标定的有效半径成对输入；缺一时只观察 |
| [FlexiTac · 热图](https://github.com/FlexiTac/FlexiTac/blob/main/fast_32_16.py#L165-L205) | 阵列零点和实时着色 | 逐帧按最大值归一化不适合绝对载荷对比；注意上游非商业许可范围 | 原始计数做逐格线性换算；显示用固定色标；机器读取 Pa 或 16 位图 |
| [Senua · 玻璃杯场景](https://github.com/senuamedia/senua-tactile-reflex) | 加水造成载荷变化，且要考虑易碎物体的力上限 | 演示中有未分发的引擎，仿真不能证明真实玻璃强度 | 可复现的加水载荷曲线、过压否决与历史回放，明确不模拟破裂和液体晃动 |
| [FORTE · 反馈示例](https://github.com/merge-lab/FORTE/blob/main/examples/gripper_showcase_vis_realtime.py#L194-L205) | 利用连续触觉信号判断是否需要反应 | 自定义六通道信号链和滑移后的动作不通用于任意设备 | 新增高利用率伴随连续漂移的可选拦截；独立保留外部 `slip`，不宣称复现频谱检测器 |
| [TipSim · 多触面抓取](https://github.com/tiplab/TipSim/blob/master/samples/inspire/python/rh56e2_grasp_jelly.py) | 把各指阵列合力用于反馈 | 阈值停止闭合并不能证明抗滑充足；预编译传感器插件不在 MIT 范围内 | 接收每格 N，逐指积分、检查过载和目标可行性；不依赖 MuJoCo 插件 |
| [Inspire Hand Dashboard](https://github.com/LianzhaoZhang/inspire-rh56dftp-hand-dashboard) | 分区域显示和采集回放 | 设备原始值不能等同于 Pa，顺序扫描还需校验时差 | 每面可选独立时间戳；首个拦截定位、按帧查看、导出片段，不写入设备 |
| [ORCA UI · 触觉渲染](https://github.com/orcahand/orca_ui/blob/main/frontend/src/components/tactile/taxelRender.ts) | 同时读出方向和幅度 | 没有细粒度剪切或几何标定时，逐格三维箭头会造成误解 | 每面一个二维方向箭头，另列合力值。未测到时不绘制方向 |

## 如何复核改进

1. [混合样例](../examples/mixed.json) 左指用计数，右指用 N；右侧数据按列镜像。两侧都应该积分为 4 N。顺次提高扭矩，在末帧核对左指 `CONE` 而不是继续补力。
2. 选择「双指夹杯」，暂停并记录一个印迹，切换「局部过压」。两者法向合力可相同，但压力分布不同。未知即拒绝匹配，不借用样本名推定摩擦或破坏极限。
3. 在「接触漂移」实验中导出片段，重新导入后点「首个拦截」。检查左指、速度和触发时间。去掉切向读数后，不能将相同的运动直接宣称为滑移。
4. 运行 `node --test` 和 `node tools/sweep.js`。算法反例在 [反馈测试](../test/feedback.test.js)，跨格式一致性在 [输入测试](../test/input.test.js)。

## 尚不具备的能力

这里的通用性是数据和可复验的分析工具。尚未验证具体厂商硬件、在线摩擦辨识、真实初滑分类、完整三维力矩平衡、材质识别或实物破损边界。下一步应在有位移真值的台架上验证误报与漏报，再讨论是否允许算法进入硬件执行路径。
