package com.dha.harness;

import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.format.DateFormat;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.interfaces.ECPrivateKey;
import java.security.spec.ECParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Device identity and per-computer pairing.
 *
 * A computer is paired by reading a one-time 6-digit code from this phone. The
 * two ends run ECDH and derive a bearer token that only that computer knows;
 * there is no shared secret to copy by hand any more. The old single token is
 * migrated to a "legacy" peer so an already-configured PC keeps working until
 * the user revokes it.
 */
public final class RemotePairing {
    private static final long CODE_TTL_MS = 120000;
    private static final long LOCKOUT_MS = 60000;
    private static final int MAX_FAILURES = 5;
    private static final long TOUCH_MS = 60000;

    private static final Object lock = new Object();
    private static String code = "";
    private static long codeExpiresAt;
    private static long lockUntil;
    private static int failures;
    private static long lastTouchAt;
    private static Pending pending;

    private static final class Pending {
        String pcId;
        String name;
        byte[] nonce;
        byte[] shared;
        long createdAt;
    }

    private RemotePairing() {
    }

    private static SharedPreferences prefs() {
        return App.i().getSharedPreferences("dha_remote_pairing", Context.MODE_PRIVATE);
    }

    // ------------------------------------------------------------------ state

    private static JSONObject readState() {
        SharedPreferences prefs = prefs();
        JSONObject state = null;
        String raw = prefs.getString("state", "");
        if (!raw.isEmpty()) {
            try {
                state = new JSONObject(raw);
            } catch (Throwable ignored) {
            }
        }
        if (state == null) state = new JSONObject();
        boolean fresh = state.optString("privateKey", "").isEmpty();
        if (fresh) {
            try {
                KeyPair pair = PairingCrypto.generate();
                state.put("privateKey", PairingCrypto.encode(pair.getPrivate().getEncoded()));
                state.put("publicKey", PairingCrypto.rawPublic(pair.getPublic()));
                state.put("deviceId", PairingCrypto.deviceId(pair.getPublic()));
                state.put("peers", new JSONArray());
                prefs.edit().putString("state", state.toString()).commit();
            } catch (Throwable error) {
                throw new IllegalStateException("无法创建设备身份", error);
            }
        }
        if (state.optJSONArray("peers") == null) {
            try {
                state.put("peers", new JSONArray());
            } catch (Throwable ignored) {
            }
        }
        // One-time migration from the old hand-copied token. An already paired
        // phone keeps trusting the stored token until it is revoked.
        String legacy = prefs.getString("token", "");
        if (fresh && !legacy.isEmpty() && peers(state).length() == 0) {
            try {
                JSONArray peers = state.getJSONArray("peers");
                boolean exists = false;
                for (int index = 0; index < peers.length(); index++) {
                    if ("legacy".equals(peers.optJSONObject(index).optString("pcId"))) exists = true;
                }
                if (!exists) {
                    peers.put(new JSONObject().put("pcId", "legacy")
                            .put("name", "旧版连接凭据").put("token", legacy)
                            .put("pairedAt", 0).put("lastSeen", 0));
                    prefs.edit().putString("state", state.toString()).commit();
                }
                prefs.edit().remove("token").commit();
            } catch (Throwable error) {
                App.log("pairing: legacy migration failed: " + error);
            }
        }
        return state;
    }

    private static void save(JSONObject state) {
        if (!prefs().edit().putString("state", state.toString()).commit()) {
            throw new IllegalStateException("无法保存配对状态");
        }
    }

    private static JSONArray peers(JSONObject state) {
        JSONArray peers = state.optJSONArray("peers");
        return peers == null ? new JSONArray() : peers;
    }

    private static int indexOf(JSONArray peers, String pcId) {
        for (int index = 0; index < peers.length(); index++) {
            JSONObject row = peers.optJSONObject(index);
            if (row != null && pcId.equals(row.optString("pcId"))) return index;
        }
        return -1;
    }

    // ------------------------------------------------------------------ checks

