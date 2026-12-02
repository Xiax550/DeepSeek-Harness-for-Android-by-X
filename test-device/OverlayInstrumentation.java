package com.dha.harness.overlaytest;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.webkit.WebView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Signed test APK only; this class is never packaged in the production app. */
public final class OverlayInstrumentation extends Instrumentation {
    private Class<?> serviceClass;
    private UiAutomation automation;
    private File output;
    private final JSONArray checks = new JSONArray();
    private final JSONArray frames = new JSONArray();
    private String failure;
    private boolean realIdle;
    private boolean installHot;
    private boolean expressionsOnly;
    private boolean memoryOnly;
    private boolean virtualOnly;
    private boolean characterOnly;
    private boolean remoteOnly;
    private boolean syncHttp;
    private boolean remoteWrite;
    private boolean pcBridge;
    private boolean pairingMode;
    private boolean pairingKeep;
    private boolean voiceOnly;
    private Activity foreground;
    private JSONObject standingPixels;

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        realIdle = arguments != null && "true".equals(arguments.getString("realIdle"));
        installHot = arguments != null && "true".equals(arguments.getString("installHot"));
        expressionsOnly = arguments != null && "true".equals(arguments.getString("expressionsOnly"));
        memoryOnly = arguments != null && "true".equals(arguments.getString("memoryOnly"));
        virtualOnly = arguments != null && "true".equals(arguments.getString("virtualOnly"));
        characterOnly = arguments != null && "true".equals(arguments.getString("characterOnly"));
        remoteOnly = arguments != null && "true".equals(arguments.getString("remoteOnly"));
        syncHttp = arguments != null && "true".equals(arguments.getString("syncHttp"));
        remoteWrite = arguments != null && "true".equals(arguments.getString("remoteWrite"));
        pcBridge = arguments != null && "true".equals(arguments.getString("pcBridge"));
        pairingMode = arguments != null && "true".equals(arguments.getString("pairing"));
        pairingKeep = arguments != null && "true".equals(arguments.getString("pairingKeep"));
        voiceOnly = arguments != null && "true".equals(arguments.getString("voice"));
        start();
    }

    private interface Action { void run() throws Exception; }
    private int remoteRequest(int port, String path, String header, String token) throws Exception {
        java.net.HttpURLConnection connection = (java.net.HttpURLConnection) new java.net.URL("http://127.0.0.1:" + port + path).openConnection();
        connection.setConnectTimeout(5000); connection.setReadTimeout(5000);
        connection.setRequestMethod("POST"); connection.setDoOutput(true);
        connection.setRequestProperty(header, token);
        byte[] bytes = "{\"peerId\":\"device-test\"}".getBytes(StandardCharsets.UTF_8);
        connection.setFixedLengthStreamingMode(bytes.length);
        try { connection.getOutputStream().write(bytes); return connection.getResponseCode(); }
        finally { connection.disconnect(); }
    }
    /** Real HTTP round trip to the DSH memory endpoint running inside the sandbox. */
    private void syncHttpChecks(Bundle result) {
        String error = null;
        try {
            startActivitySync(new Intent().setClassName("com.dha.harness", "com.dha.harness.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            Class<?> app = Class.forName("com.dha.harness.App", true, getTargetContext().getClassLoader());
            Class<?> bridge = Class.forName("com.dha.harness.BridgeServer", true, getTargetContext().getClassLoader());
            int port = (Integer) app.getMethod("port").invoke(app.getMethod("i").invoke(null));
            String token = (String) bridge.getMethod("token").invoke(null);
            String base = "http://127.0.0.1:" + port + "/dha-memory";
            java.util.function.Function<String, JSONObject> post = body -> null;
            JSONObject exported = null;
            for (int attempt = 0; attempt < 30 && exported == null; attempt++) {
                SystemClock.sleep(2000);
                JSONObject reply = memoryPost(base, token, "{\"action\":\"sync-export\",\"cursor\":0}");
                if (reply != null && reply.optBoolean("ok")) exported = reply;
                else if (reply != null && reply.has("error")) check(false, "memory endpoint responded: " + reply.optString("error"));
            }
            check(exported != null, "phone memory endpoint reachable over HTTP");
            if (exported == null) throw new IllegalStateException("memory endpoint unreachable");
            JSONObject exportedResult = exported.getJSONObject("result");
            long cursor = exportedResult.optLong("cursor", 0);
            String deviceId = exportedResult.optString("deviceId", "");
            check(deviceId.length() > 10, "HTTP export returns stable phone identity");
            String entity = "http-device-" + java.util.UUID.randomUUID();
            JSONObject imported = memoryPost(base, token, new JSONObject().put("action", "sync-import").put("origin", "device-http-test")
                .put("changes", new JSONArray().put(new JSONObject().put("entity_id", entity).put("operation", "upsert")
                    .put("record", new JSONObject().put("workspace", "/root/device-test").put("content", "设备 HTTP 同步").put("level", "user").put("updated_at", 5000)))).toString());
            check(imported != null && imported.optBoolean("ok"), "HTTP import accepted");
            check(imported != null && imported.optJSONObject("result").optInt("applied") == 1, "HTTP import applied one record");
            JSONObject again = memoryPost(base, token, new JSONObject().put("action", "sync-export").put("cursor", cursor).toString());
            check(again != null && again.optJSONObject("result").optJSONArray("changes").length() == 0, "HTTP import is not echoed back");
            JSONObject denied = memoryPost(base, "wrong-token", "{\"action\":\"sync-export\",\"cursor\":0}");
            check(denied == null, "HTTP memory endpoint rejects a wrong token");
        } catch (Throwable problem) { error = android.util.Log.getStackTraceString(problem); }
        finally {
            try {
                File directory = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts/dha2-sync-http"); directory.mkdirs();
                JSONObject report = new JSONObject().put("passed", error == null).put("device", android.os.Build.MODEL).put("checks", checks).put("error", error == null ? JSONObject.NULL : error);
                try (FileOutputStream file = new FileOutputStream(new File(directory, "evidence.json"))) { file.write(report.toString(2).getBytes(StandardCharsets.UTF_8)); }
            } catch (Exception e) { error = e.toString(); }
            result.putString("stream", error == null ? "Memory HTTP checks passed: " + checks.length() : error);
            finish(error == null ? Activity.RESULT_OK : Activity.RESULT_CANCELED, result);
        }
    }
    private JSONObject memoryPost(String url, String token, String body) {
        try {
            java.net.HttpURLConnection connection = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
            connection.setConnectTimeout(4000); connection.setReadTimeout(15000);
            connection.setRequestMethod("POST"); connection.setDoOutput(true);
            connection.setRequestProperty("content-type", "application/json");
            connection.setRequestProperty("x-dsh-token", token);
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(bytes.length);
            connection.getOutputStream().write(bytes);
            int code = connection.getResponseCode();
            if (code != 200) { connection.disconnect(); return null; }
            try (java.io.InputStream in = connection.getInputStream()) {
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buffer = new byte[4096]; int read;
                while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
                return new JSONObject(out.toString("UTF-8"));
            } finally { connection.disconnect(); }
        } catch (Exception failure) { return null; }
    }
    private void remoteSecurity(Bundle result) {
        android.content.SharedPreferences preferences = getTargetContext().getSharedPreferences("dha_remote_pairing", 0);
        String original = preferences.getString("token", null);
        String error = null;
        try {
            foreground = startActivitySync(new Intent().setClassName("com.dha.harness", "com.dha.harness.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            Class<?> bridge = Class.forName("com.dha.harness.BridgeServer", true, getTargetContext().getClassLoader());
            int port = (Integer) bridge.getMethod("port").invoke(null);
            String localToken = (String) bridge.getMethod("token").invoke(null);
            String temporary = java.util.UUID.randomUUID().toString() + java.util.UUID.randomUUID().toString();
            preferences.edit().putString("token", temporary).commit();
            Class<?> pairing = Class.forName("com.dha.harness.RemotePairing", true, getTargetContext().getClassLoader());
            check((Boolean) pairing.getMethod("accepts", String.class).invoke(null, temporary), "dedicated token accepted");
            check(!(Boolean) pairing.getMethod("accepts", String.class).invoke(null, "bad"), "invalid token rejected");
            check(remoteRequest(port, "/remote/status", "x-dha-remote-token", "bad") == 403, "remote invalid token HTTP denied");
            check(remoteRequest(port, "/remote/status", "x-dsh-token", localToken) == 403, "local credential cannot authorize remote route");
            check(remoteRequest(port, "/snapshot", "x-dha-remote-token", temporary) == 401, "remote credential cannot access old control routes");
            check(remoteRequest(port, "/remote/delete", "x-dha-remote-token", temporary) == 404, "unknown remote route denied");
            Class<?> approval = Class.forName("com.dha.harness.RemoteApprovalUi", true, getTargetContext().getClassLoader());
            Field dialogField = approval.getDeclaredField("dialog"); dialogField.setAccessible(true);
            for (int scenario = 0; scenario < 3; scenario++) {
                main(() -> approval.getMethod("resumed", Activity.class).invoke(null, foreground));
                java.util.concurrent.FutureTask<Integer> request = new java.util.concurrent.FutureTask<>(() -> remoteRequest(port, "/remote/status", "x-dha-remote-token", temporary));
                new Thread(request, "remote-device-test").start();
                android.app.AlertDialog shown = null;
                for (int retry = 0; retry < 40; retry++) {
                    AtomicReference<android.app.AlertDialog> found = new AtomicReference<>();
                    main(() -> found.set((android.app.AlertDialog) dialogField.get(null)));
                    shown = found.get(); if (shown != null) break; SystemClock.sleep(100);
                }
                check(shown != null, "approval dialog displayed scenario " + scenario);
                final android.app.AlertDialog current = shown;
                if (scenario == 2) main(() -> approval.getMethod("paused", Activity.class).invoke(null, foreground));
                else {
                    final int button = scenario == 0 ? android.app.AlertDialog.BUTTON_NEGATIVE : android.app.AlertDialog.BUTTON_POSITIVE;
                    main(() -> current.getButton(button).performClick());
                }
                int statusCode = request.get(6, TimeUnit.SECONDS);
                check(statusCode == (scenario == 1 ? 200 : 403), "approval outcome scenario " + scenario);
                SystemClock.sleep(100);
            }
            main(() -> approval.getMethod("resumed", Activity.class).invoke(null, foreground));
            preferences.edit().remove("token").commit();
            check(remoteRequest(port, "/remote/status", "x-dha-remote-token", temporary) == 403, "revoked credential immediately denied");
        } catch (Throwable problem) { error = android.util.Log.getStackTraceString(problem); }
        finally {
            if (original == null) preferences.edit().remove("token").commit(); else preferences.edit().putString("token", original).commit();
            try {
                File directory = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts/dha2-remote"); directory.mkdirs();
                JSONObject report = new JSONObject().put("passed", error == null).put("device", android.os.Build.MODEL).put("checks", checks).put("error", error == null ? JSONObject.NULL : error);
                try (FileOutputStream file = new FileOutputStream(new File(directory, "evidence.json"))) { file.write(report.toString(2).getBytes(StandardCharsets.UTF_8)); }
            } catch (Exception e) { error = e.toString(); }
            result.putString("stream", error == null ? "Remote device checks passed: " + checks.length() : error);
            finish(error == null ? Activity.RESULT_OK : Activity.RESULT_CANCELED, result);
        }
    }
    /**
     * Publishes the bridge port and a throw-away pair of credentials so a desktop
     * session can drive this phone through a real adb forward, then waits for the
     * desktop to drop a completion file. The credentials are removed afterwards.
     */
    private void pcBridgeChecks(Bundle result) {
        android.content.SharedPreferences preferences = getTargetContext().getSharedPreferences("dha_remote_pairing", 0);
        String original = preferences.getString("token", null);
        String error = null;
        try {
            foreground = startActivitySync(new Intent().setClassName("com.dha.harness", "com.dha.harness.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            Class<?> bridge = Class.forName("com.dha.harness.BridgeServer", true, getTargetContext().getClassLoader());
            int port = (Integer) bridge.getMethod("port").invoke(null);
            String local = (String) bridge.getMethod("token").invoke(null);
            Class<?> app = Class.forName("com.dha.harness.App", true, getTargetContext().getClassLoader());
            int memoryPort = (Integer) app.getMethod("port").invoke(app.getMethod("i").invoke(null));
            String remote = java.util.UUID.randomUUID().toString() + java.util.UUID.randomUUID().toString();
            preferences.edit().putString("token", remote).commit();
            File directory = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts"); directory.mkdirs();
            File done = new File(directory, "pc-bridge.done"); done.delete();
            Bundle announce = new Bundle();
            announce.putString("stream", "PORT=" + port + "\nMEMORY=" + memoryPort + "\nLOCAL=" + local + "\nREMOTE=" + remote + "\nREADY\n");
            sendStatus(0, announce);
            long until = SystemClock.elapsedRealtime() + 240000;
            while (SystemClock.elapsedRealtime() < until && !done.exists()) SystemClock.sleep(1000);
            check(done.exists(), "desktop session completed through the adb tunnel");
            if (done.exists()) {
                try (java.io.InputStream in = new java.io.FileInputStream(done)) {
                    java.io.ByteArrayOutputStream text = new java.io.ByteArrayOutputStream();
                    byte[] buffer = new byte[2048]; int read;
                    while ((read = in.read(buffer)) > 0) text.write(buffer, 0, read);
                    announce = new Bundle(); announce.putString("stream", "DESKTOP=" + text.toString("UTF-8").trim() + "\n");
                    sendStatus(0, announce);
                }
            }
        } catch (Throwable problem) { error = android.util.Log.getStackTraceString(problem); }
        finally {
            if (original == null) preferences.edit().remove("token").commit(); else preferences.edit().putString("token", original).commit();
            try {
                File directory = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts/dha2-pc-bridge"); directory.mkdirs();
                JSONObject report = new JSONObject().put("passed", error == null).put("device", android.os.Build.MODEL).put("checks", checks).put("error", error == null ? JSONObject.NULL : error);
                try (FileOutputStream file = new FileOutputStream(new File(directory, "evidence.json"))) { file.write(report.toString(2).getBytes(StandardCharsets.UTF_8)); }
            } catch (Exception e) { error = e.toString(); }
            result.putString("stream", error == null ? "PC bridge checks passed: " + checks.length() : error);
            finish(error == null ? Activity.RESULT_OK : Activity.RESULT_CANCELED, result);
        }
    }
    private static String tagged(String text, String key) {
        // Accept both one-value-per-line files and the PC printing all three on one
        // line: the value is whatever follows the key up to the next whitespace.
        java.util.regex.Matcher matcher = java.util.regex.Pattern
                .compile(java.util.regex.Pattern.quote(key) + "(\\S+)").matcher(text);
        return matcher.find() ? matcher.group(1) : null;
    }
    private static String readAll(File file) throws Exception {
        try (java.io.InputStream in = new java.io.FileInputStream(file)) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[4096]; int read;
            while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            return out.toString("UTF-8");
        }
    }
    /**
     * Exercises the real pairing handshake: the signed test opens the 120s
     * window, a desktop session pairs through the adb tunnel, and the phone
     * verifies the resulting per-phone token and that the old shared secret
     * no longer works.
     */
    private void pairingChecks(Bundle result) {
        android.content.SharedPreferences preferences = getTargetContext().getSharedPreferences("dha_remote_pairing", 0);
        String originalToken = preferences.getString("token", null);
        String originalState = preferences.getString("state", null);
        String error = null;
        try {
            foreground = startActivitySync(new Intent().setClassName("com.dha.harness", "com.dha.harness.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            Class<?> bridge = Class.forName("com.dha.harness.BridgeServer", true, getTargetContext().getClassLoader());
            Class<?> pairing = Class.forName("com.dha.harness.RemotePairing", true, getTargetContext().getClassLoader());
            int port = (Integer) bridge.getMethod("port").invoke(null);
            String localToken = (String) bridge.getMethod("token").invoke(null);
            String prePairToken = originalToken != null ? originalToken : localToken;
            preferences.edit().remove("token").remove("state").commit();
            pairing.getMethod("revokeAll").invoke(null);
            pairing.getMethod("openWindow").invoke(null);
            String code = (String) pairing.getMethod("currentCode").invoke(null);
            check(code != null && code.matches("\\d{6}"), "pairing window shows a six digit code");
            File directory = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts"); directory.mkdirs();
            File done = new File(directory, "pairing.done"); done.delete();
            Bundle announce = new Bundle();
            announce.putString("stream", "PORT=" + port + "\nCODE=" + code + "\nLOCAL=" + localToken + "\nREADY\n");
            sendStatus(0, announce);

            int[] wrong = new int[]{0};
            remoteCall(port, "/pair/hello", null,
                new JSONObject().put("code", code.equals("000000") ? "111111" : "000000")
                    .put("pcId", "device-test").put("pcPub", "AAAA"), wrong);
            check(wrong[0] == 403, "a wrong pairing code is refused: " + wrong[0]);

            long until = SystemClock.elapsedRealtime() + 180000;
            while (SystemClock.elapsedRealtime() < until && !done.exists()) SystemClock.sleep(500);
            check(done.exists(), "desktop completed the pairing handshake over adb");
            String desktop = done.exists() ? readAll(done) : "";
            announce = new Bundle(); announce.putString("stream", "DESKTOP=" + desktop + "\n"); sendStatus(0, announce);
            String pcId = tagged(desktop, "PCID=");
            String deviceId = tagged(desktop, "DEVICE=");
            String token = tagged(desktop, "TOKEN=");
            JSONObject status = (JSONObject) pairing.getMethod("statusJson").invoke(null);
            check(pcId != null && status.getString("deviceId").equals(deviceId), "both sides agree on the device identity");
            check(token != null && !token.isEmpty(), "desktop received a per-phone token");
            check((Boolean) pairing.getMethod("accepts", String.class).invoke(null, token), "the paired token is accepted by the phone");
            check(!(Boolean) pairing.getMethod("accepts", String.class).invoke(null, prePairToken), "the pre-pairing token no longer works");
            check(!status.getBoolean("windowOpen"), "the pairing window closes after use");
            JSONArray peers = status.getJSONArray("peers");
            boolean found = false;
            for (int index = 0; index < peers.length(); index++) found |= pcId.equals(peers.getJSONObject(index).optString("pcId"));
            check(found, "the phone lists the paired computer");
            int[] replay = new int[]{0};
            remoteCall(port, "/pair/hello", null,
                new JSONObject().put("code", code).put("pcId", "replay-test").put("pcPub", "AAAA"), replay);
            check(replay[0] == 403, "a used code cannot be replayed: " + replay[0]);
        } catch (Throwable problem) { error = android.util.Log.getStackTraceString(problem); }
        finally {
            if (!pairingKeep) {
                preferences.edit().remove("token").remove("state").commit();
                if (originalToken != null) preferences.edit().putString("token", originalToken).commit();
                if (originalState != null) preferences.edit().putString("state", originalState).commit();
            }
            try {
                File directory = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts/dha2-pairing"); directory.mkdirs();
                JSONObject report = new JSONObject().put("passed", error == null).put("device", android.os.Build.MODEL).put("checks", checks).put("error", error == null ? JSONObject.NULL : error);
                try (FileOutputStream file = new FileOutputStream(new File(directory, "evidence.json"))) { file.write(report.toString(2).getBytes(StandardCharsets.UTF_8)); }
            } catch (Exception e) { error = e.toString(); }
            result.putString("stream", error == null ? "Pairing device checks passed: " + checks.length() : error);
            finish(error == null ? Activity.RESULT_OK : Activity.RESULT_CANCELED, result);
        }
    }
    /**
     * Exercises the bundled offline speech path on the real device: the model
     * archive is unpacked, a real 16 kHz clip is decoded, and the transcript is
     * compared with the spoken phrase.
     */
    private void voiceChecks(Bundle result) {
        String error = null;
        String transcript = "";
        try {
            foreground = startActivitySync(new Intent().setClassName("com.dha.harness", "com.dha.harness.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            ClassLoader loader = getTargetContext().getClassLoader();
            Class<?> engineClass = Class.forName("com.dha.harness.VoskSpeechEngine", true, loader);
            Class<?> listenerClass = Class.forName("com.dha.harness.VoskSpeechEngine$Listener", true, loader);
            Object listener = java.lang.reflect.Proxy.newProxyInstance(loader, new Class<?>[]{listenerClass},
                (proxy, method, args) -> null);
            java.lang.reflect.Constructor<?> constructor = engineClass.getDeclaredConstructor(android.content.Context.class, listenerClass);
            constructor.setAccessible(true);
            Object engine = constructor.newInstance(getTargetContext(), listener);
            Method ensure = engineClass.getDeclaredMethod("ensureModel");
            ensure.setAccessible(true);
            File modelDir = (File) ensure.invoke(engine);
            check(modelDir != null && modelDir.isDirectory(), "bundled Vosk model extracted on device: " + (modelDir == null ? "null" : modelDir.getName()));
            File wav = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts/voice-test.wav");
            check(wav.isFile() && wav.length() > 20000, "test audio is on the device: " + (wav.isFile() ? wav.length() : 0) + " bytes");
            byte[] bytes = readBinary(wav);
            int offset = 12, dataStart = -1, dataLength = 0;
            while (offset + 8 <= bytes.length) {
                String id = new String(bytes, offset, 4, StandardCharsets.US_ASCII);
                int size = (bytes[offset + 4] & 0xff) | ((bytes[offset + 5] & 0xff) << 8) | ((bytes[offset + 6] & 0xff) << 16) | ((bytes[offset + 7] & 0xff) << 24);
                if (size < 0) break;
                if ("data".equals(id)) { dataStart = offset + 8; dataLength = Math.min(size, bytes.length - dataStart); break; }
                offset += 8 + size + (size & 1);
            }
            check(dataStart > 0 && dataLength > 20000, "test audio carries PCM data: " + dataLength + " bytes");
            Class<?> modelClass = Class.forName("org.vosk.Model", true, loader);
            Object model = modelClass.getConstructor(String.class).newInstance(modelDir.getAbsolutePath());
            try {
                Class<?> recognizerClass = Class.forName("org.vosk.Recognizer", true, loader);
                Object recognizer = recognizerClass.getConstructor(modelClass, float.class).newInstance(model, 16000.0f);
                try {
                    recognizerClass.getMethod("setWords", boolean.class).invoke(recognizer, true);
                    Method accept = recognizerClass.getMethod("acceptWaveForm", byte[].class, int.class);
                    int fed = 0;
                    while (fed < dataLength) {
                        int count = Math.min(3200, dataLength - fed);
                        byte[] chunk = new byte[count];
                        System.arraycopy(bytes, dataStart + fed, chunk, 0, count);
                        accept.invoke(recognizer, chunk, count);
                        fed += count;
                    }
                    String json = (String) recognizerClass.getMethod("getFinalResult").invoke(recognizer);
                    transcript = new JSONObject(json).optString("text", "");
                } finally { recognizerClass.getMethod("close").invoke(recognizer); }
            } finally { modelClass.getMethod("close").invoke(model); }
            check(transcript.length() > 0, "the bundled model produces a transcript: " + transcript);
            check(transcript.replace(" ", "").contains("微信"), "transcript matches the spoken phrase: " + transcript);
        } catch (Throwable problem) { error = android.util.Log.getStackTraceString(problem); }
        finally {
            try {
                File directory = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts/dha2-voice"); directory.mkdirs();
                JSONObject report = new JSONObject().put("passed", error == null).put("device", android.os.Build.MODEL)
                    .put("transcript", transcript).put("checks", checks).put("error", error == null ? JSONObject.NULL : error);
                try (FileOutputStream file = new FileOutputStream(new File(directory, "evidence.json"))) { file.write(report.toString(2).getBytes(StandardCharsets.UTF_8)); }
                try (FileOutputStream file = new FileOutputStream(new File(directory, "transcript.txt"))) { file.write(transcript.getBytes(StandardCharsets.UTF_8)); }
            } catch (Exception e) { error = e.toString(); }
            result.putString("stream", error == null ? "Voice device checks passed: " + checks.length() : error);
            finish(error == null ? Activity.RESULT_OK : Activity.RESULT_CANCELED, result);
        }
    }
    private static byte[] readBinary(File file) throws Exception {
        java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream();
        try (java.io.FileInputStream in = new java.io.FileInputStream(file)) {
            byte[] chunk = new byte[65536]; int read;
            while ((read = in.read(chunk)) > 0) buffer.write(chunk, 0, read);
        }
        return buffer.toByteArray();
    }
    private JSONObject remoteCall(int port, String path, String token, JSONObject body, int[] code) {
        java.net.HttpURLConnection connection = null;
        try {
            connection = (java.net.HttpURLConnection) new java.net.URL("http://127.0.0.1:" + port + path).openConnection();
            connection.setConnectTimeout(5000); connection.setReadTimeout(8000);
            connection.setRequestMethod("POST"); connection.setDoOutput(true);
            connection.setRequestProperty("content-type", "application/json");
            if (token != null) connection.setRequestProperty("x-dha-remote-token", token);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(bytes.length);
            connection.getOutputStream().write(bytes);
            code[0] = connection.getResponseCode();
            java.io.InputStream stream = code[0] == 200 ? connection.getInputStream() : connection.getErrorStream();
            if (stream == null) return null;
            try (java.io.InputStream in = stream) {
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buffer = new byte[8192]; int read;
                while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
                String text = out.toString("UTF-8");
                return text.isEmpty() ? null : new JSONObject(text);
            }
        } catch (Exception failure) {
            return null;
        } finally { if (connection != null) connection.disconnect(); }
    }
    private static final String REMOTE_PEER = "device-test";
    /**
     * Exercises the write path on the real device: risk whitelist, per-action
     * dialog, immediate withdrawal when the caller cancels, and the audit trail.
     */
    private void remoteWriteChecks(Bundle result) {
        android.content.SharedPreferences preferences = getTargetContext().getSharedPreferences("dha_remote_pairing", 0);
        String original = preferences.getString("token", null);
        String error = null;
        try {
            foreground = startActivitySync(new Intent().setClassName("com.dha.harness", "com.dha.harness.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            Class<?> bridge = Class.forName("com.dha.harness.BridgeServer", true, getTargetContext().getClassLoader());
            int port = (Integer) bridge.getMethod("port").invoke(null);
            String temporary = java.util.UUID.randomUUID().toString() + java.util.UUID.randomUUID().toString();
            preferences.edit().putString("token", temporary).commit();
            Class<?> approval = Class.forName("com.dha.harness.RemoteApprovalUi", true, getTargetContext().getClassLoader());
            Field dialogField = approval.getDeclaredField("dialog"); dialogField.setAccessible(true);
            main(() -> approval.getMethod("resumed", Activity.class).invoke(null, foreground));

            int[] code = new int[]{0};
            JSONObject unknown = remoteCall(port, "/remote/action", temporary,
                    new JSONObject().put("peerId", REMOTE_PEER).put("action", "phone.shell"), code);
            check(code[0] == 403 && unknown != null && unknown.has("error"), "unknown remote action refused before any dialog");

            // A read action: one dialog, no second gate.
            java.util.concurrent.FutureTask<Integer> readTask = new java.util.concurrent.FutureTask<>(() -> {
                int[] readCode = new int[]{0};
                remoteCall(port, "/remote/action", temporary,
                        new JSONObject().put("peerId", REMOTE_PEER).put("action", "phone.tree").put("params", new JSONObject().put("text", false)), readCode);
                return readCode[0];
            });
            new Thread(readTask, "remote-read").start();
            android.app.AlertDialog readDialog = awaitDialog(dialogField);
            check(readDialog != null, "read dialog displayed");
            check(dialogText(readDialog).contains("读取"), "read dialog says what it reads: " + dialogText(readDialog));
            main(() -> readDialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).performClick());
            check(readTask.get(8, TimeUnit.SECONDS) == 403, "refused read returns 403");

            // A write action: explicit approval executes it on the phone. The approval
            // UI only exists while the app is foreground, so the gesture stays inside
            // the app and is a short drag on the right edge.
            android.util.DisplayMetrics metrics = getTargetContext().getResources().getDisplayMetrics();
            int x = metrics.widthPixels - 10, y = metrics.heightPixels / 2;
            java.util.concurrent.FutureTask<Integer> tapTask = new java.util.concurrent.FutureTask<>(() -> {
                int[] tapCode = new int[]{0};
                remoteCall(port, "/remote/action", temporary, new JSONObject().put("peerId", REMOTE_PEER)
                        .put("action", "phone.swipe").put("params", new JSONObject()
                                .put("x1", x).put("y1", y).put("x2", x).put("y2", y + 40).put("ms", 100)), tapCode);
                return tapCode[0];
            });
            new Thread(tapTask, "remote-tap").start();
            android.app.AlertDialog tapDialog = awaitDialog(dialogField);
            check(tapDialog != null, "write dialog displayed");
            String title = dialogText(tapDialog);
            check(title.contains("操作"), "write dialog names the risk: " + title);
            check(title.contains("滑动"), "write dialog states the exact action: " + title);
            main(() -> tapDialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).performClick());
            check(tapTask.get(10, TimeUnit.SECONDS) == 200, "approved tap runs on the phone");

            // Withdrawal: the caller cancels, so the dialog must close by itself.
            java.util.concurrent.FutureTask<Integer> typeTask = new java.util.concurrent.FutureTask<>(() -> {
                int[] typeCode = new int[]{0};
                remoteCall(port, "/remote/action", temporary, new JSONObject().put("peerId", REMOTE_PEER)
                        .put("action", "phone.type").put("params", new JSONObject().put("text", "取消测试")), typeCode);
                return typeCode[0];
            });
            new Thread(typeTask, "remote-type").start();
            android.app.AlertDialog typeDialog = awaitDialog(dialogField);
            check(typeDialog != null, "cancel scenario dialog displayed");
            int[] withdrawCode = new int[]{0};
            JSONObject withdrawn = remoteCall(port, "/remote/withdraw", temporary,
                    new JSONObject().put("peerId", REMOTE_PEER), withdrawCode);
            check(withdrawCode[0] == 200 && withdrawn != null && withdrawn.optBoolean("ok"), "withdraw acknowledged");
            check(typeTask.get(6, TimeUnit.SECONDS) == 403, "withdrawn request is refused, not executed");
            SystemClock.sleep(400);
            AtomicReference<android.app.AlertDialog> lingering = new AtomicReference<>();
            main(() -> lingering.set((android.app.AlertDialog) dialogField.get(null)));
            check(lingering.get() == null, "withdrawn dialog is gone");

            // Audit keeps a short, read-only trail of every decision.
            int[] auditCode = new int[]{0};
            JSONObject audit = remoteCall(port, "/remote/audit", temporary, new JSONObject().put("peerId", REMOTE_PEER), auditCode);
            JSONArray items = audit == null ? null : audit.optJSONArray("items");
            check(auditCode[0] == 200 && items != null && items.length() >= 4, "audit trail records the requests");
            boolean sawWithdraw = false, sawDenied = false;
            for (int index = 0; index < items.length(); index++) {
                JSONObject row = items.optJSONObject(index);
                if (row == null) continue;
                if ("withdraw".equals(row.optString("action"))) sawWithdraw = true;
                if ("denied".equals(row.optString("outcome"))) sawDenied = true;
            }
            check(sawWithdraw, "audit records the withdrawal");
            check(sawDenied, "audit records the refusal");

            // Launching an app is the one danger action: the phone asks first, then
            // the requested app really comes to the front.
            java.util.concurrent.FutureTask<Integer> launchTask = new java.util.concurrent.FutureTask<>(() -> {
                int[] launchCode = new int[]{0};
                remoteCall(port, "/remote/action", temporary, new JSONObject().put("peerId", REMOTE_PEER)
                        .put("action", "phone.launch").put("params", new JSONObject().put("what", "com.android.settings")), launchCode);
                return launchCode[0];
            });
            new Thread(launchTask, "remote-launch").start();
            android.app.AlertDialog launchDialog = awaitDialog(dialogField);
            check(launchDialog != null, "launch dialog displayed");
            String launchText = dialogText(launchDialog);
            check(launchText.contains("打开应用"), "launch dialog says it opens an app: " + launchText);
            main(() -> launchDialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).performClick());
            check(launchTask.get(15, TimeUnit.SECONDS) == 200, "approved launch runs on the phone");
            // Whether the launched app really reached the foreground is asserted from the
            // PC side with `dumpsys activity activities` (see device-evidence/REPORT.md):
            // touching UiAutomation here makes Instrumentation.finish() race with an
            // unfinished accessibility connection and kills the run.

            preferences.edit().remove("token").commit();
            int[] revokedCode = new int[]{0};
            remoteCall(port, "/remote/action", temporary, new JSONObject().put("peerId", REMOTE_PEER)
                    .put("action", "phone.status"), revokedCode);
            check(revokedCode[0] == 403, "revoked credential cannot start an action");
        } catch (Throwable problem) { error = android.util.Log.getStackTraceString(problem); }
        finally {
            if (original == null) preferences.edit().remove("token").commit(); else preferences.edit().putString("token", original).commit();
            try {
                File directory = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts/dha2-remote-write"); directory.mkdirs();
                JSONObject report = new JSONObject().put("passed", error == null).put("device", android.os.Build.MODEL).put("checks", checks).put("error", error == null ? JSONObject.NULL : error);
                try (FileOutputStream file = new FileOutputStream(new File(directory, "evidence.json"))) { file.write(report.toString(2).getBytes(StandardCharsets.UTF_8)); }
            } catch (Exception e) { error = e.toString(); }
            SystemClock.sleep(600);
            result.putString("stream", error == null ? "Remote write checks passed: " + checks.length() : error);
            finish(error == null ? Activity.RESULT_OK : Activity.RESULT_CANCELED, result);
        }
    }
    private android.app.AlertDialog awaitDialog(Field dialogField) throws Exception {
        android.app.AlertDialog shown = null;
        for (int retry = 0; retry < 60; retry++) {
            AtomicReference<android.app.AlertDialog> found = new AtomicReference<>();
            main(() -> found.set((android.app.AlertDialog) dialogField.get(null)));
            shown = found.get();
            if (shown != null) return shown;
            SystemClock.sleep(100);
        }
        return null;
    }
    /** Every string the dialog shows, so the test reads the same words a person does. */
    private String dialogText(android.app.AlertDialog dialog) {
        StringBuilder text = new StringBuilder();
        collectText(dialog.getWindow() == null ? null : dialog.getWindow().getDecorView(), text);
        return text.toString();
    }
    private void collectText(android.view.View view, StringBuilder text) {
        if (view == null) return;
        if (view instanceof android.widget.TextView) {
            CharSequence value = ((android.widget.TextView) view).getText();
            if (value != null) text.append(value).append('\n');
        }
        if (view instanceof android.view.ViewGroup) {
            android.view.ViewGroup group = (android.view.ViewGroup) view;
            for (int index = 0; index < group.getChildCount(); index++) collectText(group.getChildAt(index), text);
        }
    }
    /**
     * The package the window manager resumed, read through the shell permission the
     * test instrumentation holds: an overlay ball means the accessibility active
     * root is not a reliable answer for "which app is in front".
     */
    private String resumedPackage() {
        try {
            android.os.ParcelFileDescriptor descriptor = getUiAutomation().executeShellCommand("dumpsys activity activities");
            java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
            try (java.io.FileInputStream in = new java.io.FileInputStream(descriptor.getFileDescriptor())) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = in.read(buffer)) > 0) bytes.write(buffer, 0, read);
            } finally {
                descriptor.close();
            }
            String text = bytes.toString("UTF-8");
            java.util.regex.Matcher matcher = java.util.regex.Pattern
                    .compile("(?:topResumedActivity|mResumedActivity|ResumedActivity)[^\\n]*?u0 ([A-Za-z0-9._]+)/")
                    .matcher(text);
            return matcher.find() ? matcher.group(1) : "";
        } catch (Exception ignored) {
            return "";
        }
    }
    private Object characterCall(String name) throws Exception {
        Class<?> type = Class.forName("com.dha.harness.CharacterPlugin", true, getTargetContext().getClassLoader());
        Method method = type.getDeclaredMethod(name); method.setAccessible(true);
        return method.invoke(null);
    }
    private void awaitCharacter(boolean expected) throws Exception {
        call("reload", new Class<?>[]{android.content.Context.class}, getTargetContext());
        long until = SystemClock.elapsedRealtime() + 20000;
        boolean matches = false;
        String last = "";
        while (SystemClock.elapsedRealtime() < until) {
            SystemClock.sleep(300);
            try {
                JSONObject state = js("return {ready:typeof ComposerUI==='object',figure:document.getElementById('bar').classList.contains('figure-ready'),factory:!!window.ReferenceCharacter,url:location.href,policy:!!window.DHA_GESTURE_POLICY};");
                last = state.toString();
                matches = state.optBoolean("ready") && state.optBoolean("figure") == expected && state.optBoolean("factory") == expected;
                if (matches) break;
            } catch (Exception ignored) { last = ignored.toString(); }
        }
        check(matches, (expected ? "installed plugin renders actual character" : "uninstalled plugin uses core fallback without old art") + (matches ? "" : ": " + last));
    }
    private void characterLifecycle() throws Exception {
        JSONObject original = (JSONObject) characterCall("status");
        boolean installed = original.getBoolean("installed");
        check(original.getBoolean("available"), "offline character plugin available");
        try {
            characterCall("install"); awaitCharacter(true);
            capture("plugin-installed", SystemClock.elapsedRealtime());
            characterCall("uninstall"); awaitCharacter(false);
            check(!((JSONObject) characterCall("status")).getBoolean("installed"), "uninstall stays uninstalled after migration/status check");
            JSONObject fallback = js("var c=document.getElementById('whale'),a=c.getContext('2d').getImageData(0,0,c.width,c.height).data,n=0;for(var i=3;i<a.length;i+=4)if(a[i])n++;ComposerUI.open();return {pixels:n,open:document.getElementById('bar').classList.contains('full')};");
            check(fallback.optInt("pixels") > 100, "fallback entry has visible pixels");
            check(js("var i=document.getElementById('builtinPortrait');return {ready:i&&i.complete&&i.naturalWidth===256};").optBoolean("ready"), "built-in upper-body portrait loads without optional plugin");
            check(fallback.optBoolean("open"), "core input opens without character plugin");
            capture("plugin-uninstalled", SystemClock.elapsedRealtime());
            characterCall("install"); awaitCharacter(true);
            check(((JSONObject) characterCall("status")).getBoolean("installed"), "reinstall persists installed state");
            File root = new File(getTargetContext().getFilesDir(), "character-plugins");
            check(root.listFiles() != null && root.listFiles().length == 1, "no stale installed plugin versions remain");
            capture("plugin-reinstalled", SystemClock.elapsedRealtime());
        } finally {
            if (installed) characterCall("install"); else characterCall("uninstall");
            awaitCharacter(installed);
        }
    }
    private Object displayCall(String name, Class<?>[] types, Object... args) throws Exception {
        Class<?> type = Class.forName("com.dha.harness.VirtualDisplayController", true, getTargetContext().getClassLoader());
        Method method = type.getDeclaredMethod(name, types); method.setAccessible(true);
        return method.invoke(null, args);
    }
    private long displayFrames() throws Exception {
        Class<?> type = Class.forName("com.dha.harness.VirtualDisplayController", true, getTargetContext().getClassLoader());
        Field field = type.getDeclaredField("active"); field.setAccessible(true);
        Object display = field.get(null);
        Field drained = display.getClass().getDeclaredField("drained"); drained.setAccessible(true);
        return ((java.util.concurrent.atomic.AtomicLong) drained.get(display)).get();
    }

    private void virtualLifetime(Bundle result) {
        boolean originalEnabled = false, captured = false;
        File directory = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts/run-virtual-lifetime-20261109");
        directory.mkdirs();
        String error = null;
        try {
            startActivitySync(new Intent().setClassName("com.dha.harness", "com.dha.harness.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            originalEnabled = (Boolean) displayCall("enabled", new Class<?>[0]); captured = true;
            displayCall("taskStart", new Class<?>[]{String.class}, "device-test:turn:1");
            int id = (Integer) displayCall("setEnabled", new Class<?>[]{android.content.Context.class, boolean.class}, getTargetContext(), true);
            check(id > 0, "real virtual display created");
            android.hardware.display.DisplayManager dm = (android.hardware.display.DisplayManager) getTargetContext().getSystemService(android.content.Context.DISPLAY_SERVICE);
            android.graphics.Point main = new android.graphics.Point(), secondary = new android.graphics.Point();
            dm.getDisplay(0).getRealSize(main); dm.getDisplay(id).getRealSize(secondary);
            check(main.equals(secondary), "virtual resolution matches physical display: " + main);
            displayCall("launchApp", new Class<?>[]{android.content.Context.class, String.class}, getTargetContext(), "com.android.settings");
            SystemClock.sleep(1000);
            long firstFrames = displayFrames();
            check(firstFrames > 2, "virtual surface drains frames beyond its two-image queue");
            displayCall("injectKey", new Class<?>[]{int.class, String.class}, id, "KEYCODE_BACK");
            displayCall("launchApp", new Class<?>[]{android.content.Context.class, String.class}, getTargetContext(), "com.android.settings");
            SystemClock.sleep(1000);
            check(displayFrames() > firstFrames, "virtual surface continues rendering after subsequent operations");
            for (int i = 0; i < 4; i++) {
                displayCall("setEnabled", new Class<?>[]{android.content.Context.class, boolean.class}, getTargetContext(), true);
                displayCall("ensureIfEnabled", new Class<?>[]{android.content.Context.class}, getTargetContext());
                displayCall("releaseIfIdle", new Class<?>[0]);
                SystemClock.sleep(1600);
                check((Integer) displayCall("displayId", new Class<?>[0]) == id && dm.getDisplay(id) != null,
                    "running task retains same real display through repeated enable/action " + i);
            }
            displayCall("taskStart", new Class<?>[]{String.class}, "device-test:turn:2");
            displayCall("taskEnd", new Class<?>[]{String.class}, "device-test:turn:1");
            displayCall("taskEnd", new Class<?>[]{String.class}, "device-test:turn:1");
            SystemClock.sleep(1800);
            check((Integer) displayCall("displayId", new Class<?>[0]) == id, "late duplicate end cannot close newer turn");
            displayCall("taskEnd", new Class<?>[]{String.class}, "device-test:turn:2");
            SystemClock.sleep(250);
            displayCall("taskStart", new Class<?>[]{String.class}, "device-test:turn:3");
            SystemClock.sleep(1800);
            check((Integer) displayCall("displayId", new Class<?>[0]) == id, "adjacent task handoff retains display");
            displayCall("taskStart", new Class<?>[]{String.class}, "device-other:turn:1");
            displayCall("taskEnd", new Class<?>[]{String.class}, "device-test:turn:3");
            SystemClock.sleep(1800);
            check((Integer) displayCall("displayId", new Class<?>[0]) == id, "parallel task keeps display alive");
            displayCall("taskEnd", new Class<?>[]{String.class}, "device-other:turn:1");
            SystemClock.sleep(2200);
            check((Integer) displayCall("displayId", new Class<?>[0]) == 0 && dm.getDisplay(id) == null,
                "final task completion removes real display");
            displayCall("taskStart", new Class<?>[]{String.class}, "device-test:turn:4");
            int next = (Integer) displayCall("ensureIfEnabled", new Class<?>[]{android.content.Context.class}, getTargetContext());
            check(next > 0 && next != id, "next task creates fresh display");
            displayCall("taskEnd", new Class<?>[]{String.class}, "device-test:turn:4");
            SystemClock.sleep(2200);
            check((Integer) displayCall("displayId", new Class<?>[0]) == 0, "fresh task also releases only after completion");
        } catch (Throwable problem) { error = android.util.Log.getStackTraceString(problem); }
        finally {
            try {
                for (String lease : new String[]{"device-test:turn:1", "device-test:turn:2", "device-test:turn:3", "device-test:turn:4", "device-other:turn:1"})
                    displayCall("taskEnd", new Class<?>[]{String.class}, lease);
                if (captured && !originalEnabled) displayCall("setEnabled", new Class<?>[]{android.content.Context.class, boolean.class}, getTargetContext(), false);
                JSONObject report = new JSONObject().put("passed", error == null).put("checks", checks)
                    .put("error", error == null ? JSONObject.NULL : error).put("device", android.os.Build.MODEL);
                try (FileOutputStream file = new FileOutputStream(new File(directory, "evidence.json"))) {
                    file.write(report.toString(2).getBytes(StandardCharsets.UTF_8));
                }
            } catch (Throwable cleanup) { error = cleanup.toString(); }
            result.putString("stream", error == null ? "Virtual display verification passed\n" : error);
            finish(error == null ? Activity.RESULT_OK : Activity.RESULT_CANCELED, result);
        }
    }
    private void main(Action action) throws Exception {
        AtomicReference<Exception> error = new AtomicReference<>();
        runOnMainSync(() -> { try { action.run(); } catch (Exception e) { error.set(e); } });
        if (error.get() != null) throw error.get();
    }

    private Object service() throws Exception {
        Field field = serviceClass.getDeclaredField("live"); field.setAccessible(true);
        Object instance = field.get(null);
        if (instance == null) throw new IllegalStateException("Floating service not ready");
        return instance;
    }

    private WebView web() throws Exception {
        Field field = serviceClass.getDeclaredField("bar"); field.setAccessible(true);
        WebView value = (WebView) field.get(service());
        if (value == null) throw new IllegalStateException("Floating WebView not ready");
        return value;
    }

    private void call(String name, Class<?>[] types, Object... args) throws Exception {
        main(() -> {
            Method method = serviceClass.getDeclaredMethod(name, types); method.setAccessible(true);
            method.invoke(service(), args);
        });
    }

    private JSONObject js(String body) throws Exception {
        AtomicReference<String> result = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);
        main(() -> web().evaluateJavascript("(function(){" + body + "})()", value -> { result.set(value); done.countDown(); }));
        if (!done.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("WebView callback timed out");
        return new JSONObject(result.get());
    }

    private void check(boolean value, String label) throws Exception {
        if (!value) throw new AssertionError(label);
        checks.put(label);
        Bundle status = new Bundle(); status.putString("stream", "PASS " + label + "\n"); sendStatus(0, status);
    }

    private JSONObject capture(String name, long started) throws Exception {
        Bitmap bitmap = automation.takeScreenshot();
        if (bitmap == null) throw new IllegalStateException("Device screenshot unavailable");
        try (FileOutputStream stream = new FileOutputStream(new File(output, name + ".png"))) {
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream);
        } finally { bitmap.recycle(); }
        JSONObject state = js("return {rest:BallUI.restInfo(),face:BallUI.characterInfo(),rect:BallUI.rect()};");
        if (name.equals("standing-new-reference") || name.equals("gesture-stretch")
                || name.equals("wake-06500") || name.equals("wake-06800") || name.equals("wake-07300")) {
            JSONObject pixels = js("var c=document.createElement('canvas');c.width=c.height=768;var ctx=c.getContext('2d');"
                + "document.querySelectorAll('#figureRoot canvas').forEach(function(a){ctx.globalAlpha=Number(a.style.opacity||1);ctx.drawImage(a,0,0);});"
                + "var p=ctx.getImageData(0,0,768,768).data,top=768,bottom=-1;"
                + "for(var y=0;y<768;y++)for(var x=0;x<768;x++){if(p[(y*768+x)*4+3]<=128)continue;"
                + "bottom=Math.max(bottom,y);if(x>=238&&x<530)top=Math.min(top,y);}"
                + "return {height:bottom+1-top,bottom:bottom};");
            state.put("pixels", pixels);
            if (name.equals("standing-new-reference")) standingPixels = pixels;
            else {
                check(standingPixels != null && Math.abs(pixels.optInt("height") - standingPixels.optInt("height")) <= 10,
                    "native animation height matches standing: " + name);
                check(Math.abs(pixels.optInt("bottom") - standingPixels.optInt("bottom")) <= 8,
                    "native animation ground matches standing: " + name);
            }
        }
        state.put("name", name); state.put("elapsedMs", SystemClock.elapsedRealtime() - started);
        frames.put(state);
        return state;
    }

    private void status(String phase, String text) throws Exception {
        call("applyState", new Class<?>[]{String.class, String.class}, phase, text);
        SystemClock.sleep(750);
    }

    private JSONObject surface(String selector) throws Exception {
        return js("var el=document.querySelector(" + JSONObject.quote(selector) + ");var s=getComputedStyle(el);"
            + "return {background:s.backgroundColor,shadow:s.boxShadow,border:s.outlineColor,"
            + "text:el.textContent,tail:getComputedStyle(el,'::after').display,"
            + "inside:el.getBoundingClientRect().top>=0&&el.getBoundingClientRect().bottom<=innerHeight};");
    }

    private void tapDoll() throws Exception {
        tapDoll(.1);
    }

    private void tapDoll(double random) throws Exception {
        js("window.__wakeRandom=Math.random;Math.random=function(){return " + random + ";};return {};");
        try { tapDollInput(); }
        finally { js("Math.random=window.__wakeRandom;delete window.__wakeRandom;return {};"); }
    }

    private void tapDollInput() throws Exception {
        int[] point = new int[2];
        main(() -> { WebView view = web(); view.getLocationOnScreen(point); point[0] += view.getWidth()/2; point[1] += view.getHeight()/2; });
        long now = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, point[0], point[1], 0);
        MotionEvent up = MotionEvent.obtain(now, now + 60, MotionEvent.ACTION_UP, point[0], point[1], 0);
        try {
            if (!automation.injectInputEvent(down, true) || !automation.injectInputEvent(up, true)) {
                throw new IllegalStateException("Native doll tap rejected");
            }
        } finally { down.recycle(); up.recycle(); }
    }

    private void allExpressions() throws Exception {
        call("collapse", new Class<?>[0]); status("idle", "");
        main(() -> foreground.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON));
        for (String expression : new String[]{"happy", "surprised", "curious", "pout", "sleepy"}) {
            boolean started = false;
            long deadline = SystemClock.elapsedRealtime() + 10000;
            while (!started && SystemClock.elapsedRealtime() < deadline) {
                started = js("return {started:BallUI.react('nod'," + JSONObject.quote(expression) + ")};").optBoolean("started");
                if (!started) SystemClock.sleep(200);
            }
            check(started, "live reaction starts: " + expression);
            SystemClock.sleep(450);
            JSONObject face = js("return BallUI.characterInfo();");
            if ("blink".equals(face.optString("expression"))) {
                SystemClock.sleep(250); face = js("return BallUI.characterInfo();");
            }
            check(expression.equals(face.optString("expression")), "live reaction face: " + expression);
            capture("live-" + expression, SystemClock.elapsedRealtime());
            SystemClock.sleep(2600);
        }
        // Exercise the installed renderer in the actual overlay WebView. Pause only
        // its scheduler, then resume the original renderer after disposing the probe.
        js("dispatchEvent(new Event('pagehide'));window.__faceProbe=null;window.__faceError='';"
            + "SkeletalCharacter.create(new URL('./reference/',location.href)).then(function(r){window.__faceProbe=r;}).catch(function(e){window.__faceError=String(e);});return {};");
        try {
            long deadline = SystemClock.elapsedRealtime() + 30000;
            while (SystemClock.elapsedRealtime() < deadline && !js("return {ready:!!window.__faceProbe};").optBoolean("ready")) SystemClock.sleep(200);
            check(js("return {ready:!!window.__faceProbe,error:window.__faceError};").optBoolean("ready"), "installed expression probe ready");
            for (String pose : new String[]{"stand-front", "sit-front", "sleep-front"}) {
                String previous = "neutral";
                for (String expression : new String[]{"neutral", "happy", "surprised", "curious", "pout", "sleepy", "blink"}) {
                    for (double mix : new double[]{0, .25, .5, .75, 1}) {
                        js("window.__faceProbe.draw(document.querySelector('#figureRoot'),null,{t:0,sit:"
                            + (!"stand-front".equals(pose) ? "1" : "0") + ",sleep:"
                            + ("sleep-front".equals(pose) ? "1" : "0") + ",expression:" + JSONObject.quote(expression)
                            + ",previousExpression:" + JSONObject.quote(previous) + ",expressionMix:" + mix + "});return {};");
                        SystemClock.sleep(70);
                    }
                    JSONObject pixels = js("var c=document.createElement('canvas');c.width=c.height=768;var ctx=c.getContext('2d');"
                        + "document.querySelectorAll('#figureRoot canvas').forEach(function(s){if(getComputedStyle(s).display!=='none'&&s.style.opacity!=='0')ctx.drawImage(s,0,0);});"
                        + "var p=ctx.getImageData(0,0,768,768).data,n=0;for(var i=3;i<p.length;i+=4)if(p[i]>100)n++;"
                        + "return {visible:n,png:c.toDataURL('image/png')};");
                    check(pixels.optInt("visible") > 10000, "device rendered " + pose + "/" + expression);
                    try (FileOutputStream file = new FileOutputStream(new File(output, "face-" + pose + "-" + expression + ".png"))) {
                        file.write(android.util.Base64.decode(pixels.getString("png").split(",", 2)[1], android.util.Base64.DEFAULT));
                    }
                    capture("screen-" + pose + "-" + expression, SystemClock.elapsedRealtime());
                    previous = expression;
                }
            }
        } finally {
            js("if(window.__faceProbe)window.__faceProbe.dispose();delete window.__faceProbe;dispatchEvent(new Event('pageshow'));return {};");
        }
        SystemClock.sleep(700);
        check(js("return BallUI.characterInfo();").optBoolean("skeletal"), "original live renderer restored");
        capture("expressions-restored", SystemClock.elapsedRealtime());
    }

    private void naturalIdle() throws Exception {
        call("collapse", new Class<?>[0]); status("idle", "");
        main(() -> foreground.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON));
        call("recordInteraction", new Class<?>[0]);
        long started = SystemClock.elapsedRealtime();
        Bundle progress = new Bundle(); progress.putString("stream", "Starting real 7/10-minute idle wait; no timer manipulation\n");
        sendStatus(0, progress);
        for (int ms : new int[]{1000, 410000, 420600, 421200, 422600, 599000, 600600, 604000, 606200,
                608800, 610200, 612000, 614000}) {
            SystemClock.sleep(Math.max(0, started + ms - SystemClock.elapsedRealtime()));
            capture("real-idle-" + ms, started);
            JSONObject state = js("return {rest:BallUI.restInfo(),face:BallUI.characterInfo()};");
            int stage = state.getJSONObject("rest").optInt("stage");
            if (ms == 410000) check(stage == 0, "real idle remains standing before seven minutes");
            if (ms == 420600) {
                check(stage == 1, "real seven-minute boundary enters sitting");
                check("sit".equals(state.getJSONObject("face").getJSONObject("wholeBodyMotion").optString("clip")),
                    "real idle sit uses whole-body drawings");
            }
            if (ms == 600600) check(stage == 2, "real ten-minute boundary enters drowsiness");
            if (ms == 606200) check(state.getJSONObject("rest").optBoolean("yawning")
                && state.getJSONObject("rest").optDouble("sleep") == 0,
                "real idle shows seated yawn before lying down");
            if (ms == 610200) {
                check(stage == 3, "real sleep boundary follows drowsiness");
                check("lie".equals(state.getJSONObject("face").getJSONObject("wholeBodyMotion").optString("clip")),
                    "real idle lie uses supported full-body drawings");
            }
            if (ms == 614000) check(stage == 3 && state.getJSONObject("rest").optDouble("sleep") == 1,
                "real idle finishes at original sleeping reference");
        }
        tapDoll();
        long startedWake = SystemClock.elapsedRealtime();
        for (int ms : new int[]{800, 1800, 4200, 6500, 8500, 11500, 13000, 16000}) {
            SystemClock.sleep(Math.max(0, startedWake + ms - SystemClock.elapsedRealtime()));
            capture("real-wake-" + ms, startedWake);
        }
        check(js("return BallUI.restInfo();").optDouble("amount") == 0, "natural sleep wakes and returns standing");
    }

    private void interruptedMotion() throws Exception {
        call("collapse", new Class<?>[0]); status("idle", "");
        call("setIdleStage", new Class<?>[]{int.class}, 1); SystemClock.sleep(1800);
        call("setIdleStage", new Class<?>[]{int.class}, 2); SystemClock.sleep(8000);
        call("setIdleStage", new Class<?>[]{int.class}, 3); SystemClock.sleep(2000);
        capture("interrupted-partial-lie-before", SystemClock.elapsedRealtime());
        check("lie".equals(js("return BallUI.characterInfo();").getJSONObject("wholeBodyMotion").optString("clip")),
            "native partial lie is a complete supported body");
        status("think", "\u6b63\u5728\u5904\u7406");
        check("lie".equals(js("return BallUI.characterInfo();").getJSONObject("wholeBodyMotion").optString("clip")),
            "native task keeps current partial-prone drawing");
        capture("interrupted-partial-lie-recover", SystemClock.elapsedRealtime());
        SystemClock.sleep(1400);
        check("sit".equals(js("return BallUI.characterInfo();").getJSONObject("wholeBodyMotion").optString("clip")),
            "native task partial-prone recovery lifts before standing");
        capture("interrupted-partial-lie-standing", SystemClock.elapsedRealtime());
        SystemClock.sleep(2000);
        check(js("return BallUI.restInfo();").optDouble("amount") == 0, "native partial-prone task recovery finishes standing");
        status("idle", "");
        call("setIdleStage", new Class<?>[]{int.class}, 3); SystemClock.sleep(12000);
        tapDoll(); SystemClock.sleep(3600);
        call("collapse", new Class<?>[0]);
        SystemClock.sleep(250);
        check(js("var r=document.getElementById('whale').getBoundingClientRect();return {inside:r.top>=0&&r.left>=0&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1};").optBoolean("inside"),
            "native rising character remains completely visible after input collapse");
        check("wake".equals(js("return BallUI.characterInfo();").getJSONObject("wholeBodyMotion").optString("clip")),
            "native rise is active before task interruption");
        capture("interrupted-wake-before", SystemClock.elapsedRealtime());
        status("think", "\u6b63\u5728\u5904\u7406");
        check("wake".equals(js("return BallUI.characterInfo();").getJSONObject("wholeBodyMotion").optString("clip")),
            "native task continues same complete wake clip");
        capture("interrupted-wake-after", SystemClock.elapsedRealtime());
        SystemClock.sleep(4500);
        check(js("return BallUI.restInfo();").optDouble("amount") == 0, "native interrupted rise settles standing");
        status("idle", "");
        check(js("return {started:BallUI.react('stretch','sleepy')};").optBoolean("started"), "native stretch starts before interruption");
        SystemClock.sleep(900); status("think", "\u6b63\u5728\u5904\u7406");
        check("stretch".equals(js("return BallUI.characterInfo();").getJSONObject("wholeBodyMotion").optString("clip")),
            "native interrupted stretch lowers hands through full-body frames");
        capture("interrupted-stretch-return", SystemClock.elapsedRealtime());
        SystemClock.sleep(2200);
        check(js("return BallUI.characterInfo();").isNull("wholeBodyMotion"), "native interrupted stretch returns without frozen pose");
        status("idle", "");
    }

    @Override public void onStart() {
        int code = Activity.RESULT_CANCELED;
        Bundle result = new Bundle();
        if (remoteOnly) { remoteSecurity(result); return; }
        if (syncHttp) { syncHttpChecks(result); return; }
        if (remoteWrite) { remoteWriteChecks(result); return; }
        if (pcBridge) { pcBridgeChecks(result); return; }
        if (pairingMode) { pairingChecks(result); return; }
        if (voiceOnly) { voiceChecks(result); return; }
        if (virtualOnly) { virtualLifetime(result); return; }
        if (memoryOnly) {
            try {
                startActivitySync(new Intent().setClassName("com.dha.harness", "com.dha.harness.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                Class<?> proot = Class.forName("com.dha.harness.Proot", true, getTargetContext().getClassLoader());
                Object executed = proot.getMethod("exec", android.content.Context.class, java.util.List.class, String.class, long.class)
                    .invoke(null, getTargetContext(), java.util.Collections.emptyList(),
                        "node /sdcard/Android/data/com.dha.harness/files/test-artifacts/run-memory-native-20261108/check.mjs", 60000L);
                int exit = executed.getClass().getField("exitCode").getInt(executed);
                String stdout = (String) executed.getClass().getField("stdout").get(executed);
                String stderr = (String) executed.getClass().getField("stderr").get(executed);
                File directory = new File(getTargetContext().getExternalFilesDir(null), "test-artifacts/run-memory-native-20261108");
                try (FileOutputStream file = new FileOutputStream(new File(directory, "result.txt"))) {
                    file.write(("exit=" + exit + "\n" + stdout + "\n" + stderr).getBytes(StandardCharsets.UTF_8));
                }
                result.putString("stream", stdout + "\n" + stderr);
                finish(exit == 0 ? Activity.RESULT_OK : Activity.RESULT_CANCELED, result);
            } catch (Throwable error) {
                result.putString("error", android.util.Log.getStackTraceString(error)); finish(Activity.RESULT_CANCELED, result);
            }
            return;
        }
        if (installHot) {
            try {
                File archive = new File(getTargetContext().getExternalFilesDir(null), "wake-speed-test.zip");
                Class<?> payload = Class.forName("com.dha.harness.Payload", true, getTargetContext().getClassLoader());
                JSONObject applied = (JSONObject) payload.getMethod("applyFile", android.content.Context.class, File.class)
                    .invoke(null, getTargetContext(), archive);
                result.putString("stream", applied.toString());
                finish(applied.optBoolean("ok") ? Activity.RESULT_OK : Activity.RESULT_CANCELED, result);
            } catch (Throwable error) {
                result.putString("error", error.toString());
                finish(Activity.RESULT_CANCELED, result);
            }
            return;
        }
        try {
            output = new File(getTargetContext().getExternalFilesDir(null), characterOnly ? "test-artifacts/run-overlay-settings-20261110" : expressionsOnly ? "test-artifacts/run-expressions-20261108" : "overlay-wake-speed-20261105");
            if (!output.isDirectory() && !output.mkdirs()) throw new IllegalStateException("Cannot create test evidence directory");
            serviceClass = Class.forName("com.dha.harness.BallService", true, getTargetContext().getClassLoader());
            automation = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            foreground = startActivitySync(new Intent().setClassName("com.dha.harness", "com.dha.harness.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            long readyUntil = SystemClock.elapsedRealtime() + 45000;
            boolean ready = false;
            while (SystemClock.elapsedRealtime() < readyUntil) {
                try { ready = js(characterOnly ? "return {ready:typeof ComposerUI==='object'};" : "return {ready:!!BallUI.characterInfo()};").optBoolean("ready"); } catch (Exception ignored) { }
                if (ready) break;
                SystemClock.sleep(200);
            }
            check(ready, "native character WebView ready");
            if (characterOnly) {
                characterLifecycle();
                code = Activity.RESULT_OK;
                return;
            }
            if (expressionsOnly) {
                allExpressions();
                code = Activity.RESULT_OK;
                return;
            }
            JSONObject rig = js("return BallUI.characterInfo();");
            check(rig.optBoolean("referencePoses"), "native original reference poses restored");
            check(rig.optBoolean("skeletal") && ("three-skeleton".equals(rig.optString("renderer"))
                || "canvas-skeleton".equals(rig.optString("renderer"))), "native skeletal renderer active");
            JSONObject source = js("return {name:REFERENCE_MODEL.sources[0].name,count:REFERENCE_MODEL.views && Object.keys(REFERENCE_MODEL.views).length};");
            check("file_00000000b14481f586c88e3beafdd891.png".equals(source.optString("name")), "native latest reference source active");
            check(source.optInt("count") == 3, "native only front standing, sitting and prone poses loaded");
            call("collapse", new Class<?>[0]); SystemClock.sleep(750);
            status("idle", "");
            capture("standing-new-reference", SystemClock.elapsedRealtime());
            call("expand", new Class<?>[0]); SystemClock.sleep(750);
            JSONObject input = surface("#inputPill");
            check("rgba(0, 0, 0, 0)".equals(input.optString("background")) && "none".equals(input.optString("shadow")), "native input is transparent");
            check("rgba(143, 158, 184, 0.95)".equals(input.optString("border")), "native input outline visible");
            capture("input-transparent", SystemClock.elapsedRealtime());
            call("collapse", new Class<?>[0]); SystemClock.sleep(750);
            for (String phase : new String[]{"think", "work"}) {
                status(phase, "think".equals(phase) ? "\u6b63\u5728\u601d\u8003" : "\u6b63\u5728\u6267\u884c");
                JSONObject css = surface("#bubbleText");
                check("rgba(0, 0, 0, 0)".equals(css.optString("background")) && "none".equals(css.optString("shadow")), "native " + phase + " is transparent");
                check("rgba(143, 158, 184, 0.95)".equals(css.optString("border")), "native " + phase + " outline visible");
                check(css.optBoolean("inside"), "native " + phase + " outline fits window");
                capture(phase + "-transparent", SystemClock.elapsedRealtime());
            }
            status("result", "\u4efb\u52a1\u5df2\u5b8c\u6210\uff0c\u7ed3\u679c\u80cc\u666f\u4fdd\u6301\u539f\u6837\u3002");
            check("rgba(255, 255, 255, 0.97)".equals(surface("#bubbleText").optString("background")), "native result keeps original background");
            capture("result-unchanged", SystemClock.elapsedRealtime());
            status("idle", "");
            check(!js("return {allowed:BallUI.react('sideLook','happy')};").optBoolean("allowed"), "native removed turning action cannot start");
            check(js("ComposerUI.side('right');var a=document.getElementById('figureMirror').getAttribute('transform');ComposerUI.side('left');var b=document.getElementById('figureMirror').getAttribute('transform');return {fixed:!a&&!b,probability:DHA_GESTURE_POLICY.stretchProbability};").optBoolean("fixed"), "native edge layout changes do not mirror character");
            check(js("return {probability:DHA_GESTURE_POLICY.stretchProbability};").optDouble("probability") == .15, "native random stretch probability is fifteen percent");
            for (String gesture : new String[]{"earTwitch", "nod", "tilt", "wave", "stretch"}) {
                // A scheduled idle gesture may already be running. Wait for
                // its completion instead of requiring the app to interrupt it.
                boolean started = false;
                long gestureUntil = SystemClock.elapsedRealtime() + 6000;
                while (!started && SystemClock.elapsedRealtime() < gestureUntil) {
                    started = js("return {started:BallUI.react(" + JSONObject.quote(gesture) + ", 'happy')};").optBoolean("started");
                    if (!started) SystemClock.sleep(150);
                }
                check(started, "native gesture starts: " + gesture);
                SystemClock.sleep(1100);
                check(js("return BallUI.characterInfo();").optBoolean("skeletal"), "native action retains front-art skeleton: " + gesture);
                capture("gesture-" + gesture, SystemClock.elapsedRealtime());
                if ("stretch".equals(gesture)) check("stretch".equals(js("return BallUI.characterInfo();")
                    .getJSONObject("wholeBodyMotion").optString("clip")), "native stretch uses complete body frames");
                SystemClock.sleep(1500);
            }
            js("window.__handoff={start:performance.now(),previous:BallUI.restInfo().frames,at:performance.now(),maxGap:0,samples:0};"
                + "function probe(t){var p=window.__handoff,f=BallUI.restInfo().frames,elapsed=t-p.start;"
                + "if(f!==p.previous){if(elapsed>1500&&elapsed<2000){p.maxGap=Math.max(p.maxGap,t-p.at);p.samples++;}p.at=t;p.previous=f;}"
                + "if(elapsed<2200)requestAnimationFrame(probe);}requestAnimationFrame(probe);return {};");
            call("setIdleStage", new Class<?>[]{int.class}, 1);
            long sitAt = SystemClock.elapsedRealtime();
            for (int ms : new int[]{500, 1100, 1900}) {
                SystemClock.sleep(Math.max(0, sitAt + ms - SystemClock.elapsedRealtime()));
                capture("sitting-" + ms, sitAt);
                if (ms == 500 || ms == 1100) check("sit".equals(js("return BallUI.characterInfo();")
                    .getJSONObject("wholeBodyMotion").optString("clip")), "native sit uses whole-body frames at " + ms);
            }
            check(js("return BallUI.restInfo();").optDouble("amount") == 1, "native sit transition completes");
            SystemClock.sleep(350);
            JSONObject handoff = js("return window.__handoff;");
            check(handoff.optInt("samples") >= 10 && handoff.optDouble("maxGap") < 100,
                "native sitting handoff does not enter idle-rate stall");
            frames.put(new JSONObject().put("name", "handoff-cadence").put("cadence", handoff));
            check(js("return BallUI.characterInfo();").getJSONObject("referencePoseBlend").getDouble("sit") == 1, "native original seated reference active");
            call("setIdleStage", new Class<?>[]{int.class}, 2);
            SystemClock.sleep(6000);
            check(js("return BallUI.restInfo();").optBoolean("yawning"), "native seated yawn is visible before sleep");
            capture("seated-yawn", SystemClock.elapsedRealtime());
            check(js("return BallUI.restInfo();").optInt("stage") == 2
                && "sleepy".equals(js("return BallUI.characterInfo();").optString("expression")),
                "native drowsy stage retains sleepy face after settling");
            capture("drowsy", SystemClock.elapsedRealtime());
            call("setIdleStage", new Class<?>[]{int.class}, 3);
            check(js("return BallUI.restInfo();").optDouble("sleep") == 0,
                "native early sleep request waits for the seated yawn");
            SystemClock.sleep(1800);
            check(!js("return BallUI.restInfo();").optBoolean("yawning"), "native yawn finishes before lying down");
            long sleepAt = SystemClock.elapsedRealtime();
            for (int ms : new int[]{600, 1200, 2800, 4200, 5600}) {
                SystemClock.sleep(Math.max(0, sleepAt + ms - SystemClock.elapsedRealtime()));
                capture("lying-" + ms, sleepAt);
                if (ms == 1200 || ms == 2800 || ms == 4200) check("lie".equals(js("return BallUI.characterInfo();")
                    .getJSONObject("wholeBodyMotion").optString("clip")), "native lie uses whole-body frames at " + ms);
            }
            check(js("return BallUI.restInfo();").optDouble("sleep") == 1, "native sleep pose settled (forced pose, not idle timing)");
            check(js("return BallUI.characterInfo();").getJSONObject("referencePoseBlend").getDouble("sleep") == 1, "native original prone reference active");
            capture("sleeping", SystemClock.elapsedRealtime());
            double breathTime = js("return BallUI.restInfo();").optDouble("animationTime");
            SystemClock.sleep(2400);
            capture("sleeping-breath", SystemClock.elapsedRealtime());
            check(js("return BallUI.restInfo();").optDouble("animationTime") - breathTime > 2, "native breathing clock follows real time");
            tapDoll();
            long wakeAt = SystemClock.elapsedRealtime();
            for (int ms : new int[]{100, 800, 1800, 2800, 4200, 5000, 5500, 6100, 6500, 7300, 8000, 9300, 10300, 11800, 13300, 14800}) {
                SystemClock.sleep(Math.max(0, wakeAt + ms - SystemClock.elapsedRealtime()));
                JSONObject observed = capture("wake-" + String.format(java.util.Locale.ROOT, "%05d", ms), wakeAt);
                JSONObject wakeState = observed.getJSONObject("rest");
                if (ms == 100) check(wakeState.optInt("wakeDurationMs") == 8900,
                    "native wake keeps look and stretch with a 3100ms rise");
                if (ms == 7300 || ms == 8000) check("stretching".equals(wakeState.optString("wakePhase")),
                    "native faster rise hands off smoothly to stretch at " + ms);
                if (ms == 9300) check(wakeState.optString("wakePhase").isEmpty() && wakeState.optDouble("amount") == 0,
                    "native wake settles standing after the stretch duration");
                JSONObject look = observed.getJSONObject("face");
                check(look.getJSONObject("referencePoseBlend").getDouble("sit") == 0,
                    "native prone wake never blends seated artwork at " + ms);
                if (ms == 4200 || ms == 6100 || ms == 6500 || ms == 6800) {
                    String expectedClip = "rising".equals(wakeState.optString("wakePhase")) ? "wake" : "stretch";
                    check(expectedClip.equals(look.getJSONObject("wholeBodyMotion").optString("clip")),
                        "native complete frame matches observed wake phase at " + ms);
                }
                if (ms == 800 || ms == 1800) {
                    check(ms == 800 ? look.optDouble("gazeX") > .1 : look.optDouble("gazeX") < -.1,
                        "native wake looks " + (ms == 800 ? "left" : "right"));
                }
            }
            JSONObject rest = js("return BallUI.restInfo();");
            check(rest.optDouble("amount") == 0 && rest.optDouble("sleep") == 0 && rest.optString("wakePhase").isEmpty(), "native slow wake finishes standing");
            check("neutral".equals(js("return BallUI.characterInfo();").optString("expression")), "native wake restores neutral face");
            check(!js("return {visible:getComputedStyle(document.getElementById('sleepMark')).visibility!=='hidden'};").optBoolean("visible"), "native wake hides Z symbols");
            call("collapse", new Class<?>[0]); status("idle", "");
            call("setIdleStage", new Class<?>[]{int.class}, 3);
            SystemClock.sleep(12000);
            tapDoll(.8);
            SystemClock.sleep(100);
            check(js("return BallUI.restInfo();").optInt("wakeDurationMs") == 5700,
                "native 80-percent wake branch skips stretching");
            SystemClock.sleep(8500);
            JSONObject noStretch = js("return {rest:BallUI.restInfo(),face:BallUI.characterInfo()};");
            check(noStretch.getJSONObject("rest").optString("wakePhase").isEmpty()
                && noStretch.getJSONObject("face").optString("gesture").isEmpty(),
                "native wake without stretch returns directly to standing");
            capture("wake-no-stretch", SystemClock.elapsedRealtime());
            interruptedMotion();
            check(js("return {fps:DHA_WHOLE_MOTION.clips.wake.fps};").optInt("fps") == 40,
                "native motion uses forty-fps interpolated artwork");
            check(js("return {matched:Object.values(DHA_WHOLE_MOTION.clips).every(function(c){return c.hairPalette&&c.hairPalette.reference==='stand-front';})};").optBoolean("matched"),
                "native all four motion clips use standing hair-color reference");
            check(js("return {matched:Object.values(DHA_WHOLE_MOTION.clips).every(function(c){return c.colorPalette&&c.colorPalette.reference==='stand-front';})};").optBoolean("matched"),
                "native all motion colors use normal standing palette");
            js("window.__cadence=[];var previous=performance.now();function sample(now){window.__cadence.push(now-previous);previous=now;if(window.__cadence.length<120)requestAnimationFrame(sample);}requestAnimationFrame(sample);BallUI.react('stretch','sleepy');return {started:true};");
            SystemClock.sleep(2400);
            JSONObject cadence = js("var a=window.__cadence.slice(1).sort(function(a,b){return a-b;});return {samples:a.length,median:a[Math.floor(a.length*.5)],p95:a[Math.floor(a.length*.95)],max:a[a.length-1]};");
            frames.put(new JSONObject().put("name", "render-cadence").put("cadence", cadence));
            check(cadence.optInt("samples") >= 30, "native animation scheduler continues rendering during stretch");
            if (realIdle) naturalIdle();
            code = Activity.RESULT_OK;
        } catch (Throwable error) {
            failure = error.toString(); result.putString("error", failure);
            Bundle status = new Bundle(); status.putString("stream", "FAIL " + failure + "\n"); sendStatus(-1, status);
        } finally {
            try {
                if (serviceClass != null) { call("collapse", new Class<?>[0]); status("idle", ""); }
                if (foreground != null) main(() -> foreground.getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON));
                if (output != null) {
                    JSONObject evidence = new JSONObject(); evidence.put("passed", failure == null); evidence.put("checks", checks);
                    evidence.put("frames", frames); evidence.put("error", failure == null ? JSONObject.NULL : failure);
                    evidence.put("device", android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL);
                    evidence.put("sleepSetup", realIdle ? "forced smoke stages plus actual seven/ten-minute native timers; test keeps screen awake"
                        : "forced native idle stages; natural timer wait not run");
                    try (FileOutputStream stream = new FileOutputStream(new File(output, "evidence.json"))) {
                        stream.write(evidence.toString(2).getBytes(StandardCharsets.UTF_8));
                    }
                }
            } catch (Exception error) { result.putString("cleanupError", error.toString()); code = Activity.RESULT_CANCELED; }
            result.putString("stream", "Overlay verification complete; checks=" + checks.length() + "\n");
            finish(code, result);
        }
    }
}
