package com.dha.harness;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Download an update APK (or take one the user picked) and hand it to the system
 * installer.
 *
 * <p>Two things make this different from a browser download:
 *
 * <ul>
 *   <li>the APK is written into the app cache and installed through a
 *       {@link PackageInstaller} session, so the shell never depends on the
 *       storage permission or a third-party file manager;
 *   <li>the package name is checked before the session is committed. A manifest
 *       is a remote document; if it points somewhere else, the user gets an
 *       error instead of a system installer asking to replace DHA with a
 *       different app.
 * </ul>
 *
 * <p>The signature is deliberately not checked here: Android refuses an update
 * signed with another key, and reproducing that check would only duplicate a
 * decision the platform already makes correctly.
 */
final class UpdateInstaller {

    interface Listener {
        void onProgress(String message);

        void onInstalled();

        void onError(String message);
    }

    private static final AtomicBoolean BUSY = new AtomicBoolean();
    private static volatile Listener listener;

    private UpdateInstaller() {
    }

    static boolean busy() {
        return BUSY.get();
    }

    /** Download {@code url} in the background and install it. */
    static void installFromUrl(Context context, String url, Listener sink) {
        if (BUSY.getAndSet(true)) {
            if (sink != null) sink.onError("已有一次安装在进行");
            return;
        }
        listener = sink;
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                Download fresh = download(app, url, sink);
                installFile(app, fresh.file);
            } catch (Throwable error) {
                fail(app, message(error));
            }
        }, "dha-update-install").start();
    }

    /** Install an APK the user picked with the document picker. */
    static void installFromUri(Context context, Uri uri, Listener sink) {
        if (BUSY.getAndSet(true)) {
            if (sink != null) sink.onError("已有一次安装在进行");
            return;
        }
        listener = sink;
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                File target = new File(updateDir(app), "DHA-picked.apk");
                try (InputStream in = app.getContentResolver().openInputStream(uri);
                     OutputStream out = new FileOutputStream(target)) {
                    if (in == null) throw new java.io.IOException("无法读取所选文件");
                    copy(in, out, -1, null);
                }
                installFile(app, target);
            } catch (Throwable error) {
                fail(app, message(error));
            }
        }, "dha-update-picked").start();
    }

    private static final class Download {
        final File file;
        final long size;

        Download(File file, long size) {
            this.file = file;
            this.size = size;
        }
    }

    private static Download download(Context context, String url, Listener sink) throws Exception {
        if (url == null || !url.startsWith("http")) throw new java.io.IOException("缺少更新地址");
        File target = new File(updateDir(context), "DHA-update.apk");
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(60000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "DHA/" + BuildInfo.APP_VERSION);
        int code = connection.getResponseCode();
        if (code != 200) throw new java.io.IOException("下载失败，HTTP " + code);
        long total = connection.getContentLengthLong();
        if (total > 0 && total < 1024 * 1024) throw new java.io.IOException("下载内容不是 APK（" + total + " 字节）");
        if (sink != null) sink.onProgress("开始下载 " + (total > 0 ? megabytes(total) : "更新包"));
        try (InputStream in = connection.getInputStream();
             OutputStream out = new FileOutputStream(target)) {
            copy(in, out, total, sink);
        } finally {
            connection.disconnect();
        }
        if (sink != null) sink.onProgress("下载完成，准备安装");
        return new Download(target, target.length());
    }

    private static void copy(InputStream in, OutputStream out, long total, Listener sink) throws Exception {
        byte[] buffer = new byte[64 * 1024];
        long written = 0;
        long lastReport = 0;
        int read;
        while ((read = in.read(buffer)) > 0) {
            out.write(buffer, 0, read);
            written += read;
            if (total > 0 && written - lastReport >= 4L * 1024 * 1024) {
                lastReport = written;
                if (sink != null) sink.onProgress("下载中 " + megabytes(written) + " / " + megabytes(total));
            }
        }
        out.flush();
    }

    private static void installFile(Context context, File apk) throws Exception {
        PackageManager pm = context.getPackageManager();
        PackageInfo info = pm.getPackageArchiveInfo(apk.getAbsolutePath(), 0);
        if (info == null) throw new java.io.IOException("这个文件不是可安装的 APK");
        if (!context.getPackageName().equals(info.packageName)) {
            throw new java.io.IOException("这个 APK 是 " + info.packageName + "，不是 DHA");
        }
        if (info.versionCode < App.appVersionCode()) {
            throw new java.io.IOException("这个 APK 版本是 " + info.versionName + "（" + info.versionCode + "），"
                    + "比已安装的 " + BuildInfo.APP_VERSION + " 还旧");
        }
        if (!pm.canRequestPackageInstalls()) {
            Intent allow = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.getPackageName()));
            allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(allow);
            throw new java.io.IOException("系统还没允许 DHA 安装应用。已打开设置，"
                    + "打开「允许安装未知应用」后再点一次下载并安装");
        }
        Uri uri = publish(context, apk);
        Intent view = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        context.startActivity(view);
        if (listener != null) listener.onProgress("已打开系统安装器，请在系统界面确认安装");
        App.log("update install: opened installer for " + info.versionName
                + " (" + info.versionCode + ")");
        BUSY.set(false);
    }

    /**
     * Publish the APK where the system installer can read it.
     *
     * <p>A silent {@link PackageInstaller} session was tried first, but ColorOS
     * answers it with status -1 and an empty message even when the unknown-source
     * permission is granted, so the UI route is the one that works everywhere:
     * copy into Downloads through MediaStore, then hand that content URI to the
     * installer. No storage permission is involved.
     */
    private static Uri publish(Context context, File apk) throws Exception {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return Uri.fromFile(apk);
        }
        android.content.ContentValues values = new android.content.ContentValues();
        values.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME,
                "DHA-" + BuildInfo.APP_VERSION + ".apk");
        values.put(android.provider.MediaStore.MediaColumns.MIME_TYPE,
                "application/vnd.android.package-archive");
        values.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH,
                android.os.Environment.DIRECTORY_DOWNLOADS + "/DHA");
        Uri uri = context.getContentResolver().insert(
                android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new java.io.IOException("无法写入下载目录，安装包没能交出去");
        try (InputStream in = new FileInputStream(apk);
             OutputStream out = context.getContentResolver().openOutputStream(uri)) {
            if (out == null) throw new java.io.IOException("无法写入下载目录，安装包没能交出去");
            copy(in, out, apk.length(), null);
        }
        return uri;
    }
    private static void fail(Context context, String message) {
        App.log("update install failed: " + message);
        if (listener != null) listener.onError(message);
        BUSY.set(false);
    }

    private static File updateDir(Context context) {
        File dir = new File(context.getCacheDir(), "updates");
        if (!dir.isDirectory() && !dir.mkdirs()) {
            dir = context.getCacheDir();
        }
        return dir;
    }

    private static String megabytes(long bytes) {
        return String.format(java.util.Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0));
    }

    private static String message(Throwable error) {
        String text = error.getMessage();
        if (text == null || text.trim().isEmpty()) text = error.getClass().getSimpleName();
        return text;
    }
}