    /** True while at least one paired computer (or the migrated legacy one) is trusted. */
    public static boolean accepts(String token) {
        if (token == null || token.isEmpty()) return false;
        synchronized (lock) {
            JSONObject state = readState();
            JSONArray peers = peers(state);
            String matched = null;
            for (int index = 0; index < peers.length(); index++) {
                JSONObject row = peers.optJSONObject(index);
                if (row != null && PairingCrypto.equal(row.optString("token"), token)) {
                    matched = row.optString("pcId");
                    break;
                }
            }
            if (matched == null) {
                // Still accept the hand-copied token until the user revokes it.
                String manual = prefs().getString("token", "");
                if (!manual.isEmpty() && PairingCrypto.equal(manual, token)) matched = "legacy";
            }
            if (matched == null) return false;
            long now = System.currentTimeMillis();
            if (now - lastTouchAt > TOUCH_MS) {
                lastTouchAt = now;
                int index = indexOf(peers, matched);
                JSONObject row = index >= 0 ? peers.optJSONObject(index) : null;
                if (row != null) {
                    try {
                        row.put("lastSeen", now);
                        save(state);
                    } catch (Throwable ignored) {
                    }
                }
            }
            return true;
        }
    }

    public static JSONObject statusJson() {
        synchronized (lock) {
            JSONObject state = readState();
            JSONArray peers = peers(state);
            JSONObject answer = new JSONObject();
            try {
                answer.put("ok", true);
                answer.put("deviceId", state.optString("deviceId", ""));
                answer.put("paired", peers.length() > 0);
                answer.put("windowOpen", windowOpen());
                JSONArray summary = new JSONArray();
                for (int index = 0; index < peers.length(); index++) {
                    JSONObject row = peers.optJSONObject(index);
                    if (row == null) continue;
                    summary.put(new JSONObject()
                            .put("pcId", row.optString("pcId"))
                            .put("name", row.optString("name"))
                            .put("pairedAt", row.optLong("pairedAt"))
                            .put("lastSeen", row.optLong("lastSeen")));
                }
                answer.put("peers", summary);
            } catch (Throwable ignored) {
            }
            return answer;
        }
    }

    private static boolean windowOpen() {
        return !code.isEmpty() && System.currentTimeMillis() <= codeExpiresAt;
    }

    // ------------------------------------------------------------------ pairing

    /** Open a two-minute window and show the one-time code the user reads to the PC. */
    public static JSONObject openWindow() {
        synchronized (lock) {
            long now = System.currentTimeMillis();
            if (now < lockUntil) {
                throw new IllegalArgumentException("尝试次数过多，请 " + seconds(lockUntil - now) + " 秒后再试");
            }
            code = PairingCrypto.pairingCode();
            codeExpiresAt = now + CODE_TTL_MS;
            failures = 0;
            pending = null;
            RemoteApprovalUi.cancelPending();
            return new JSONObject();
        }
    }

    public static String currentCode() {
        synchronized (lock) {
            return windowOpen() ? code : "";
        }
    }

    public static JSONObject hello(String codeIn, String pcId, String pcPub, String name) {
        synchronized (lock) {
            long now = System.currentTimeMillis();
            if (now < lockUntil) {
                throw new IllegalArgumentException("尝试次数过多，请 " + seconds(lockUntil - now) + " 秒后再试");
            }
            if (pcId == null || !pcId.matches("[A-Za-z0-9._-]{4,64}")) {
                throw new IllegalArgumentException("电脑标识无效");
            }
            if (!windowOpen()) {
                code = "";
                throw new IllegalArgumentException("配对码已过期，请在手机上重新生成");
            }
            JSONObject state = readState();
            try {
                PrivateKey privateKey = PairingCrypto.importPrivate(PairingCrypto.decode(
                        state.optString("privateKey", ""), 0));
                ECParameterSpec parameters = ((ECPrivateKey) privateKey).getParams();
                // Prove the one-time code before touching the caller-supplied key.
                if (!PairingCrypto.equal(code, codeIn)) {
                    failures++;
                    if (failures >= MAX_FAILURES) {
                        lockUntil = now + LOCKOUT_MS;
                        code = "";
                        failures = 0;
                    }
                    throw new IllegalArgumentException(failures == 0
                            ? "配对码错误次数过多，请重新生成配对码"
                            : "配对码不正确，还可以再试 " + (MAX_FAILURES - failures) + " 次");
                }
                Pending next = new Pending();
                next.pcId = pcId;
                next.name = name == null ? "" : name.trim();
                if (next.name.length() > 40) next.name = next.name.substring(0, 40);
                next.nonce = PairingCrypto.decode(PairingCrypto.randomBase64(16), 16);
                PublicKey peer = PairingCrypto.importPublic(pcPub, parameters);
                next.shared = PairingCrypto.secret(privateKey, peer);
                next.createdAt = now;
                pending = next;
                code = "";
                failures = 0;
                return new JSONObject()
                        .put("ok", true)
                        .put("deviceId", state.optString("deviceId", ""))
                        .put("phonePub", state.optString("publicKey", ""))
                        .put("nonceP", PairingCrypto.encode(next.nonce))
                        .put("expiresAt", now + CODE_TTL_MS);
            } catch (IllegalArgumentException invalid) {
                throw invalid;
            } catch (Throwable error) {
                App.log("pairing: hello failed: " + error);
                throw new IllegalArgumentException("配对失败，请重试");
            }
        }
    }

