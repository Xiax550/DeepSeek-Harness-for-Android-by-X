package com.dha.harness;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.widget.TextView;
import java.lang.ref.WeakReference;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The only place a remote request can be approved. A pending request stays bound
 * to the peer that asked, so a withdrawal from that peer dismisses exactly this
 * dialog instead of leaving it on screen until the timeout.
 */
public final class RemoteApprovalUi {
    private static final long WAIT_SECONDS = 60L;
    private static WeakReference<Activity> foreground = new WeakReference<>(null);
    private static final AtomicBoolean busy = new AtomicBoolean();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final RemoteGrant grants = new RemoteGrant();
    private static volatile AlertDialog dialog;
    private static volatile String dialogRequest = "";
    private static volatile Pending pending;

    private RemoteApprovalUi() {}

    private static final class Pending {
        final String id;
        final String peer;
        final AtomicBoolean settled = new AtomicBoolean();
        final CountDownLatch finished = new CountDownLatch(1);
        Pending(String id, String peer) { this.id = id; this.peer = peer; }
        void settle() { if (settled.compareAndSet(false, true)) finished.countDown(); }
    }

    public static void resumed(Activity activity) { foreground = new WeakReference<>(activity); }

    public static void paused(Activity activity) {
        if (foreground.get() == activity) {
            foreground.clear();
            dismiss();
        }
    }

    public static void cancelPending() {
        Pending current = pending;
        if (current != null) {
            grants.revoke(current.peer);
            main.post(RemoteApprovalUi::dismiss);
            current.settle();
        }
    }

    /** The requesting peer gave up (task cancelled); close its dialog immediately. */
    public static boolean withdraw(String peer) {
        if (peer == null || peer.trim().isEmpty()) return false;
        String key = peer.trim();
        grants.revoke(key);
        Pending current = pending;
        if (current == null || !current.peer.equals(key)) return false;
        main.post(RemoteApprovalUi::dismiss);
        current.settle();
        return true;
    }

    public static boolean requestStatus(String peer) throws InterruptedException {
        return request(peer, "phone.status", "");
    }

    public static boolean request(String peer, String action, String detail) throws InterruptedException {
        if (!busy.compareAndSet(false, true)) return false;
        final String id;
        try {
            id = grants.request(peer, action, detail, SystemClock.elapsedRealtime());
        } catch (RuntimeException error) {
            busy.set(false);
            throw error;
        }
        final Pending job = new Pending(id, peer.trim());
        pending = job;
        final AtomicBoolean accepted = new AtomicBoolean();
        final String risk = grants.risk(id);
        final String note = grants.detail(id);
        main.post(() -> show(job, risk, note, accepted));
        try {
            if (!job.finished.await(WAIT_SECONDS, TimeUnit.SECONDS)) return false;
            return accepted.get()
                    && grants.consume(id, peer.trim(), action, SystemClock.elapsedRealtime());
        } finally {
            grants.withdraw(id);
            job.settle();
            main.post(() -> {
                if (dialog != null && id.equals(dialogRequest)) dismiss();
                if (pending == job) pending = null;
                busy.set(false);
            });
        }
    }

    private static void show(Pending job, String risk, String note, AtomicBoolean accepted) {
        Activity activity = foreground.get();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            job.settle();
            return;
        }
        boolean danger = RemoteGrant.RISK_DANGER.equals(risk);
        boolean write = RemoteGrant.RISK_WRITE.equals(risk) || danger;
        String title = danger ? "电脑请求高风险操作"
                : write ? "电脑请求操作这台手机" : "电脑请求读取手机状态";
        StringBuilder message = new StringBuilder();
        if (!note.isEmpty()) message.append(note).append('\n');
        message.append("请求方：").append(job.peer).append('\n');
        message.append(danger ? "此操作会直接改变手机当前界面。"
                : write ? "批准后电脑会替你点按或输入，仅这一次有效。"
                : "仅返回权限与界面状态，不点击、不输入。");
        message.append("\n同意后本次授权立即失效，不会长期生效。");
        try {
            AlertDialog created = new AlertDialog.Builder(activity)
                    .setTitle(title)
                    .setMessage(message)
                    .setPositiveButton(write ? "仅这一次，允许操作" : "仅允许这一次", (d, which) -> {
                        if (job.settled.get()) return;
                        accepted.set(grants.allow(job.id, SystemClock.elapsedRealtime()));
                    })
                    .setNegativeButton("拒绝", (d, which) -> {})
                    .create();
            created.setOnDismissListener(d -> {
                if (job.id.equals(dialogRequest)) { dialog = null; dialogRequest = ""; }
                job.settle();
            });
            dialog = created;
            dialogRequest = job.id;
            created.show();
            TextView messageView = created.findViewById(android.R.id.message);
            if (messageView != null) {
                messageView.setTextSize(13);
                messageView.setLineSpacing(dp(activity, 3), 1f);
            }
            created.getButton(AlertDialog.BUTTON_POSITIVE).setTextColor(activity.getResources()
                    .getColor(danger ? R.color.console_danger : R.color.console_accent));
            created.getButton(AlertDialog.BUTTON_POSITIVE).setFilterTouchesWhenObscured(true);
            created.getButton(AlertDialog.BUTTON_NEGATIVE).setFilterTouchesWhenObscured(true);
        } catch (RuntimeException error) {
            job.settle();
        }
    }

    private static float dp(Activity activity, int value) {
        return value * activity.getResources().getDisplayMetrics().density;
    }

    private static void dismiss() {
        AlertDialog current = dialog;
        dialog = null;
        dialogRequest = "";
        if (current != null) {
            try { current.dismiss(); } catch (RuntimeException ignored) {}
        }
    }
}
