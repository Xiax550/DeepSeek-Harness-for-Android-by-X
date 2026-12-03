package com.dha.harness;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.Space;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import java.util.List;

/**
 * The app's own settings screen: everything the harness Web UI cannot do for itself
 * (start/stop the sandbox, import a rootfs, recover a broken harness, install an update,
 * read the server log).
 *
 * <p>It is built as a plain view tree so {@link SettingsActivity} can put it on a real
 * screen with a title bar and back gesture. The old slide-in-drawer presentation is gone:
 * settings now live in one place, reachable from the harness's own 设置 page.
 */
public final class Panel {

    public interface Host {
        /* Deliberately not named onStart/onStop/onRestart: those are Activity
         * lifecycle methods, and a same-named interface method would silently
         * become an override that skips super — which is exactly what crashed
         * the first build. */
        void startServer();

        void stopServer();

        void restartServer();

        void onOpenInBrowser();

        void onImport();

        void onSelectDistro(String id);

        void onDeleteDistro(String id);

        void onSaveSettings();

        void onClose();

        /**
         * One of the grants the phone-assistant feature needs. The activity owns
         * the dialogs and the settings pages; the bridge only names what is
         * missing (`/a11y/request`, `/overlay/request`, `/mic/request`).
         */
        void onAssistPermission(int which);

        /** Open the file picker so the user can apply a hot package by hand. */
        void onHotPickRequested();

        /** Open the file picker for the floating ball's picture. */
        void onBallImageRequested();

        /** Re-push the page-enhancement switches into the page. */
        void onAppearanceChanged();

        void enterRecovery();

        void exitRecovery();

        void rotateRecoveryToken();

        void openRecoveryConsole();

        /** Download the APK a checked manifest points at and hand it to the installer. */
        void onInstallUpdate(String url, long versionCode);

        /** Open the file picker so an APK can be installed by hand. */
        void onPickApk();

        /** Download and apply a hot package from the manifest. */
        void onInstallHot(String url);
    }

    // Resolved from resources, so values-night/ decides light vs dark.
    private final int BG;
    private final int CARD;
    private final int TEXT;
    private final int MUTED;
    private final int ACCENT;
    private final int DANGER;
    private final int OK;
    private final int HAIRLINE;
    private final int SOFT;
    private final int SURFACE;

    public final View view;

    private final Context ctx;
    private final Host host;

    private TextView status;
    private TextView address;
    private TextView summary;
    private LinearLayout distroList;
    private TextView progress;
    private TextView recoveryStatus;
    private TextView recoveryCommand;
    private View recoveryEnter;
    private View recoveryExit;
    private View recoveryConsole;
    private EditText command;
    private EditText port;
    private EditText apiKey;
    private EditText updateUrl;
    private TextView logView;
    private Switch virtualDisplaySwitch;
    private Switch edgeTtsSwitch;
    private Switch shareSwitch;
    private Switch awakeSwitch;
    private Switch restartSwitch;
    private Switch autoRepairSwitch;
    private Switch autoRecoverySwitch;
    private Switch pasteSwitch;
    private Switch shortcutsSwitch;

    private String editingDistro = App.BUNDLED_ID;