    public static JSONObject confirm(String pcId, String noncePc, String proof) {
        synchronized (lock) {
            Pending current = pending;
            if (current == null || pcId == null || !pcId.equals(current.pcId)
                    || System.currentTimeMillis() - current.createdAt > CODE_TTL_MS) {
                pending = null;
                throw new IllegalArgumentException("配对请求已失效，请在手机上重新生成配对码");
            }
            JSONObject state = readState();
            String deviceId = state.optString("deviceId", "");
            try {
                byte[] noncePcBytes = PairingCrypto.decode(noncePc, 16);
                byte[] providedProof = PairingCrypto.decode(proof, 32);
                byte[] token = PairingCrypto.deriveToken(current.shared, deviceId, current.pcId,
                        PairingCrypto.encode(current.nonce), PairingCrypto.encode(noncePcBytes));
                byte[] expected = PairingCrypto.hmac(token, "pc-confirm");
                if (providedProof == null || !MessageDigest.isEqual(expected, providedProof)) {
                    pending = null;
                    throw new IllegalArgumentException("配对确认失败，请重新生成配对码");
                }
                byte[] phoneProof = PairingCrypto.hmac(token, "phone-confirm");
                JSONArray peers = peers(state);
                JSONObject row = new JSONObject()
                        .put("pcId", current.pcId)
                        .put("name", current.name.isEmpty() ? "电脑" : current.name)
                        .put("token", PairingCrypto.encode(token))
                        .put("pairedAt", System.currentTimeMillis())
                        .put("lastSeen", 0);
                int existing = indexOf(peers, current.pcId);
                if (existing >= 0) peers.put(existing, row);
                else peers.put(row);
                save(state);
                pending = null;
                return new JSONObject()
                        .put("ok", true)
                        .put("deviceId", deviceId)
                        .put("proofPhone", PairingCrypto.encode(phoneProof));
            } catch (IllegalArgumentException invalid) {
                throw invalid;
            } catch (Throwable error) {
                App.log("pairing: confirm failed: " + error);
                throw new IllegalArgumentException("配对失败，请重试");
            }
        }
    }

    public static void revokeAll() {
        synchronized (lock) {
            JSONObject state = readState();
            try {
                state.put("peers", new JSONArray());
            } catch (Throwable ignored) {
            }
            save(state);
            pending = null;
            RemoteApprovalUi.cancelPending();
        }
    }

    public static void revoke(String pcId) {
        synchronized (lock) {
            JSONObject state = readState();
            JSONArray peers = peers(state);
            int existing = indexOf(peers, pcId);
            if (existing < 0) return;
            JSONArray next = new JSONArray();
            for (int index = 0; index < peers.length(); index++) {
                if (index != existing) next.put(peers.optJSONObject(index));
            }
            try {
                state.put("peers", next);
            } catch (Throwable ignored) {
            }
            save(state);
            pending = null;
            RemoteApprovalUi.cancelPending();
        }
    }

