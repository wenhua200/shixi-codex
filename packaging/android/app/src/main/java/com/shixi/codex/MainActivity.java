package com.shixi.codex;

import android.os.Bundle;
import android.app.AlertDialog;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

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
