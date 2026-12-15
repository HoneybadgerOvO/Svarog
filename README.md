# Svarog v0.2.0 — AFSIM 2.9 可视化场景、MCP 与实验设计工作台

**Svarog** 是面向 **AFSIM 2.9** 的可视化编辑与自动化研究工作台，采用 **Tauri v2 + Rust + React + MapLibre GL** 构建，专注于可视化态势布势、可自定义多栏布局、本地 AI/MCP 语义协同、行为树与触发器编排、模块化 `.txt` 工程导出以及 DOE 批量实验设计。

---

## 1. 模块化多文件输出架构（`main.txt` + 分职责 `.txt`）

导出工程时，Svarog 会生成以 `main.txt` 为总入口的完整模块化 AFSIM 2.9 工程目录（位于 `Svarog/projects/<工程名>/` 或自定义输出目录）：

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

1. **场景可视化编辑（UE 风格可自定义布局 UI 2A）**
   - **自由拖拽分栏 & 折叠恢复**：左右/底部面板均支持鼠标拖拽分割条实时缩放（带 pointer capture 稳定响应、双击重置），支持单独折叠与悬浮按钮一键恢复，内置「标准三栏 / 宽屏态势模式 / 源码与参数双栏 / 极简全屏画布」4 套布局预设并自动持久化到 `localStorage`。
   - **顶部菜单栏 & Windows 资源管理器**：支持文件（新建 `Ctrl+N` / 打开目录 `Ctrl+O` / 导入 `.txt` `Ctrl+I` / 最近打开工程 / 保存 `Ctrl+S` / 导出到目录 `Ctrl+Shift+E` / 在资源管理器中打开）、编辑（撤销 `Ctrl+Z` / 重做 `Ctrl+Y` / 复制平台 `Ctrl+D` / 删除 `Del`）、视图布局切换与工具菜单。
   - **左栏**：蓝/红/中立阵营点放切换、18 款内置 AFSIM 装备模板 + 外部类型库解析资产。
   - **中栏**：2D/3D MapLibre GL + 高 DPI Canvas 地图画布，内置类似 Warlock 的离线全球矢量底图（Natural Earth 50m 全球陆地海岸线 + 全球国界线 + 经纬网，支持 `Warlock 全球战术图`、`Warlock 3D 地球`、`暗色矢量全球图`、`纯经纬网格` 与 `在线暗色底图` 切换，含一键「全球视图」），支持平台与航路点分别拖拽、右键上下文快捷菜单、航段距离与 ETA 耗时显示、雷达与武器射程包络、指挥链 C2 连线、圆形/多边形区域（Zone）绘制、测距方位尺与 Decimal/DMS 双格式 HUD。
   - **右栏**：平台属性与战术编队生成器（双机/四机楔形/梯队/横队一键生成僚机与平行航线）、编成 OOB 与批量编辑（批量指派指挥官/行为树/开关雷达/改高度）、区域 Zone 编辑器、工程控制、WSF 脚本触发器、以及多文件 `.txt` 实时源码编辑（支持复制/重置/反向刷新地图）。
2. **触发器编排 (Triggers)**
   - 类行为树的从左向右可视化连线画布：**触发源 (`execute at_time` / `execute at_interval_of` / `observer`) → 条件守卫 (`WithinZone` / `GroundRangeTo` / 存活 / 弹药) → 流控与延时 (`仅触发一次` / `ExecuteAtTime 延时`) → 执行动作 (开关雷达、转向、调速、飞往坐标、发射武器、切换航线)**。
   - 内置 4 套战术触发模板与触发流 Dry-Run 沙箱试跑，实时编译为 `scripts/events.txt` 并支持双向无损解析与导入导出。
3. **行为树编排 (BT)**
   - 交互式节点连线画布（`selector` / `sequence` / `inverter` / `condition` / `action`）、5 套内置战术模板、黑板 Dry-Run 单步试跑。
   - 编译输出 AFSIM 2.9 `behavior` + `behavior_tree` `.txt`，可保存到 `Svarog/behaviors/` 或一键同步到当前场景 `behaviors/behaviors.txt`。
