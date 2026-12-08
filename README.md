# Svarog — AFSIM 2.9 可视化场景与行为树编辑器

**开发过程中使用了Gemini进行协助开发**

**Svarog** 是基于原 NewSim 桌面框架独立派生出的 **AFSIM** 专用可视化编辑工作台，采用 **Tauri v2 + Rust + React + MapLibre GL** 构建，专注于可视化态势布势、多航路点绘制、行为树编排与模块化 `.txt` 工程导出。

---

## 1. 模块化多文件输出架构（`main.txt` + 分职责 `.txt`）

导出工程时，Svarog 会生成以 `main.txt` 为总入口的完整模块化 AFSIM 工程目录（位于 `Svarog/projects/<工程名>/` 或自定义输出目录）：

```text
projects/<project_name>/
├── main.txt                    # 入口文件：file_path 与按依赖排序的 include_once
├── config/
│   └── simulation.txt          # start_date / start_time / end_time / random_seed / event_pipe(.aer) / event_output(.evt)
├── types/                      # （独立模块化模式下自动生成；外部库模式可省略并挂载外部库）
│   ├── signatures.txt          # radar_signature / infrared_signature
│   ├── sensors.txt             # WSF_RADAR_SENSOR / WSF_PASSIVE_SENSOR
│   ├── weapons.txt             # weapon_effects / 导弹 platform_type / WSF_EXPLICIT_WEAPON / WSF_RF_JAMMER
│   └── platform_types.txt      # WSF_PLATFORM + mover + comm + sensor + weapon + track_mgr
├── behaviors/
│   └── behaviors.txt           # behavior_tree / behavior / WSF_SCRIPT_PROCESSOR
├── zones/
│   └── zones.txt               # circular / polygonal 战术空域与防空杀伤区 (zone)
├── routes/
│   └── routes.txt              # 多航路点 route（含闭环 label START / goto START 与 end_of_path）
├── forces/
│   ├── blue_platforms.txt      # 蓝方 platform 实例与指挥链 commander
│   ├── red_platforms.txt       # 红方 platform 实例与指挥链 commander
│   └── neutral_platforms.txt   # 中立方（存在中立单位时生成）
└── scripts/
    └── events.txt              # execute at_time / observer / 透传代码块 @svarog-raw
```

---

## 2. 核心工作区

1. **场景可视化编辑**
   - **顶部菜单栏 & Windows 资源管理器**：支持文件（新建 `Ctrl+N` / 打开目录 `Ctrl+O` / 导入 `.txt` `Ctrl+I` / 最近打开工程 / 保存 `Ctrl+S` / 导出到目录 `Ctrl+Shift+E` / 在资源管理器中打开）、编辑（撤销 `Ctrl+Z` / 重做 `Ctrl+Y` / 复制平台 `Ctrl+D` / 删除 `Del`）、视图与工具菜单。
   - **左栏**：蓝/红/中立阵营点放切换、18 款内置 AFSIM 装备模板 + 外部类型库解析资产。
   - **中栏**：2D MapLibre GL + 高 DPI Canvas 地图画布（支持离线海岸线/纯网格/暗色在线底图切换），支持平台与航路点分别拖拽、右键上下文快捷菜单、航段距离与 ETA 耗时显示、雷达与武器射程包络、指挥链 C2 连线、圆形/多边形区域（Zone）绘制、测距方位尺与 Decimal/DMS 双格式 HUD。
   - **右栏**：平台属性与战术编队生成器（双机/四机楔形/梯队/横队一键生成僚机与平行航线）、编成 OOB 与批量编辑（批量指派指挥官/行为树/开关雷达/改高度）、区域 Zone 编辑器、工程控制、WSF 脚本触发器、以及多文件 `.txt` 实时源码编辑（支持复制/重置/反向刷新地图）。
2. **触发器编排 (Triggers)**
   - 类行为树的从左向右可视化连线画布：**触发源 (`execute at_time` / `execute at_interval_of` / `observer`) → 条件守卫 (`WithinZone` / `GroundRangeTo` / 存活 / 弹药) → 流控与延时 (`仅触发一次` / `ExecuteAtTime 延时`) → 执行动作 (开关雷达、转向、调速、飞往坐标、发射武器、切换航线)**。
   - 内置 4 套战术触发模板与触发流 Dry-Run 沙箱试跑，实时编译为 `scripts/events.txt` 并支持双向无损解析与导入导出。
3. **行为树编排 (BT)**
   - 交互式节点连线画布（`selector` / `sequence` / `inverter` / `condition` / `action`）、5 套内置战术模板、黑板 Dry-Run 单步试跑。
   - 编译输出 AFSIM `behavior` + `behavior_tree` `.txt`，可保存到 `Svarog/behaviors/` 或一键同步到当前场景 `behaviors/behaviors.txt`。
3. **AFSIM 类型库浏览器**
   - 扫描本地 AFSIM `.txt` 目录中的 `platform_type` / `sensor` / `weapon` / `signature`，查看完整源码块并一键挂载到当前工程 `file_path` 与左侧放置面板。
4. **校验与运行**
   - Rust 后端提供多文件 WSF 静态校验（`include` 解析与循环检测、块闭合配对、重名平台、未定义航线/类型）。
   - 支持配置本机 AFSIM `mission.exe` 路径，直接执行 `--parse-only` 语法检查或完整推演，查看控制台输出及生成的 `.aer` / `.evt` 文件。

---

## 3. 构建、测试与运行命令（Windows PowerShell）

> **注意**：在受 ExecutionPolicy 限制的 Windows PowerShell 中，请使用 `npm.cmd` 代替 `npm`。

```powershell
# 1. 进入 Svarog 目录并安装依赖
cd Svarog
npm.cmd install

# 2. 运行 TypeScript 单元测试（生成器、多航路点、行为树、无损往返解析）
npm.cmd test

# 3. 类型检查与前端构建
npm.cmd run build

# 4. 运行 Rust 后端单元测试（WSF 多文件校验器 & 类型库扫描器）
cargo test --manifest-path src-tauri/Cargo.toml

# 5. 构建释放版根目录独立入口 Svarog.exe（无命令行黑框）
npm.cmd run build:exe
```

直接双击根目录的 `Svarog.exe` 即可启动桌面应用。

开发联调（同时启动 Vite + Tauri 窗口）：

```powershell
cargo tauri dev
```
