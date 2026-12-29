package com.shixi.codex;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.OpenableColumns;
import android.database.Cursor;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.json.JSONObject;

/**
 * Small, permission-free native bridge for user-initiated JSON backup, printing and clipboard.
 * All file access goes through Android's system document picker; content never leaves the device.
 */
@CapacitorPlugin(name = "ShixiNative")
public class ShixiNativePlugin extends Plugin {
    private static final int MAX_BACKUP_BYTES = 15 * 1024 * 1024;
    private static final int MAX_HOTFIX_BYTES = 8 * 1024 * 1024;
    private String pendingExportText = null;
    private boolean pendingReload = false;

    @PluginMethod
    public void exportJson(PluginCall call) {
        String text = call.getString("text");
        String suggestedName = call.getString("suggestedName", "时隙卡册_角色备份.json");
        if (text == null) {
            call.reject("没有可导出的角色内容");
            return;
        }
        if (pendingExportText != null) {
            call.reject("已有一个保存对话框正在打开");
            return;
        }
        pendingExportText = text;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, suggestedName);
        try {
            startActivityForResult(call, intent, "exportJsonResult");
        } catch (Exception error) {
            pendingExportText = null;
            call.reject("无法打开系统保存对话框：" + error.getMessage());
        }
    }

    @ActivityCallback
    private void exportJsonResult(PluginCall call, ActivityResult result) {
        String text = pendingExportText;
        pendingExportText = null;
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK) {
            call.resolve(new JSObject().put("ok", false).put("cancelled", true));
            return;
        }
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (uri == null) {
            call.resolve(new JSObject().put("ok", false).put("cancelled", false).put("error", "系统没有返回保存位置"));
            return;
        }
        try (OutputStream output = getContext().getContentResolver().openOutputStream(uri, "w")) {
            if (output == null) throw new IllegalStateException("无法打开目标文件");
            output.write((text == null ? "" : text).getBytes(StandardCharsets.UTF_8));
            output.flush();
            call.resolve(new JSObject().put("ok", true).put("cancelled", false));
        } catch (Exception error) {
            call.resolve(new JSObject().put("ok", false).put("cancelled", false).put("error", "无法写入所选文件：" + error.getMessage()));
        }
    }

    @PluginMethod
    public void importJson(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "application/json", "text/plain", "application/octet-stream" });
        try {
            startActivityForResult(call, intent, "importJsonResult");
        } catch (Exception error) {
            call.reject("无法打开系统文件选择器：" + error.getMessage());
        }
    }

    @ActivityCallback
    private void importJsonResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK) {
            call.resolve(new JSObject().put("ok", false).put("cancelled", true));
            return;
        }
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (uri == null) {
            call.resolve(new JSObject().put("ok", false).put("cancelled", false).put("error", "没有选择文件"));
            return;
        }
        try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
            if (input == null) throw new IllegalStateException("无法读取所选文件");
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int total = 0;
            for (int count; (count = input.read(buffer)) != -1;) {
                total += count;
                if (total > MAX_BACKUP_BYTES) {
                    call.resolve(new JSObject().put("ok", false).put("cancelled", false).put("error", "文件超过 15 MB，可能不是本程序导出的角色备份"));
                    return;
                }
                output.write(buffer, 0, count);
            }
            String text = new String(output.toByteArray(), StandardCharsets.UTF_8);
            if (text.startsWith("\uFEFF")) text = text.substring(1);
            JSObject value = new JSObject().put("ok", true).put("cancelled", false).put("text", text);
            String displayName = displayName(uri);
            if (displayName != null) value.put("name", displayName);
            call.resolve(value);
        } catch (Exception error) {
            call.resolve(new JSObject().put("ok", false).put("cancelled", false).put("error", "无法读取所选文件：" + error.getMessage()));
        }
    }

    private String displayName(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (column >= 0) return cursor.getString(column);
            }
        } catch (Exception ignored) { /* optional metadata */ }
        return null;
    }

    @PluginMethod
    public void printPage(PluginCall call) {
        try {
            PrintManager manager = (PrintManager) getContext().getSystemService(Context.PRINT_SERVICE);
            if (manager == null) throw new IllegalStateException("系统打印服务不可用");
            PrintDocumentAdapter adapter = getBridge().getWebView().createPrintDocumentAdapter("时隙卡册");
            PrintAttributes attributes = new PrintAttributes.Builder()
                .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                .build();
            manager.print("时隙卡册", adapter, attributes);
            call.resolve();
        } catch (Exception error) {
            call.reject("无法打开系统打印：" + error.getMessage());
        }
    }

    @PluginMethod
    public void copyText(PluginCall call) {
        String text = call.getString("text", "");
        ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard == null) {
            call.reject("系统剪贴板不可用");
            return;
        }
        clipboard.setPrimaryClip(ClipData.newPlainText("时隙卡册", text));
        call.resolve();
    }

    private File hotfixRoot() {
        return new File(getContext().getFilesDir(), "shixi-hotfix");
    }

    private File hotfixWww() {
        return new File(hotfixRoot(), "www");
    }

    private File hotfixIndexFile() {
        return new File(hotfixWww(), "index.html");
    }

    private File hotfixStateFile() {
        return new File(hotfixRoot(), "state.json");
    }

    private long currentVersionCode() throws Exception {
        PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    private String currentVersionName() {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            return info.versionName == null ? "" : info.versionName;
        } catch (Exception ignored) {
            return "";
        }
    }

    private JSONObject readHotfixState() {
        File stateFile = hotfixStateFile();
        if (!stateFile.isFile()) return null;
        try {
            return new JSONObject(readText(stateFile));
        } catch (Exception ignored) {
            return null;
        }
    }

    @PluginMethod
    public void getUpdateStatus(PluginCall call) {
        JSONObject state = readHotfixState();
        String activeVersion = "";
        String status = "none";
        if (state != null) {
            String storedStatus = state.optString("status", "none");
            if (!storedStatus.isEmpty()) status = storedStatus;
            if (state.optBoolean("active", false)) activeVersion = state.optString("version", "");
        }
        JSObject result = new JSObject()
            .put("canHotfix", true)
            .put("platform", "android")
            .put("coreVersion", currentVersionName())
            .put("activeHotfixVersion", activeVersion)
            .put("hotfixStatus", status)
            .put("pendingReload", pendingReload);
        call.resolve(result);
    }

    @PluginMethod
    public void installHotfix(PluginCall call) {
        String html = call.getString("html");
        String version = call.getString("version");
        String sha256 = call.getString("sha256");
        String notes = call.getString("notes", "");
        if (html == null || html.isEmpty()) {
            resolveHotfixError(call, "热更页面内容为空");
            return;
        }
        if (notes == null) notes = "";
        byte[] htmlBytes = html.getBytes(StandardCharsets.UTF_8);
        if (htmlBytes.length > MAX_HOTFIX_BYTES) {
            resolveHotfixError(call, "热更页面超过 8 MB");
            return;
        }
        if (!html.contains("window.TIME_SPACE_REFERENCE") || !html.contains("window.SHIXI_UI_COPY")) {
            resolveHotfixError(call, "热更页面不是有效的时隙卡册前端");
            return;
        }
        if (version == null || version.trim().isEmpty()) {
            resolveHotfixError(call, "缺少热更版本号");
            return;
        }
        if (sha256 == null || !sha256.matches("[0-9a-f]{64}")) {
            resolveHotfixError(call, "SHA-256 格式无效");
            return;
        }
        try {
            String actualSha256 = sha256Hex(htmlBytes);
            if (!actualSha256.equals(sha256)) {
                resolveHotfixError(call, "SHA-256 校验失败");
                return;
            }
            int marker = html.indexOf("window.TIME_SPACE_REFERENCE");
            int scriptStart = html.lastIndexOf("<script>", marker);
            if (scriptStart < 0) {
                resolveHotfixError(call, "无法定位热更页面的运行脚本");
                return;
            }
            String injected = html.substring(0, scriptStart)
                + "<script src=\"sql-wasm.js\"></script>\n  <script src=\"runtime.js\"></script>\n  "
                + html.substring(scriptStart);
            File www = hotfixWww();
            ensureDirectory(www);
            copyAsset("public/sql-wasm.js", new File(www, "sql-wasm.js"));
            copyAsset("public/sql-wasm.wasm", new File(www, "sql-wasm.wasm"));
            copyAsset("public/runtime.js", new File(www, "runtime.js"));
            writeTextAtomic(hotfixIndexFile(), injected);
            JSONObject state = new JSONObject()
                .put("active", true)
                .put("status", "pending")
                .put("attempts", 0)
                .put("coreVersionCode", currentVersionCode())
                .put("coreVersion", currentVersionName())
                .put("version", version.trim())
                .put("sha256", actualSha256)
                .put("notes", notes);
            writeTextAtomic(hotfixStateFile(), state.toString());
            pendingReload = true;
            call.resolve(new JSObject().put("ok", true).put("version", version.trim()));
        } catch (Exception error) {
            resolveHotfixError(call, "安装热更新失败：" + errorMessage(error));
        }
    }

    @PluginMethod
    public void ackHotfix(PluginCall call) {
        try {
            JSONObject state = readHotfixState();
            if (state != null && state.optBoolean("active", false) && "pending".equals(state.optString("status", ""))) {
                state.put("status", "verified");
                state.put("attempts", 0);
                writeTextAtomic(hotfixStateFile(), state.toString());
                pendingReload = false;
            }
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception error) {
            resolveHotfixError(call, "确认热更新失败：" + errorMessage(error));
        }
    }

    @PluginMethod
    public void reloadHotfix(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || getBridge() == null || !hotfixIndexFile().isFile()) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        String wwwPath = hotfixWww().getAbsolutePath();
        pendingReload = false;
        activity.runOnUiThread(() -> {
            try {
                getBridge().setServerBasePath(wwwPath);
                call.resolve(new JSObject().put("ok", true));
            } catch (Exception ignored) {
                call.resolve(new JSObject().put("ok", false));
            }
        });
    }

    @PluginMethod
    public void clearHotfix(PluginCall call) {
        try {
            File root = hotfixRoot();
            if (root.exists() && !deleteRecursively(root)) {
                throw new IOException("无法删除热更文件");
            }
            pendingReload = false;
            Activity activity = getActivity();
            if (activity == null || getBridge() == null) {
                call.resolve(new JSObject().put("ok", true));
                return;
            }
            activity.runOnUiThread(() -> {
                try {
                    getBridge().setServerAssetPath("public");
                    call.resolve(new JSObject().put("ok", true));
                } catch (Exception error) {
                    resolveHotfixError(call, "回退内置版本失败：" + errorMessage(error));
                }
            });
        } catch (Exception error) {
            resolveHotfixError(call, "清除热更新失败：" + errorMessage(error));
        }
    }

    private static void resolveHotfixError(PluginCall call, String message) {
        call.resolve(new JSObject().put("ok", false).put("error", message));
    }

    private static String errorMessage(Exception error) {
        return error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
    }

    private static String sha256Hex(byte[] bytes) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
        char[] hex = "0123456789abcdef".toCharArray();
        StringBuilder result = new StringBuilder(digest.length * 2);
        for (byte value : digest) {
            result.append(hex[(value >> 4) & 0x0f]);
            result.append(hex[value & 0x0f]);
        }
        return result.toString();
    }

    private static void ensureDirectory(File directory) throws IOException {
        if (directory.isDirectory()) return;
        if (directory.exists() || !directory.mkdirs()) {
            throw new IOException("无法创建热更目录");
        }
    }

    private void copyAsset(String assetPath, File destination) throws Exception {
        File parent = destination.getParentFile();
        if (parent != null) ensureDirectory(parent);
        File temp = new File(parent, destination.getName() + ".tmp");
        try (InputStream input = getContext().getAssets().open(assetPath);
             OutputStream output = new FileOutputStream(temp)) {
            byte[] buffer = new byte[8192];
            for (int count; (count = input.read(buffer)) != -1; ) {
                output.write(buffer, 0, count);
            }
            output.flush();
            if (output instanceof FileOutputStream) {
                ((FileOutputStream) output).getFD().sync();
            }
        }
        if (!temp.renameTo(destination)) {
            temp.delete();
            throw new IOException("无法写入热更资源：" + destination.getName());
        }
    }

    private static String readText(File file) throws Exception {
        try (FileInputStream input = new FileInputStream(file);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            for (int count; (count = input.read(buffer)) != -1; ) {
                output.write(buffer, 0, count);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void writeTextAtomic(File target, String text) throws Exception {
        File parent = target.getParentFile();
        if (parent != null) ensureDirectory(parent);
        File temp = new File(parent, target.getName() + ".tmp");
        try (FileOutputStream output = new FileOutputStream(temp)) {
            output.write(text.getBytes(StandardCharsets.UTF_8));
            output.flush();
            output.getFD().sync();
        }
        if (!temp.renameTo(target)) {
            temp.delete();
            throw new IOException("无法写入热更文件：" + target.getName());
        }
    }

    private static boolean deleteRecursively(File target) {
        if (target == null || !target.exists()) return true;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    if (!deleteRecursively(child)) return false;
                }
            }
        }
        return target.delete();
    }
}