4. **AFSIM 类型库浏览器**
   - 扫描本地 AFSIM `.txt` 目录中的 `platform_type` / `sensor` / `weapon` / `signature`，查看完整源码块并一键挂载到当前工程 `file_path` 与左侧放置面板。
5. **实验设计 (DOE) 与参数扫描工作台**
   - 支持 **5 种实验设计方法**：全因子设计（Full Factorial）、单因子灵敏度扫描（OFAT）、拉丁超立方抽样（LHS）、田口正交表（Taguchi OA）与纯蒙特卡洛（Monte Carlo），内置 4 套战术实验预设模板（`超视距雷达/载弹`、`SEAD/EMCON 延时`、`预警机 LHS 权衡`、`蒙特卡洛基线`）。
   - 支持连续区间与离散枚举因子自由映射（平台航速/高度/雷达射程与功率/载弹量/行为树/开机状态、区域半径、触发延时、仿真总时长）。
   - 支持离线导出各 Case 独立 `.txt` + `design_matrix.csv` + `run_all.bat`，也支持在桌面端通过 Rust 线程池并发调度本机 `mission.exe` 批量运行并自动解析 `.evt` 事件日志（战损、发射/命中、Pk 命中率、首次探测时间），生成交互式 SVG 单因子敏感性曲线与汇总 CSV。
6. **校验、运行、Warlock 可视化模拟与本地 AI / MCP 协同 (`svarog-mcp`)**
   - **WSF 多文件静态校验 + `mission.exe` & `warlock.exe` 一键调用**：检查 `include` 拓扑与循环、块闭合、重名平台、未定义航线/类型；支持通过本机 `mission.exe -list-variables` 进行语法检查与完整推演，或一键启动 `warlock.exe` 进行实时可视化模拟（留空时自动匹配 `mission.exe` 同目录下的 `warlock.exe`）；同时提供「直接运行磁盘工程 / Warlock 打开磁盘工程」不覆盖模式，便于直接验证外部或 MCP 编辑的脚本。
   - **内置 `svarog-mcp` Server**：`mcp-dist/mcp-server/src/server.js` 通过 `stdio` JSON-RPC 2.0 暴露 13 个高层次语义工具（工程创建、平台增删改、航线/编队/区域/触发器/行为树编排、校验、DOE 矩阵生成）。在「校验与运行」页面可一键复制客户端配置 JSON。
   - **桌面端自动热重载**：开启「工具 → 自动热重载外部/MCP 改动」后，桌面端每 1.5 秒检测当前工程 `.txt` 指纹变化并自动刷新地图与模型，支持 `Ctrl+Z` 撤销 MCP 写入。

---

## 3. 构建、测试与运行命令（Windows PowerShell）

> **注意**：在受 ExecutionPolicy 限制的 Windows PowerShell 中，请使用 `npm.cmd` 代替 `npm`。

```powershell
# 1. 进入 Svarog 目录并安装依赖
cd Svarog
npm.cmd install

# 2. 编译 MCP Server
npm.cmd run build:mcp

# 3. 运行 TypeScript 单元测试与 MCP 端到端测试
npm.cmd test

# 4. 类型检查与前端构建
npm.cmd run build

# 5. 运行 Rust 后端单元测试（WSF 校验器、类型库扫描器与 DOE .evt KPI 解析）
cargo test --manifest-path src-tauri/Cargo.toml

# 6. 构建释放版根目录独立入口 Svarog.exe（自动复制 WebView2Loader.dll，无命令行黑框）
npm.cmd run build:exe
```

直接双击根目录的 `Svarog.exe` 即可启动桌面应用（Windows GUI 子系统，不弹出 cmd 黑框）。
> **分发给测试人员提示**：请保持 `Svarog.exe` 与同目录下的 `WebView2Loader.dll` 在同一文件夹内，不可单独拷贝 `.exe`。

开发联调（同时启动 Vite + Tauri 窗口）：

```powershell
cargo tauri dev
```
