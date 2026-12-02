# 第三方插件（DHA 2.0）

插件默认**关闭**。启动主机前设置 `DHA_ENABLE_PLUGINS=1`，主机才会扫描本目录：

```powershell
$env:DHA_ENABLE_PLUGINS = "1"
$env:DHA_PLUGINS_DIR = "G:\DHA 2.0\dha-next\plugins"   # 可选，默认就是本目录
node packages/host/bin/dha-host.mjs
```

启动日志会列出已加载的插件 id；网页和 `/v1/plugins` 也能看到。

## 目录约定

```
plugins/
  my-plugin/
    plugin.json
    index.mjs        # 或 plugin.json 里 entry 指定的文件
```

`plugin.json`：

```json
{
  "id": "my-plugin",
  "name": "显示名称",
  "api": 1,
  "entry": "index.mjs",
  "actions": [
    { "id": "do.something", "title": "动作名", "risk": "read", "description": "说明" }
  ]
}
```

- `id`：`^[a-z][a-z0-9-]{1,63}$`，重复会被跳过。
- `api`：目前只能是 `1`。
- `risk`：只能是 `read`。写操作请走手机 RemoteGrant 审批链路，不要放进插件。
- 每个插件最多 32 个动作；动作 id 形如 `^[a-z][a-z0-9.-]{1,63}$`。
- `entry` 只能是插件目录内的一个文件名，不允许路径。

## 执行模型

- 每次调用都会新建一个 Node 子进程，加载 `entry` 并调用 `run(action, input)`；返回 Promise 也可以。
- 子进程只继承最小环境变量（PATH/系统目录/临时目录等），主机的 `DHA_*`、模型密钥等不会传进去。
- 单次调用超时默认 10 秒（`DHA_PLUGIN_TIMEOUT_MS`，1–60 秒）。
- 返回结果必须是可 JSON 序列化的数据，且不超过 64 KiB。
- 调用被取消（任务取消）时子进程会被杀掉。
- 插件进程以主机用户权限运行，**可以读写你的文件**；只安装你信任的插件。

## 调用

- 网页：插件面板会列出动作并可直接运行。
- HTTP：`POST /v1/plugins/run`，body `{ "pluginId": "my-plugin", "actionId": "do.something", "input": {} }`，带 `Authorization: Bearer <host token>`。
