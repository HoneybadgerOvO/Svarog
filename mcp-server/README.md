# Svarog Semantic MCP Server (`svarog-mcp`)

`svarog-mcp` 是一个轻量级 **Model Context Protocol (MCP)** 标准 `stdio` 服务，直接复用 Svarog 的 AFSIM 领域解析/生成引擎（`src/afsim/`），让本地 AI（Claude Desktop、Cursor、Antigravity 或本地 Agent）可以直接通过强类型语义工具读写与修改 AFSIM 2.9 多文件 `.txt` 场景工程，并触发 Svarog 桌面端自动热重载（支持 `Ctrl+Z` 一键撤销 AI 修改）。

---

## 1. 编译 MCP Server

```powershell
cd Svarog
npm.cmd run build:mcp
```

编译产物位于 `Svarog/mcp-dist/mcp-server/src/server.js`。

---

## 2. 在 AI 客户端中挂载

将以下配置添加到你的 MCP 客户端配置（例如 `claude_desktop_config.json` 或 `.cursor/mcp.json`）：

```json
{
  "mcpServers": {
    "svarog": {
      "command": "node",
      "args": [
        "C:\\Users\\15204\\Desktop\\AFSim\\WorkSpace-NewSim\\Svarog\\mcp-dist\\mcp-server\\src\\server.js"
      ],
      "env": {
        "SVAROG_ROOT": "C:\\Users\\15204\\Desktop\\AFSim\\WorkSpace-NewSim\\Svarog"
      }
    }
  }
}
```

> 也可以直接在 Svarog 桌面端 **「校验与运行」→「MCP 接入配置」** 卡片中一键复制当前本机路径对应的完整 JSON。

---

## 3. 提供的 13 个语义工具

| 工具名 | 作用 |
|---|---|
| `svarog_list_projects` | 列出 `Svarog/projects/` 工程与内置平台模板 |
| `svarog_inspect_project` | 解析并读取工程的兵力、航线、区域、触发器与行为树摘要 |
| `svarog_create_project` | 新建空白或海峡防空示范模块化 AFSIM 工程 |
| `svarog_upsert_platform` | 新增或修改平台（支持从内置模板初始化 + 坐标/雷达/武器/条令） |
| `svarog_delete_platform` | 按名称删除平台 |
| `svarog_set_route` | 为平台设置多段航路点与闭环巡逻（`routes/routes.txt`） |
| `svarog_generate_formation` | 一键生成双机/四机编队僚机及平行航线 |
| `svarog_upsert_zone` | 新增或修改圆形/多边形区域（`zones/zones.txt`） |
| `svarog_delete_zone` | 删除区域 |
| `svarog_upsert_trigger_flow` | 应用触发器模板或写入可视化触发节点流（`scripts/events.txt`） |
| `svarog_assign_behavior_tree` | 为平台挂载行为树条令并自动同步 `behaviors/behaviors.txt` |
| `svarog_validate_project` | 校验多文件 WSF 块闭合、引用与 `include_once` 拓扑 |
| `svarog_generate_doe_matrix` | 生成 DOE 实验矩阵 `design_matrix.csv`、`run_all.bat` 与全部 Case `.txt` |
