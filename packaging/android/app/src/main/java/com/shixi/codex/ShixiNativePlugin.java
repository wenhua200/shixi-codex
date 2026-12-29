package com.shixi.codex;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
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
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Small, permission-free native bridge for user-initiated JSON backup, printing and clipboard.
 * All file access goes through Android's system document picker; content never leaves the device.
 */
@CapacitorPlugin(name = "ShixiNative")
public class ShixiNativePlugin extends Plugin {
    private static final int MAX_BACKUP_BYTES = 15 * 1024 * 1024;
    private String pendingExportText = null;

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
}