    public Panel(Context ctx, Host host) {
        this.ctx = ctx;
        this.host = host;
        this.BG = ctx.getResources().getColor(R.color.console_background);
        this.CARD = ctx.getResources().getColor(R.color.console_card);
        this.TEXT = ctx.getResources().getColor(R.color.console_text);
        this.MUTED = ctx.getResources().getColor(R.color.console_muted);
        this.ACCENT = ctx.getResources().getColor(R.color.console_accent);
        this.DANGER = ctx.getResources().getColor(R.color.console_danger);
        this.OK = ctx.getResources().getColor(R.color.console_ok);
        this.HAIRLINE = ctx.getResources().getColor(R.color.console_hairline);
        this.SOFT = ctx.getResources().getColor(R.color.console_accent_soft);
        this.SURFACE = ctx.getResources().getColor(R.color.console_surface_alt);

        LinearLayout column = new LinearLayout(ctx);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setBackgroundColor(BG);

        ScrollView scroll = new ScrollView(ctx);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setClipToPadding(false);
        LinearLayout body = new LinearLayout(ctx);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(dp(16), dp(10), dp(16), dp(36));
        scroll.addView(body);
        column.addView(scroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        buildRunCard(body);
        buildRecoveryCard(body);
        buildSandboxCard(body);
        buildConnectionCard(body);
        buildBehaviorCard(body);
        buildEnhanceCard(body);
        buildUpdateCard(body);
        buildLogCard(body);
        buildAboutCard(body);

        view = column;
    }

    // ----------------------------------------------------------------- cards

    private void buildRunCard(LinearLayout body) {
        body.addView(section("运行"));
        LinearLayout card = card();

        LinearLayout head = row();
        head.setGravity(Gravity.CENTER_VERTICAL);
        status = new TextView(ctx);
        status.setTextSize(12);
        status.setTypeface(Typeface.DEFAULT_BOLD);
        status.setPadding(dp(10), dp(4), dp(10), dp(4));
        head.addView(status);
        address = new TextView(ctx);
        address.setTextSize(11);
        address.setTextColor(MUTED);
        address.setSingleLine(true);
        address.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        address.setPadding(dp(10), 0, 0, 0);
        head.addView(address, new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        card.addView(head);

        summary = new TextView(ctx);
        summary.setTextSize(11);
        summary.setTextColor(MUTED);
        summary.setLineSpacing(dp(2), 1f);
        summary.setPadding(0, dp(8), 0, dp(12));
        card.addView(summary);

        LinearLayout buttons = row();
        buttons.addView(primary("启动", () -> host.startServer()), weight());
        buttons.addView(action("停止", () -> host.stopServer()), weight());
        buttons.addView(action("重启", () -> host.restartServer()), weight());
        card.addView(buttons);

        card.addView(actionRow("在浏览器打开", null, () -> host.onOpenInBrowser()));
        card.addView(actionRow("连接电脑", "用配对码把手机接到 Windows 端", () -> {
            android.app.Activity hostActivity = activity();
            if (hostActivity != null) RemotePairing.show(hostActivity);
        }));

        progress = new TextView(ctx);
        progress.setTextSize(12);
        progress.setTextColor(ACCENT);
        progress.setPadding(0, dp(10), 0, 0);
        card.addView(progress);
        body.addView(card);
    }

    private void buildRecoveryCard(LinearLayout body) {
        body.addView(section("恢复模式"));
        LinearLayout card = card();

        recoveryStatus = new TextView(ctx);
        recoveryStatus.setTextSize(12);
        recoveryStatus.setTextColor(MUTED);
        card.addView(recoveryStatus);
        card.addView(hint("harness 起不来时用。沙箱里只留 sshd 和一个 shell，"
                + "用来把 profile、依赖或磁盘修回来；令牌只在本次会话有效。"));

        LinearLayout buttons = row();
        buttons.setPadding(0, dp(10), 0, 0);
        // Visibility is swapped in refresh().
        recoveryEnter = action("进入恢复模式", () -> host.enterRecovery());
        recoveryExit = action("退出恢复模式", () -> host.exitRecovery());
        recoveryConsole = action("手机内控制台", () -> host.openRecoveryConsole());
        buttons.addView(recoveryEnter, weight());
        buttons.addView(recoveryExit, weight());
        buttons.addView(recoveryConsole, weight());
        card.addView(buttons);

        recoveryCommand = new TextView(ctx);
        recoveryCommand.setTextSize(10);
        recoveryCommand.setTextColor(MUTED);
        recoveryCommand.setTypeface(Typeface.MONOSPACE);
        recoveryCommand.setTextIsSelectable(true);
        recoveryCommand.setPadding(dp(12), dp(10), dp(12), dp(10));
        recoveryCommand.setBackground(outlined(SURFACE, 12));
        recoveryCommand.setVisibility(View.GONE);
        LinearLayout.LayoutParams commandParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        commandParams.topMargin = dp(10);
        card.addView(recoveryCommand, commandParams);

        card.addView(actionRow("复制 SSH 信息", "Wi-Fi / USB 两条命令", this::copyRecovery));
        card.addView(actionRow("换新令牌", "旧令牌立即失效", () -> host.rotateRecoveryToken()));

        autoRecoverySwitch = new Switch(ctx);
        autoRecoverySwitch.setText("");
        autoRecoverySwitch.setThumbTintList(ColorStateList.valueOf(ACCENT));
        autoRecoverySwitch.setTrackTintList(ColorStateList.valueOf(tint(ACCENT)));
        autoRecoverySwitch.setChecked(Recovery.auto());
        autoRecoverySwitch.setOnCheckedChangeListener((v, checked) -> {
            App.i().prefs.edit().putBoolean("recoveryAuto", checked).apply();
        });
        card.addView(switchRow("连续失败后自动进入", "不加载 harness，只开 sshd", autoRecoverySwitch));
        body.addView(card);
    }

    private void buildSandboxCard(LinearLayout body) {
        body.addView(section("沙箱"));
        LinearLayout card = card();
        distroList = new LinearLayout(ctx);
        distroList.setOrientation(LinearLayout.VERTICAL);
        card.addView(distroList);
        card.addView(actionRow("导入 rootfs", "从本地 zip 安装另一个发行版", () -> host.onImport()));

        TextView label = label("启动命令");
        card.addView(label);
        command = field("", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        command.setMinLines(2);
        command.setHint("bash /opt/dsh/android/start-dsh.sh");
        card.addView(command);
        card.addView(primary("保存并应用", () -> {
            Distros.setCommand(editingDistro, command.getText().toString());
            host.onSaveSettings();
        }));
        body.addView(card);
    }

    private void buildConnectionCard(LinearLayout body) {
        body.addView(section("连接与模型"));
        LinearLayout card = card();

        card.addView(label("Web UI 端口"));
        port = field("3080", InputType.TYPE_CLASS_NUMBER);
        card.addView(port);

        card.addView(label("DeepSeek API Key"));
        apiKey = field("", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        card.addView(apiKey);
        card.addView(hint("以环境变量 DEEPSEEK_API_KEY 注入沙箱，可留空。"));
        card.addView(action("从剪贴板粘贴", this::pasteApiKey));
        card.addView(primary("保存设置", () -> {
            if (saveSettings()) host.onSaveSettings();
        }));
        body.addView(card);
    }

    private void buildBehaviorCard(LinearLayout body) {
        body.addView(section("后台与权限"));
        LinearLayout card = card();

        shareSwitch = new Switch(ctx);
        card.addView(switchRow("共享手机存储到 /sdcard", "沙箱里能读写手机文件", toggle(shareSwitch)));
        awakeSwitch = new Switch(ctx);
        card.addView(switchRow("后台保活", "持续持有 WakeLock，会增加耗电", toggle(awakeSwitch)));
        restartSwitch = new Switch(ctx);
        card.addView(switchRow("异常退出后自动重启", "服务被系统杀掉时自恢复", toggle(restartSwitch)));
        autoRepairSwitch = new Switch(ctx);
        card.addView(switchRow("无障碍掉线后自动恢复", "需要 Shizuku；只补回 DHA，保留 GKD",
                toggle(autoRepairSwitch)));

        virtualDisplaySwitch = new Switch(ctx);
        card.addView(switchRow("启用虚拟副屏", "需要 Shizuku；任务在副屏执行，主屏可用",
                toggle(virtualDisplaySwitch)));

        edgeTtsSwitch = new Switch(ctx);
        card.addView(switchRow("语音提示", "完成、需授权或失败时用 Edge 朗读",
                toggle(edgeTtsSwitch)));
        card.addView(action("测试 Edge 朗读", () -> EdgeTts.speak(ctx, EdgeTts.testText())));

        card.addView(actionRow("无障碍 / 悬浮窗 / 麦克风权限", "打开系统授权页",
                () -> host.onAssistPermission(Assist.PERMISSION_ACCESSIBILITY)));
        card.addView(actionRow("悬浮球图片", "换一张自己角色的立绘", () -> host.onBallImageRequested()));
        body.addView(card);
    }

    private void buildEnhanceCard(LinearLayout body) {
        body.addView(section("页面增强"));
        LinearLayout card = card();
        pasteSwitch = new Switch(ctx);
        card.addView(switchRow("密钥输入框旁加「粘贴」按钮", "长按输入框不容易选中", toggle(pasteSwitch)));
        shortcutsSwitch = new Switch(ctx);
        card.addView(switchRow("隐藏「通用设置」里的快捷键项", "手机没有物理键盘", toggle(shortcutsSwitch)));
        card.addView(hint("配色在 harness 里改：「设置 → 通用设置 → 外观」有浅色 / 深色 / 跟随系统。"
                + "本应用只是注入一层皮肤（assets/dha-skin.css）管背景、卡片和按钮样式。"));
        body.addView(card);
    }

    private void buildUpdateCard(LinearLayout body) {
        body.addView(section("版本更新"));
        LinearLayout card = card();

        TextView current = new TextView(ctx);
        current.setTextSize(13);
        current.setTextColor(TEXT);
        String hot = Payload.hotVersion();
        if (hot == null || hot.isEmpty()) hot = Payload.packagedHotVersion();
        current.setText("当前版本 " + BuildInfo.APP_VERSION + "（" + App.appVersionCode() + "）"
                + (hot == null || hot.isEmpty() ? "" : "\n热包 " + hot));
        current.setLineSpacing(dp(3), 1f);
        card.addView(current);
        card.addView(hint("更新源填你自己的 update.json（https，或局域网/本机的 http）。"
                + "留空则使用内置清单地址；清单里要有 app.versionCode、app.url 和 hot.url。"));

        updateUrl = field(Updates.configuredUrl() == null ? "" : Updates.configuredUrl(),
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        updateUrl.setHint("https://…/update.json");
        card.addView(updateUrl);
        card.addView(action("保存更新源", () -> {
            String value = updateUrl.getText().toString().trim();
            if (!value.isEmpty() && !Updates.acceptableUrl(value)) {
                toast("只接受 https，或局域网/本机的 http 地址");
                return;
            }
            Updates.setConfiguredUrl(value);
            toast(value.isEmpty() ? "已清空更新源" : "更新源已保存");
        }));

        card.addView(primary("检查更新", this::checkUpdate));
        card.addView(action("从文件安装 APK", host::onPickApk));
        card.addView(hint("检查只读取清单，不会自动下载；点「下载并安装」才把 APK 交给系统安装器，"
                + "系统还会再确认一次。签名不一致时系统会拒绝，这是预期行为。"));
        body.addView(card);
    }

    private void buildLogCard(LinearLayout body) {
        body.addView(section("诊断"));
        LinearLayout card = card();
        logView = new TextView(ctx);
        logView.setTextSize(10);
        logView.setTextColor(MUTED);
        logView.setTypeface(Typeface.MONOSPACE);
        logView.setTextIsSelectable(true);
        logView.setPadding(dp(12), dp(10), dp(12), dp(10));
        logView.setMinHeight(dp(140));
        logView.setLineSpacing(dp(2), 1f);
        logView.setBackground(outlined(SURFACE, 12));
        card.addView(logView);
        card.addView(actionRow("清空日志", "只清界面上的记录", () -> {
            App.i().clearServerLog();
            refresh();
        }));
        card.addView(actionRow("应用热包", "从本地选一个 hot.zip", () -> host.onHotPickRequested()));
        body.addView(card);
    }

    private void buildAboutCard(LinearLayout body) {
        body.addView(section("关于"));
        LinearLayout card = card();
        TextView name = new TextView(ctx);
        name.setText("DHA 2.0");
        name.setTextSize(15);
        name.setTypeface(Typeface.DEFAULT_BOLD);
        name.setTextColor(TEXT);
        card.addView(name);
        card.addView(hint("作者：" + ctx.getString(R.string.app_author)));
        card.addView(hint("基于 dsh-android 与 DeepSeek Harness；第三方组件保留各自署名和许可证。"));
        card.addView(hint("皮肤与原生界面都由本应用提供，无需联网。"));
        body.addView(card);
    }

    // ---------------------------------------------------------------- actions

    private void checkUpdate() {
        toast("正在检查更新…");
        new Thread(() -> {
            org.json.JSONObject result = Updates.check("");
            android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
            main.post(() -> showUpdateResult(result));
        }, "dha-update-check").start();
    }

    private void showUpdateResult(org.json.JSONObject result) {
        android.app.AlertDialog.Builder dialog = new android.app.AlertDialog.Builder(ctx);
        if (result == null || !result.optBoolean("ok")) {
            String error = result == null ? "没有返回结果" : result.optString("error", "未知错误");
            dialog.setTitle("检查更新失败").setMessage(error)
                    .setPositiveButton("知道了", null).show();
            return;
        }
        org.json.JSONObject app = result.optJSONObject("app");
        org.json.JSONObject hotJson = result.optJSONObject("hot");
        long remoteCode = app == null ? 0 : app.optLong("versionCode", 0);
        String remoteName = app == null ? "" : app.optString("version", "");
        String currentHot = Payload.hotVersion();
        if (currentHot == null || currentHot.isEmpty()) currentHot = Payload.packagedHotVersion();
        String hotName = hotJson == null ? "" : hotJson.optString("version", "");
        boolean appNewer = remoteCode > App.appVersionCode();
        boolean hotNewer = UpdatePolicy.newerHot(hotName, currentHot);

        StringBuilder text = new StringBuilder();
        text.append("当前：").append(BuildInfo.APP_VERSION)
                .append("（").append(App.appVersionCode()).append("）");
        if (currentHot != null && !currentHot.isEmpty()) text.append("\n热包：").append(currentHot);
        if (!remoteName.isEmpty()) {
            text.append("\n\n清单：").append(remoteName).append("（").append(remoteCode).append("）");
        }
        if (hotName != null && !hotName.isEmpty()) text.append("\n热包：").append(hotName);
        text.append("\n\n");
        text.append(!appNewer && !hotNewer ? "已经是最新版本。" : "可以更新。");

        dialog.setTitle(appNewer ? "发现新版本" : (hotNewer ? "发现新热包" : "已是最新版本"))
                .setMessage(text.toString())
                .setNegativeButton("关闭", null);
        if (appNewer) {
            String url = app.optString("url", "");
            dialog.setPositiveButton("下载并安装", (d, w) -> host.onInstallUpdate(url, remoteCode));
        } else if (hotNewer) {
            String url = hotJson.optString("url", "");
            dialog.setPositiveButton("应用热包", (d, w) -> host.onInstallHot(url));
        }
        dialog.show();
    }

    private void pasteApiKey() {
        try {
            ClipboardManager manager =
                    (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = manager == null ? null : manager.getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) {
                toast("剪贴板是空的");
                return;
            }
            CharSequence text = clip.getItemAt(0).coerceToText(ctx);
            String value = text == null ? "" : text.toString().trim();
            if (value.isEmpty()) {
                toast("剪贴板里没有文字");
                return;
            }
            apiKey.setText(value);
            apiKey.setSelection(value.length());
            toast("已粘贴 " + value.length() + " 个字符");
        } catch (Throwable error) {
            App.log("clipboard paste failed: " + error);
            toast("读取剪贴板失败：" + error.getMessage());
        }
    }

    private boolean saveSettings() {
        int value;
        try {
            value = Integer.parseInt(port.getText().toString().trim());
        } catch (NumberFormatException ignored) {
            toast("端口必须是 1 到 65535 的数字");
            return false;
        }
        if (value < 1 || value > 65535) {
            toast("端口必须是 1 到 65535 的数字");
            return false;
        }
        try {
            VirtualDisplayController.setEnabled(ctx,
                    virtualDisplaySwitch != null && virtualDisplaySwitch.isChecked());
        } catch (Throwable error) {
            toast("虚拟副屏启用失败：" + error.getMessage());
            if (virtualDisplaySwitch != null) virtualDisplaySwitch.setChecked(false);
            return false;
        }
        App.i().prefs.edit()
                .putInt("port", value)
                .putString("apiKey", apiKey.getText().toString().trim())
                .putBoolean(EdgeTts.PREF_ENABLED,
                        edgeTtsSwitch != null && edgeTtsSwitch.isChecked())
                .apply();
        EdgeTts.setEnabled(edgeTtsSwitch != null && edgeTtsSwitch.isChecked());
        return true;
    }

    // ------------------------------------------------------------------ state

    public void refresh() {
        ServerBus.State state = ServerBus.state();
        String label;
        switch (state) {
            case RUNNING:
                label = "运行中";
                break;
            case STARTING:
                label = "启动中…";
                break;
            case ERROR:
                label = "启动失败";
                break;
            default:
                label = "已停止";
        }
        status.setText(label);
        int tone = state == ServerBus.State.ERROR ? DANGER
                : state == ServerBus.State.RUNNING ? OK : ACCENT;
        status.setTextColor(tone);
        status.setBackground(rounded(tint(tone), 999));
        address.setText(ServerBus.url() == null
                ? (ServerBus.error() == null ? "尚未就绪" : ServerBus.error())
                : ServerBus.url());

        App app = App.i();
        if (port.getText().length() == 0) port.setText(String.valueOf(app.port()));
        apiKey.setText(app.prefs.getString("apiKey", ""));

        if (summary != null) {
            summary.setText(state == ServerBus.State.RUNNING
                    ? "沙箱在后台运行。harness 页面就是主界面，这里的开关只影响沙箱本身。"
                    : "沙箱没有运行。启动后会在这里看到地址；起不来时用下面的恢复模式。");
        }

        distroList.removeAllViews();
        for (Distros.Distro distro : Distros.list(ctx)) {
            boolean active = distro.id.equals(app.activeDistroId());
            LinearLayout item = new LinearLayout(ctx);
            item.setOrientation(LinearLayout.HORIZONTAL);
            item.setGravity(Gravity.CENTER_VERTICAL);
            item.setPadding(0, dp(8), 0, dp(8));

            LinearLayout texts = new LinearLayout(ctx);
            texts.setOrientation(LinearLayout.VERTICAL);
            TextView name = new TextView(ctx);
            name.setTextSize(13);
            name.setTextColor(TEXT);
            name.setText((active ? "● " : "○ ") + distro.name
                    + (distro.isUsable() ? "" : "（rootfs 不完整）"));
            texts.addView(name);

            TextView meta = new TextView(ctx);
            meta.setTextSize(10);
            meta.setTextColor(MUTED);
            meta.setText(distro.id + " · " + distro.root.getAbsolutePath());
            texts.addView(meta);
            item.addView(texts, new LinearLayout.LayoutParams(0,
                    ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            if (!active) {
                item.addView(action("选中", () -> host.onSelectDistro(distro.id)));
            }
            if (!distro.bundled) {
                item.addView(action("删除", () -> host.onDeleteDistro(distro.id)));
            }
            item.setOnClickListener(v -> host.onSelectDistro(distro.id));

            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.bottomMargin = dp(2);
            distroList.addView(item, lp);
            if (!active && !distro.id.equals(editingDistro)) {
            }

            if (distro.id.equals(editingDistro)) {
                command.setText(distro.command);
            }
        }

        StringBuilder log = new StringBuilder();
        List<String> lines = ServerBus.log();
        int from = Math.max(0, lines.size() - 120);
        for (int i = from; i < lines.size(); i++) {
            log.append(lines.get(i)).append('\n');
        }
        logView.setText(log.length() == 0 ? "（无输出）" : log.toString());

        shareSwitch.setChecked(app.prefs.getBoolean("shareStorage", true));
        awakeSwitch.setChecked(app.prefs.getBoolean("keepAwake", false));
        restartSwitch.setChecked(app.prefs.getBoolean("autoRestart", true));
        autoRepairSwitch.setChecked(app.prefs.getBoolean(AccessibilityGuardian.PREF_AUTO_REPAIR, true));
        autoRecoverySwitch.setChecked(Recovery.auto());
        pasteSwitch.setChecked(PageTools.pasteButton());
        shortcutsSwitch.setChecked(PageTools.hideShortcuts());
        virtualDisplaySwitch.setChecked(VirtualDisplayController.enabled());
        edgeTtsSwitch.setChecked(EdgeTts.enabled());

        boolean recovery = Recovery.active();
        recoveryStatus.setText(Recovery.describe());
        recoveryStatus.setTextColor(recovery ? (Recovery.sshReady() ? OK : ACCENT) : MUTED);
        recoveryEnter.setVisibility(recovery ? View.GONE : View.VISIBLE);
        recoveryExit.setVisibility(recovery ? View.VISIBLE : View.GONE);
        recoveryConsole.setVisibility(recovery ? View.VISIBLE : View.GONE);
        recoveryCommand.setVisibility(recovery ? View.VISIBLE : View.GONE);
        recoveryCommand.setText(recovery ? recoveryText(app) : "");
    }

    public void setEditing(String id) {
        editingDistro = id;
        refresh();
    }

    public void setProgress(String text) {
        progress.setText(text == null ? "" : text);
    }

    // ---------------------------------------------------------------- helpers

    private View switchRow(String title, String subtitle, Switch toggle) {
        LinearLayout row = row();
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(10), 0, dp(10));

        LinearLayout texts = new LinearLayout(ctx);
        texts.setOrientation(LinearLayout.VERTICAL);
        TextView t = new TextView(ctx);
        t.setText(title);
        t.setTextSize(13);
        t.setTextColor(TEXT);
        texts.addView(t);
        if (subtitle != null && !subtitle.isEmpty()) {
            TextView s = new TextView(ctx);
            s.setText(subtitle);
            s.setTextSize(11);
            s.setTextColor(MUTED);
            s.setPadding(0, dp(2), 0, 0);
            texts.addView(s);
        }
        row.addView(texts, new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        row.addView(toggle);
        row.setOnClickListener(v -> toggle.setChecked(!toggle.isChecked()));
        return row;
    }

    private Switch toggle(Switch toggle) {
        toggle.setText("");
        toggle.setPadding(0, 0, 0, 0);
        toggle.setThumbTintList(ColorStateList.valueOf(ACCENT));
        toggle.setTrackTintList(ColorStateList.valueOf(tint(ACCENT)));
        return toggle;
    }

    private View actionRow(String title, String subtitle, Runnable run) {
        LinearLayout row = row();
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(12), 0, dp(12));

        LinearLayout texts = new LinearLayout(ctx);
        texts.setOrientation(LinearLayout.VERTICAL);
        TextView t = new TextView(ctx);
        t.setText(title);
        t.setTextSize(13);
        t.setTextColor(TEXT);
        texts.addView(t);
        if (subtitle != null && !subtitle.isEmpty()) {
            TextView s = new TextView(ctx);
            s.setText(subtitle);
            s.setTextSize(11);
            s.setTextColor(MUTED);
            s.setPadding(0, dp(2), 0, 0);
            texts.addView(s);
        }
        row.addView(texts, new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView chevron = new TextView(ctx);
        chevron.setText("›");
        chevron.setTextSize(20);
        chevron.setTextColor(MUTED);
        row.addView(chevron);

        row.setOnClickListener(v -> run.run());
        TypedValue ripple = new TypedValue();
        if (ctx.getTheme().resolveAttribute(android.R.attr.selectableItemBackground, ripple, true)) {
            row.setBackgroundResource(ripple.resourceId);
        }
        return row;
    }

    private View spacer(int heightDp) {
        View gap = new View(ctx);
        gap.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(heightDp)));
        return gap;
    }

    private LinearLayout card() {
        LinearLayout card = new LinearLayout(ctx);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(14), dp(14), dp(14), dp(14));
        card.setBackground(outlined(CARD, 18));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(4);
        card.setLayoutParams(lp);
        return card;
    }

    private LinearLayout row() {
        LinearLayout layout = new LinearLayout(ctx);
        layout.setOrientation(LinearLayout.HORIZONTAL);
        return layout;
    }

    private LinearLayout.LayoutParams weight() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        lp.rightMargin = dp(6);
        return lp;
    }

    private View section(String text) {
        LinearLayout layout = row();
        layout.setGravity(Gravity.CENTER_VERTICAL);
        layout.setPadding(dp(2), dp(20), 0, dp(8));
        View bar = new View(ctx);
        bar.setBackground(rounded(ACCENT, 2));
        layout.addView(bar, new LinearLayout.LayoutParams(dp(4), dp(14)));
        TextView label = new TextView(ctx);
        label.setText(text);
        label.setTextSize(12);
        label.setTypeface(Typeface.DEFAULT_BOLD);
        label.setTextColor(TEXT);
        label.setPadding(dp(9), 0, 0, 0);
        layout.addView(label);
        return layout;
    }

    private TextView label(String text) {
        TextView view = new TextView(ctx);
        view.setText(text);
        view.setTextSize(11);
        view.setTypeface(Typeface.DEFAULT_BOLD);
        view.setTextColor(MUTED);
        view.setPadding(0, dp(10), 0, dp(5));
        return view;
    }

    private TextView hint(String text) {
        TextView view = new TextView(ctx);
        view.setText(text);
        view.setTextSize(11);
        view.setTextColor(MUTED);
        view.setLineSpacing(dp(2), 1f);
        view.setPadding(0, dp(8), 0, dp(2));
        return view;
    }

    private TextView action(String label, Runnable run) {
        TextView button = new TextView(ctx);
        button.setText(label);
        button.setTextSize(12);
        button.setGravity(Gravity.CENTER);
        button.setTextColor(TEXT);
        button.setPadding(dp(10), dp(8), dp(10), dp(8));
        button.setBackground(outlined(SURFACE, 12));
        button.setMinHeight(dp(38));
        button.setOnClickListener(v -> run.run());
        return button;
    }

    private View primary(String label, Runnable run) {
        TextView button = new TextView(ctx);
        button.setText(label);
        button.setTextSize(13);
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setGravity(Gravity.CENTER);
        button.setTextColor(Color.WHITE);
        button.setPadding(dp(10), dp(10), dp(10), dp(10));
        button.setBackground(gradient(ACCENT));
        button.setMinHeight(dp(44));
        button.setOnClickListener(v -> run.run());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(8);
        button.setLayoutParams(lp);
        return button;
    }

    private EditText field(String value, int inputType) {
        EditText edit = new EditText(ctx);
        edit.setText(value);
        edit.setTextSize(13);
        edit.setInputType(inputType);
        edit.setTextColor(TEXT);
        edit.setHintTextColor(MUTED);
        edit.setBackground(outlined(SURFACE, 12));
        edit.setPadding(dp(12), dp(10), dp(12), dp(10));
        return edit;
    }

    private GradientDrawable rounded(int color, int radiusDp) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radiusDp));
        return drawable;
    }

