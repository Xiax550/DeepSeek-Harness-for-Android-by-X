# DHA 2.0 Android 工作副本

从 D:/AI/lanfeiyu-harness 复制 app、scripts、payload、plugin、测试和许可文件。没有复制签名密钥、个人照片、构建缓存和旧安装包。旧目录未修改。

当前版本 2.0.0-alpha.1 / 20001，开发版，不是正式 2.0。APK 构建于 out/DHA.apk，使用原证书（SHA-256 c5e36f69…d72d2f4），已覆盖安装到 PLF110 / 3B6F5NEAZ2KAK6KR，未卸载、未清空主应用数据。

## 本轮实现

- 远程动作分级：read（phone.status / tree / screenshot）、write（tap / swipe / key / type / click）、danger（launch）。未知动作在弹框之前就拒绝。
- 每次远程请求在手机上单独确认，对话框写明具体动作与参数（例如“从 (x1,y1) 滑动到 (x2,y2)”），批准后立即失效，不可重复使用。
- 撤回：`POST /remote/withdraw` 让电脑取消时立刻关闭对应请求的对话框；请求随后被拒绝而不是继续执行。凭据撤销、切换前后台、超时同样会关闭。
- 审计：保留最近 40 条远程决定（动作、风险、结果），在“电脑连接”里可查看。
- 记忆回传：手机修改/删除电脑来源的记录时写入带 `sync_target` 的变更，电脑端接回原实体链；旧库自动补列并升到 schema-version 2；`sync-import` 接受 ISO-8601 与数字字符串时间戳。

## 验证

- RemoteGrant 27 项 JVM 断言通过。
- 全套 Java 源码编译通过，完整 APK 打包与签名校验成功。
- 真机 16 项远程写检查、13 项远程鉴权检查、6 项记忆 HTTP 检查、12 项记忆存储检查、12 项悬浮窗插件检查通过。
- 经 adb 转发隧道的真实双端往返（读取、滑动、撤回、记忆双向）全部通过，测试数据删除后列表为 0。
- 临时测试 APK 已卸载，测试凭据已恢复原值。

详细记录见 build/device-evidence/REPORT.md。未验证：真实上游模型、phone.launch 的真实启动、语音识别、两台真实手机同时长跑、配对握手。
