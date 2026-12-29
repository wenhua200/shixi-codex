package com.shixi.codex;

import android.os.Bundle;
import android.app.AlertDialog;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int MIN_CHROMIUM_MAJOR = 105;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShixiNativePlugin.class);
        super.onCreate(savedInstanceState);
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        int chromiumMajor = detectWebViewChromiumMajor();
        if (chromiumMajor < MIN_CHROMIUM_MAJOR) {
            if (webView != null) {
                webView.stopLoading();
                webView.loadUrl("about:blank");
            }
            String version = chromiumMajor > 0 ? "Chromium " + chromiumMajor : "无法识别的旧版本";
            new AlertDialog.Builder(this)
                .setTitle("需要更新系统 WebView")
                .setMessage("当前 Android System WebView 过旧（" + version + "）。\n\n时隙卡册离线版需要 Chromium " + MIN_CHROMIUM_MAJOR + " 或更高版本的系统 WebView。请在应用商店更新“Android System WebView”（部分手机叫“系统 WebView”或“Android WebView”），更新后重新打开时隙卡册。\n\n本机角色数据没有被修改。")
                .setCancelable(false)
                .setPositiveButton("知道了", (dialog, which) -> finish())
                .show();
            return;
        }
        if (webView != null) {
            webView.addJavascriptInterface(new NativeSyncBridge(this), "ShixiNativeSync");
            applyPersistedHotfix();
        }
    }

    private void applyPersistedHotfix() {
        try {
            File root = new File(getFilesDir(), "shixi-hotfix");
            File stateFile = new File(root, "state.json");
            File hotfixIndex = new File(root, "www/index.html");
            if (!stateFile.isFile() || !hotfixIndex.isFile()) return;
            JSONObject state = new JSONObject(readText(stateFile));
            if (!state.optBoolean("active", false)) return;
            if (state.optLong("coreVersionCode", 0L) != currentVersionCode()) return;
            String status = state.optString("status", "");
            File hotfixWww = new File(root, "www");
            if ("verified".equals(status)) {
                getBridge().setServerBasePath(hotfixWww.getAbsolutePath());
            } else if ("pending".equals(status)) {
                int attempts = state.optInt("attempts", 0);
                if (attempts < 2) {
                    state.put("attempts", attempts + 1);
                    writeTextAtomic(stateFile, state.toString());
                    getBridge().setServerBasePath(hotfixWww.getAbsolutePath());
                } else {
                    state.put("active", false);
                    state.put("status", "rolled_back");
                    writeTextAtomic(stateFile, state.toString());
                }
            }
        } catch (Exception ignored) {
            // Any damaged or unwritable hotfix state falls back to the APK's bundled assets.
        }
    }

    private long currentVersionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
        } catch (Exception ignored) {
            return -1L;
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
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("无法创建热更目录");
        }
        File temp = new File(parent, target.getName() + ".tmp");
        try (FileOutputStream output = new FileOutputStream(temp)) {
            output.write(text.getBytes(StandardCharsets.UTF_8));
            output.flush();
            output.getFD().sync();
        }
        if (!temp.renameTo(target)) {
            temp.delete();
            throw new IOException("无法写入热更状态");
        }
    }

    private int detectWebViewChromiumMajor() {
        try {
            String userAgent = WebSettings.getDefaultUserAgent(this);
            Matcher matcher = Pattern.compile("(?:Chrome|Chromium)/([0-9]+)").matcher(userAgent == null ? "" : userAgent);
            if (matcher.find()) return Integer.parseInt(matcher.group(1));
        } catch (Exception ignored) { /* treated as unsupported below */ }
        return 0;
    }

    @Override
    public void onPause() {
        // Let the bundled runtime persist any pending debounced edit before the activity sleeps.
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView != null) {
            webView.evaluateJavascript(
                "(function(){try{window.dispatchEvent(new Event('shixi-flush'));document.dispatchEvent(new Event('visibilitychange'));}catch(e){return 'err';}return 'ok';})()",
                null
            );
        }
        super.onPause();
    }
}