    private static String seconds(long millis) {
        return String.valueOf(Math.max(1, (millis + 999) / 1000));
    }

    // ------------------------------------------------------------------ UI

    public static void show(Context context) {
        int count;
        try {
            count = peers(readState()).length();
        } catch (Throwable error) {
            count = 0;
        }
        String message = (count > 0 ? "已配对 " + count + " 台电脑。" : "尚未配对电脑。")
                + "配对时手机显示一次性配对码，电脑输入后双方用 ECDH 生成只属于这台电脑的连接凭据；"
                + "凭据只对白名单接口有效，每次读取或操作仍要在手机上单独确认。";
        String[] items = new String[]{"与电脑配对（显示配对码）", "查看已配对电脑",
                "查看最近的远程请求", "撤销所有电脑连接", "关闭"};
        new AlertDialog.Builder(context).setTitle("电脑连接").setMessage(message)
                .setItems(items, (dialog, which) -> {
                    String choice = items[which];
                    if (choice.startsWith("与电脑")) pair(context);
                    else if (choice.startsWith("查看已")) showPeers(context);
                    else if (choice.startsWith("查看最近")) showAudit(context);
                    else if (choice.startsWith("撤销")) revokeAll();
                }).setNegativeButton("返回", null).show();
    }

    private static void pair(Context context) {
        try {
            openWindow();
            final String value = currentCode();
            final String command = "node packages/host/bin/dha-pair.mjs --code " + value;
            float density = context.getResources().getDisplayMetrics().density;
            int pad = Math.round(22 * density);
            LinearLayout column = new LinearLayout(context);
            column.setOrientation(LinearLayout.VERTICAL);
            column.setPadding(pad, Math.round(4 * density), pad, 0);

            TextView codeView = new TextView(context);
            codeView.setText(value);
            codeView.setTextSize(38);
            codeView.setTypeface(Typeface.DEFAULT_BOLD);
            codeView.setLetterSpacing(0.24f);
            codeView.setGravity(Gravity.CENTER);
            codeView.setTextColor(color(context, R.color.console_accent));
            codeView.setPadding(0, Math.round(10 * density), 0, Math.round(10 * density));
            codeView.setBackground(rounded(context, color(context, R.color.console_accent_soft),
                    Math.round(16 * density)));
            column.addView(codeView, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

            TextView subtitle = new TextView(context);
            subtitle.setText("在电脑上运行这行命令。配对码只在 2 分钟内有效，用一次即失效。");
            subtitle.setTextSize(12);
            subtitle.setTextColor(color(context, R.color.console_muted));
            subtitle.setPadding(0, Math.round(16 * density), 0, Math.round(8 * density));
            column.addView(subtitle);

            TextView view = new TextView(context);
            view.setTextIsSelectable(true);
            view.setTypeface(Typeface.MONOSPACE);
            view.setTextSize(12);
            view.setTextColor(color(context, R.color.console_text));
            view.setPadding(Math.round(14 * density), Math.round(12 * density),
                    Math.round(14 * density), Math.round(12 * density));
            view.setBackground(rounded(context, color(context, R.color.console_surface_alt),
                    Math.round(12 * density)));
            view.setText(command);
            column.addView(view);

            TextView note = new TextView(context);
            note.setText("配对成功后，这台电脑会获得独立凭据；撤销它不影响其他电脑，每次读取或操作仍要在手机上单独确认。");
            note.setTextSize(12);
            note.setTextColor(color(context, R.color.console_muted));
            note.setPadding(0, Math.round(12 * density), 0, Math.round(4 * density));
            column.addView(note);

            final AlertDialog dialog = new AlertDialog.Builder(context)
                    .setTitle("与电脑配对")
                    .setView(column)
                    .setPositiveButton("复制命令", null)
                    .setNegativeButton("关闭", null)
                    .create();
            dialog.setOnShowListener(shown -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                    .setOnClickListener(v -> {
                        copyToClipboard(context, command, "配对命令已复制");
                    }));
            dialog.show();
        } catch (IllegalArgumentException invalid) {
            new AlertDialog.Builder(context).setTitle("暂时不能配对")
                    .setMessage(invalid.getMessage()).setPositiveButton("关闭", null).show();
        }
    }

    private static void copyToClipboard(Context context, String text, String toast) {
        try {
            ClipboardManager manager =
                    (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
            if (manager == null) return;
            manager.setPrimaryClip(ClipData.newPlainText("dha pairing", text));
            Toast.makeText(context, toast, Toast.LENGTH_SHORT).show();
        } catch (Throwable error) {
            Toast.makeText(context, "复制失败：" + error.getMessage(), Toast.LENGTH_SHORT).show();
        }
    }

    private static int color(Context context, int id) {
        return context.getResources().getColor(id);
    }

    private static GradientDrawable rounded(Context context, int fill, int radiusPx) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(fill);
        drawable.setCornerRadius(radiusPx);
        return drawable;
    }

    private static void showPeers(Context context) {
        JSONArray rows = peers(readState());
        if (rows.length() == 0) {
            new AlertDialog.Builder(context).setTitle("已配对电脑")
                    .setMessage("还没有配对过电脑。").setPositiveButton("关闭", null).show();
            return;
        }
        String[] labels = new String[rows.length()];
        for (int index = 0; index < rows.length(); index++) {
            JSONObject row = rows.optJSONObject(index);
            String name = row.optString("name", "电脑");
            String paired = row.optLong("pairedAt", 0) == 0 ? "旧版凭据"
                    : DateFormat.format("MM-dd HH:mm", row.optLong("pairedAt")).toString();
            String seen = row.optLong("lastSeen", 0) == 0 ? "尚未使用"
                    : "最近 " + DateFormat.format("MM-dd HH:mm", row.optLong("lastSeen"));
            labels[index] = name + " · " + paired + " · " + seen;
        }
        new AlertDialog.Builder(context).setTitle("已配对电脑（点按撤销）")
                .setItems(labels, (dialog, which) -> {
                    JSONObject row = rows.optJSONObject(which);
                    if (row == null) return;
                    new AlertDialog.Builder(context).setTitle("撤销这台电脑？")
                            .setMessage("撤销后这台电脑必须重新配对才能操作手机。")
                            .setPositiveButton("撤销", (confirm, ignored) -> revoke(row.optString("pcId")))
                            .setNegativeButton("取消", null).show();
                }).setNegativeButton("关闭", null).show();
    }

    private static void showAudit(Context context) {
        JSONArray rows = BridgeServer.remoteAuditJson();
        StringBuilder text = new StringBuilder();
        if (rows.length() == 0) text.append("还没有远程请求。");
        for (int index = rows.length() - 1; index >= 0; index--) {
            JSONObject row = rows.optJSONObject(index);
            if (row == null) continue;
            String time = DateFormat.format("MM-dd HH:mm", row.optLong("at", 0)).toString();
            text.append(time).append("  ").append(label(row.optString("action", "?")))
                    .append(" · ").append(outcome(row.optString("outcome", "")))
                    .append('\n');
        }
        TextView view = new TextView(context);
        int padding = (int) (20 * context.getResources().getDisplayMetrics().density);
        view.setPadding(padding, padding, padding, padding);
        view.setTextIsSelectable(true);
        view.setText(text.toString());
        new AlertDialog.Builder(context).setTitle("最近的远程请求").setView(view)
                .setPositiveButton("关闭", null).show();
    }

    private static String label(String action) {
        switch (action) {
            case "phone.status": return "读取状态";
            case "phone.tree": return "读取界面";
            case "phone.screenshot": return "截图";
            case "phone.tap": return "点击";
            case "phone.swipe": return "滑动";
            case "phone.key": return "按键";
            case "phone.type": return "输入";
            case "phone.click": return "点文字";
            case "phone.launch": return "打开应用";
            case "withdraw": return "撤回确认框";
            default: return action;
        }
    }

    private static String outcome(String value) {
        switch (value) {
            case "allowed": return "已允许";
            case "denied": return "未允许";
            case "unknown": return "被拒绝（未知动作）";
            case "dismissed": return "已撤回";
            case "none": return "无需撤回";
            default: return value;
        }
    }
}
