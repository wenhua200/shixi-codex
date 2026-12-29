package com.shixi.codex;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Build;
import android.system.Os;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Synchronous private-storage bridge used only by the bundled offline page. Database bytes are
 * never logged or sent over a socket. Writes are fsynced and atomically replace the previous file.
 */
public final class NativeSyncBridge {
    private static final byte[] SQLITE_HEADER = "SQLite format 3\0".getBytes(StandardCharsets.US_ASCII);
    private final Activity activity;
    private final File directory;
    private final File primary;
    private final File backup;
    private final File temp;
    private final File backupTemp;

    NativeSyncBridge(Activity activity) {
        this.activity = activity;
        this.directory = new File(activity.getFilesDir(), "shixi-character-data");
        this.primary = new File(directory, "shixi.db");
        this.backup = new File(directory, "shixi.db.bak");
        this.temp = new File(directory, "shixi.db.tmp");
        this.backupTemp = new File(directory, "shixi.db.bak.tmp");
    }

    @JavascriptInterface
    public String readDatabaseBase64(String kind) {
        File file = "backup".equals(kind) ? backup : primary;
        if (!file.exists()) return "";
        if (!file.isFile()) throw new IllegalStateException("本机存储路径不是文件");
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] data = new byte[(int) file.length()];
            int offset = 0;
            while (offset < data.length) {
                int count = input.read(data, offset, data.length - offset);
                if (count < 0) throw new IllegalStateException("本机数据库读数不完整");
                offset += count;
            }
            return Base64.encodeToString(data, Base64.NO_WRAP);
        } catch (IllegalStateException error) {
            throw error;
        } catch (Exception error) {
            throw new IllegalStateException("无法读取本机角色数据库：" + error.getMessage());
        }
    }

    @JavascriptInterface
    public synchronized String writeDatabaseBase64(String base64) {
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            if (!hasSqliteHeader(bytes)) throw new IllegalArgumentException("待保存数据不是有效的 SQLite 数据库");
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IllegalStateException("无法创建应用私有数据目录");
            try (FileOutputStream output = new FileOutputStream(temp)) {
                output.write(bytes);
                output.flush();
                output.getFD().sync();
            }
            if (primary.isFile()) {
                // Rotate the backup only when the outgoing primary still has a valid SQLite header.
                byte[] oldBytes = new byte[(int) Math.min(primary.length(), SQLITE_HEADER.length)];
                try (FileInputStream input = new FileInputStream(primary)) {
                    int count = input.read(oldBytes);
                    if (count == SQLITE_HEADER.length && matchesHeader(oldBytes)) {
                        try (FileInputStream previous = new FileInputStream(primary); FileOutputStream backupOut = new FileOutputStream(backupTemp)) {
                            byte[] buffer = new byte[16384];
                            for (int read; (read = previous.read(buffer)) != -1;) backupOut.write(buffer, 0, read);
                            backupOut.flush();
                            backupOut.getFD().sync();
                        }
                        Os.rename(backupTemp.getAbsolutePath(), backup.getAbsolutePath());
                    }
                }
            }
            Os.rename(temp.getAbsolutePath(), primary.getAbsolutePath());
            return new JSONObject().put("ok", true).toString();
        } catch (Exception error) {
            try { if (temp.exists()) temp.delete(); } catch (Exception ignored) { /* best effort */ }
            try { if (backupTemp.exists()) backupTemp.delete(); } catch (Exception ignored) { /* best effort */ }
            try {
                return new JSONObject().put("ok", false).put("error", error.getMessage() == null ? "本机写入失败" : error.getMessage()).toString();
            } catch (Exception ignored) {
                return "{\"ok\":false,\"error\":\"本机写入失败\"}";
            }
        }
    }

    @JavascriptInterface
    public void showMessage(String title, String message) {
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            new AlertDialog.Builder(activity)
                .setTitle(title == null ? "时隙卡册" : title)
                .setMessage(message == null ? "" : message)
                .setPositiveButton("好", null)
                .setCancelable(true)
                .show();
        });
    }

    private static boolean matchesHeader(byte[] bytes) {
        if (bytes.length < SQLITE_HEADER.length) return false;
        for (int i = 0; i < SQLITE_HEADER.length; i += 1) if (bytes[i] != SQLITE_HEADER[i]) return false;
        return true;
    }

    private static boolean hasSqliteHeader(byte[] bytes) { return matchesHeader(bytes); }
}
