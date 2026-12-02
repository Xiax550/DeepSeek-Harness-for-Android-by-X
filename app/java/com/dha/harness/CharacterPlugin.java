package com.dha.harness;

import java.io.*;
import java.nio.file.Files;
import org.json.JSONObject;

/** Offline, first-party visual plugin. Core overlay interaction stays in the app. */
final class CharacterPlugin {
    private static final String PREF = "characterPluginPath";
    private static final String DECIDED = "characterPluginChosen";
    private static File root() { return new File(App.i().getFilesDir(), "character-plugins"); }
    private static File available() {
        return new File(App.i().bundledHome(), "opt/dsh/android/recommended/dha-floating-character");
    }
    static byte[] preview() throws IOException {
        return Files.readAllBytes(new File(available(), "reference/stand-front.png").toPath());
    }
    private static JSONObject manifest(File dir) throws Exception {
        JSONObject data = new JSONObject(new String(Files.readAllBytes(new File(dir, "manifest.json").toPath()),
                java.nio.charset.StandardCharsets.UTF_8));
        if (!"dha-floating-character".equals(data.optString("id")) || data.optInt("apiVersion") != 1)
            throw new IOException("角色插件不兼容");
        return data;
    }
    static synchronized File installed() {
        String path = App.i().prefs.getString(PREF, "");
        if (path.isEmpty()) return null;
        File dir = new File(root(), path);
        try {
            if (!dir.getCanonicalFile().getParentFile().equals(root().getCanonicalFile())) return null;
            if (!new File(dir, "manifest.json").isFile()) return null;
            return dir;
        } catch (IOException e) { return null; }
    }
    static synchronized void migrate() {
        if (App.i().prefs.getBoolean(DECIDED, false) || !available().isDirectory()) return;
        if (!new File(App.i().bundledHome(), "opt/dsh/android/ball-web/reference/model.js").isFile()) return;
        try { install(); } catch (Exception e) { App.log("character plugin migration: " + e); }
    }
    static synchronized JSONObject status() throws Exception {
        migrate();
        JSONObject data = new JSONObject();
        File current = installed();
        data.put("available", new File(available(), "manifest.json").isFile());
        data.put("installed", current != null);
        data.put("version", current == null ? "" : manifest(current).getString("version"));
        data.put("availableVersion", data.getBoolean("available") ? manifest(available()).getString("version") : "");
        data.put("ok", true);
        return data;
    }
    static synchronized void install() throws Exception {
        manifest(available());
        if (!root().isDirectory() && !root().mkdirs()) throw new IOException("无法创建插件目录");
        File stage = new File(root(), "character-" + java.util.UUID.randomUUID());
        try {
            copy(available(), stage);
            for (String file : new String[]{"model.js", "figure.js", "motion/clips.js", "skeleton/renderer.js", "stand-front.png", "sleep-front.png"}) {
                if (!new File(stage, "reference/" + file).isFile()) throw new IOException("角色插件资源不完整：" + file);
            }
            manifest(stage);
            if (!App.i().prefs.edit().putString(PREF, stage.getName()).putBoolean(DECIDED, true).commit())
                throw new IOException("无法保存插件安装状态");
        } catch (Exception e) { erase(stage); throw e; }
        cleanExcept(stage);
    }
    static synchronized void uninstall() throws IOException {
        if (!App.i().prefs.edit().remove(PREF).putBoolean(DECIDED, true).commit())
            throw new IOException("无法保存插件卸载状态");
        cleanExcept(null);
    }
    private static void copy(File from, File to) throws IOException {
        if (Files.isSymbolicLink(from.toPath())) throw new IOException("插件不允许符号链接");
        if (from.isDirectory()) {
            if (!to.mkdirs()) throw new IOException("无法创建角色目录");
            File[] children = from.listFiles();
            if (children == null) throw new IOException("无法读取角色目录");
            for (File child : children) copy(child, new File(to, child.getName()));
        } else {
            Files.copy(from.toPath(), to.toPath());
        }
    }
    private static void cleanExcept(File keep) {
        File[] children = root().listFiles();
        if (children != null) for (File child : children) if (!child.equals(keep)) erase(child);
    }
    private static void erase(File file) {
        if (!Files.isSymbolicLink(file.toPath()) && file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) for (File child : children) erase(child);
        }
        if (file.exists() && !file.delete()) App.log("character plugin cleanup failed: " + file.getName());
    }
}
