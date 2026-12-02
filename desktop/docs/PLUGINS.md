# 插件接口

packages/core/src/plugins.mjs 提供 PluginRegistry，manifest 必须包含 id、name、api:1 和 actions。只支持显式声明的 read 动作：任何 write / danger 动作在注册时被拒绝。

## 内置插件

`system-info / info` 返回主机信息，在主机启动时注册。

GET /v1/plugins 列出插件；POST /v1/plugins/run 接收 pluginId、actionId、input，要求主机认证。

## 外部插件（默认关闭）

设置 `DHA_ENABLE_PLUGINS=1` 后，主机扫描 `DHA_PLUGINS_DIR`（默认本目录 plugins/）：

```
plugins/
  sample-clock/
    plugin.json    { "id": "sample-clock", "name": "示例时钟", "api": 1,
                     "actions": [{ "id": "now", "label": "现在几点", "risk": "read" }] }
    index.mjs      export async function run(action, params) { ... }
```

规则：

- 入口必须是插件目录里的文件名（不能是路径），`import` 后真实路径仍要落在插件目录内。
- `risk` 只能是 `read`；带写能力的插件当前无法注册。
- 每次调用 fork 一个独立子进程执行 `run(action, params)`（packages/host/src/plugin-runner.mjs），环境变量只透传白名单，超时默认 10 秒（`DHA_PLUGIN_TIMEOUT_MS` 1–60 秒），结果上限 65536 字节。
- 取消任务会杀掉正在跑的子进程；单个插件加载失败只跳过它，不阻止主机启动。
- 这仍然不是安全沙箱：插件以当前用户身份运行、能读主机可读的文件，启用前必须确认来源。

示例插件是 `plugins/sample-clock`，README 见 plugins/README.md。

旧记忆导入：node scripts/import-legacy-memory.mjs 数据库副本路径。以只读方式打开旧库，输出到命令行主机 data/dha.sqlite，重复导入相同内容不会新增副本，不自动将电脑路径改为手机路径。元数据包含旧类别、项目、重要程度等；旧库不修改。