    private GradientDrawable outlined(int color, int radiusDp) {
        GradientDrawable drawable = rounded(color, radiusDp);
        drawable.setStroke(Math.max(1, dp(0.5f)), HAIRLINE);
        return drawable;
    }

    private GradientDrawable gradient(int color) {
        GradientDrawable drawable = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{color, blend(color, Color.WHITE, 0.32f)});
        drawable.setCornerRadius(dp(14));
        return drawable;
    }

    private static int blend(int a, int b, float ratio) {
        float rest = 1 - ratio;
        return Color.argb(255,
                Math.round(Color.red(a) * rest + Color.red(b) * ratio),
                Math.round(Color.green(a) * rest + Color.green(b) * ratio),
                Math.round(Color.blue(a) * rest + Color.blue(b) * ratio));
    }

    private static int tint(int color) {
        return Color.argb(28, Color.red(color), Color.green(color), Color.blue(color));
    }

    private void toast(String text) {
        Toast.makeText(ctx, text, Toast.LENGTH_SHORT).show();
    }

    private android.app.Activity activity() {
        Context base = ctx;
        while (base instanceof android.content.ContextWrapper) {
            if (base instanceof android.app.Activity) return (android.app.Activity) base;
            base = ((android.content.ContextWrapper) base).getBaseContext();
        }
        return null;
    }

    private String recoveryText(App app) {
        String lan = Recovery.lanAddress();
        int port = Recovery.port();
        StringBuilder text = new StringBuilder();
        text.append("密码（本次会话有效）\n  ").append(Recovery.token()).append('\n');
        text.append("用户 root · 端口 ").append(port).append('\n');
        text.append("\n同一 Wi-Fi（在电脑上）\n  ")
                .append(lan == null ? "（没有局域网地址，用下面的 USB 方式）"
                        : RecoveryPlan.sshCommand(lan, port, "root")).append('\n');
        text.append("\nUSB（在电脑上）\n  ").append(RecoveryPlan.adbForward(port)).append('\n');
        text.append("  ").append(RecoveryPlan.sshCommand("127.0.0.1", port, "root")).append('\n');
        if (lan != null) {
            text.append("\n修好 harness 后，从电脑浏览器打开它（端口转发）\n  ")
                    .append(RecoveryPlan.forwardCommand(lan, port, "root", app.activePort()))
                    .append('\n');
        }
        text.append("\n或者直接点「手机内控制台」，在这台手机上开一个 shell。");
        return text.toString();
    }

    private void copyRecovery() {
        try {
            ClipboardManager clipboard =
                    (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard == null) return;
            clipboard.setPrimaryClip(ClipData.newPlainText("dsh recovery", recoveryText(App.i())));
            toast("已复制");
        } catch (Throwable error) {
            toast("复制失败：" + error);
        }
    }

    private int dp(float value) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value,
                ctx.getResources().getDisplayMetrics());
    }

    public static View spacer(Context ctx, int heightDp) {
        Space space = new Space(ctx);
        space.setLayoutParams(new LinearLayout.LayoutParams(1, heightDp));
        return space;
    }
}
