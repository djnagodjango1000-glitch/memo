package jp.tsuzuri.memo;

import android.app.Activity;
import android.app.AlertDialog;
import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.os.Build;
import android.provider.Settings;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.widget.FrameLayout;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.webkit.*;
import android.widget.Toast;
import java.io.*;
import java.util.ArrayList;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/index.html";
    private static final int PICK = 10, CAPTURE = 11, EXPORT = 12;
    private WebView web;
    private ValueCallback<Uri[]> selection;
    private Uri capture;
    private Ringtone preview;
    private JsPromptResult saveDialog;
    private OutputStream backup;
    private final ExecutorService writer = Executors.newSingleThreadExecutor();

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(0xfffaf9f5);
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(0xfffaf9f5);
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() |
                    WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        } else {
            getWindow().setStatusBarColor(0xfffaf9f5);
            getWindow().setNavigationBarColor(0xfffaf9f5);
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR |
                View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            frame.setFitsSystemWindows(true);
        }
        setContentView(frame);
        frame.requestApplyInsets();
        if (Build.VERSION.SDK_INT >= 30) {
            int lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) controller.setSystemBarsAppearance(lightBars, lightBars);
        }
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView failed, RenderProcessGoneDetail detail) {
                setContentView(new View(MainActivity.this));
                failed.destroy();
                web = null;
                selection = null;
                saveDialog = null;
                new AlertDialog.Builder(MainActivity.this)
                    .setTitle("メモ画面を再読み込み")
                    .setMessage("Androidの表示機能が停止しました。繰り返す場合はAndroid System WebViewを更新してください。")
                    .setPositiveButton("再読み込み", (dialog, which) -> recreate())
                    .setNegativeButton("閉じる", (dialog, which) -> finish())
                    .setCancelable(false)
                    .show();
                return true;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !START.equals(r.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri uri = r.getUrl();
                if (!HOST.equals(uri.getHost())) return null;
                String path = uri.getPath();
                if (!"https".equals(uri.getScheme()) || path == null || !path.matches("/[a-zA-Z0-9_./-]+") || path.contains(".."))
                    return missing();
                String name = "/".equals(path) ? "index.html" : path.substring(1);
                String mime = name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" :
                    name.endsWith(".html") ? "text/html" : name.endsWith(".webp") ? "image/webp" :
                    name.endsWith(".png") ? "image/png" : "application/json";
                try {
                    return new WebResourceResponse(mime, mime.startsWith("text/") ? "utf-8" : null,
                        200, "OK", Collections.singletonMap("Cache-Control", "no-cache"), getAssets().open(name));
                } catch (IOException e) { return missing(); }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (selection != null) selection.onReceiveValue(null);
                selection = result;
                try {
                    if (params.isCaptureEnabled()) {
                        capture = CameraFile.create(MainActivity.this);
                        Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                        intent.putExtra(MediaStore.EXTRA_OUTPUT, capture);
                        intent.setClipData(ClipData.newRawUri("photo", capture));
                        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivityForResult(intent, CAPTURE);
                    } else {
                        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                        boolean imageOnly = true;
                        String[] types = params.getAcceptTypes();
                        for (String type : types) if (!type.startsWith("image/")) imageOnly = false;
                        intent.setType(types.length > 0 && imageOnly ? "image/*" : "*/*");
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                        startActivityForResult(intent, PICK);
                    }
                } catch (Exception e) {
                    selection.onReceiveValue(null); selection = null;
                    notifyUser("カメラまたはファイル選択を開けませんでした");
                }
                return true;
            }
            @Override public boolean onJsPrompt(WebView v, String url, String message, String value, JsPromptResult result) {
                if (START.equals(url) && START.equals(v.getUrl()) && "tsuzuri-share:take".equals(message)) {
                    handleShare(result);
                    return true;
                }
                if (START.equals(url) && START.equals(v.getUrl()) && message.startsWith("tsuzuri-reminder:")) {
                    handleReminder(message.substring("tsuzuri-reminder:".length()), value, result);
                    return true;
                }
                if (!START.equals(url) || !START.equals(v.getUrl()) || !message.startsWith("tsuzuri-export:")) {
                    result.cancel(); return true;
                }
                String command = message.substring("tsuzuri-export:".length());
                if ("start".equals(command) && saveDialog == null && backup == null) {
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/zip").putExtra(Intent.EXTRA_TITLE, "綴り-" + java.time.LocalDate.now() + ".zip");
                    saveDialog = result;
                    try { startActivityForResult(intent, EXPORT); }
                    catch (RuntimeException e) { saveDialog = null; result.confirm("error"); }
                } else if (backup != null && ("end".equals(command) || ("write".equals(command) && value != null && value.length() <= 90000))) {
                    writer.execute(() -> {
                        try {
                            if ("end".equals(command)) closeBackup();
                            else backup.write(Base64.decode(value, Base64.NO_WRAP));
                            runOnUiThread(() -> result.confirm("ok"));
                        } catch (Exception e) {
                            try { closeBackup(); } catch (IOException ignored) {}
                            runOnUiThread(() -> result.confirm("error"));
                        }
                    });
                } else result.confirm("error");
                return true;
            }
        });
        web.loadUrl(START);
    }
    // Read a single, explicitly shared item. Never resolve paths or follow URLs.
    private void handleShare(JsPromptResult result) {
        Intent intent = getIntent();
        if (!Intent.ACTION_SEND.equals(intent.getAction())) { result.confirm(""); return; }
        setIntent(new Intent());
        writer.execute(() -> {
            String payload;
            try {
                org.json.JSONObject data = new org.json.JSONObject();
                CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
                String title = intent.getStringExtra(Intent.EXTRA_SUBJECT);
                if (text != null) data.put("body", text.toString());
                if (title != null) data.put("title", title);
                Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (uri != null) {
                    String type = intent.getType();
                    if (!"content".equals(uri.getScheme()) || "jp.tsuzuri.memo.camera".equals(uri.getAuthority())
                        || type == null || !type.startsWith("image/")) throw new IOException();
                    try (InputStream input = getContentResolver().openInputStream(uri);
                        ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                        byte[] part = new byte[16384];
                        int count;
                        while ((count = input.read(part)) != -1) {
                            if (out.size()+count > 12*1024*1024) throw new IOException();
                            out.write(part,0,count);
                        }
                        data.put("image", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
                        String mime = getContentResolver().getType(uri);
                        data.put("type", mime != null ? mime : type);
                    }
                } else if (text == null || text.length() == 0) throw new IOException();
                payload = data.toString();
            } catch (Exception ex) {
                payload = "{\"error\":\"共有内容を読み取れません。テキストか12MB以下の画像を選んでください\"}";
            }
            final String value = payload;
            runOnUiThread(() -> { if (web != null) result.confirm(value); });
        });
    }

    private void handleReminder(String action, String value, JsPromptResult result) {
        try {
            switch (action) {
                case "status":
                    result.confirm(ReminderReceiver.status(this));
                    return;
                case "replace":
                    ReminderReceiver.replace(this, value);
                    break;
                case "permission":
                    String status = ReminderReceiver.status(this);
                    if ("notifications".equals(status)) {
                        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
                            !getPreferences(MODE_PRIVATE).getBoolean("asked-notifications", false)) {
                            getPreferences(MODE_PRIVATE).edit().putBoolean("asked-notifications", true).apply();
                            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 20);
                        } else {
                            startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
                        }
                    } else if ("approximate".equals(status)) {
                        startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.parse("package:" + getPackageName())));
                    }
                    break;
                case "preview":
                    if (preview != null) preview.stop();
                    Uri uri = ReminderReceiver.soundUri(this, value);
                    preview = uri == null ? null : RingtoneManager.getRingtone(this, uri);
                    if (preview != null) preview.play();
                    break;
                case "open-note":
                    String note = getIntent().getStringExtra("note");
                    String space = getIntent().getStringExtra("space");
                    getIntent().removeExtra("note");
                    getIntent().removeExtra("space");
                    result.confirm(note == null ? "" : new org.json.JSONObject().put("space", space).put("id", note).toString());
                    return;
                default:
                    result.cancel();
                    return;
            }
            result.confirm("ok");
        } catch (Exception e) {
            android.util.Log.e("Tsuzuri", "Reminder action failed", e);
            result.confirm("error");
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }

    @Override protected void onResume() {
        super.onResume();
        ReminderReceiver.refresh(this);
        if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('tsuzuri-resume'))", null);
    }

    private WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }
    private void closeBackup() throws IOException {
        OutputStream stream = backup; backup = null;
        if (stream != null) stream.close();
    }
    private void notifyUser(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }
    @Override protected void onActivityResult(int code, int status, Intent data) {
        super.onActivityResult(code, status, data);
        if (code == EXPORT && saveDialog != null) {
            JsPromptResult result = saveDialog; saveDialog = null;
            if (status != RESULT_OK || data == null || data.getData() == null) { result.confirm("cancel"); return; }
            try {
                backup = getContentResolver().openOutputStream(data.getData(), "wt");
                result.confirm(backup == null ? "error" : "ok");
            } catch (Exception e) { result.confirm("error"); }
        } else if ((code == PICK || code == CAPTURE) && selection != null) {
            ArrayList<Uri> files = new ArrayList<>();
            if (status == RESULT_OK) {
                if (code == CAPTURE && capture != null) files.add(capture);
                else if (data != null && data.getClipData() != null) {
                    ClipData selected = data.getClipData();
                    for (int i = 0; i < selected.getItemCount(); i++) addPicked(files, selected.getItemAt(i).getUri());
                } else if (data != null) addPicked(files, data.getData());
            }
            selection.onReceiveValue(files.isEmpty() ? null : files.toArray(new Uri[0]));
            selection = null;
            if (capture != null) revokeUriPermission(capture, Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            capture = null;
        }
    }
    private void addPicked(ArrayList<Uri> files, Uri uri) {
        if (uri != null && "content".equals(uri.getScheme()) && !"jp.tsuzuri.memo.camera".equals(uri.getAuthority())) files.add(uri);
    }
    @Override public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("(() => {const m=document.querySelector('#secondary[open],#panel[open]');if(m){const top=document.querySelector('#secondary[open]')||m;const b=top.querySelector('[data-act^=close-]');if(b)b.click();else top.close();return true}if(document.body.classList.contains('menu-open')){document.body.classList.remove('menu-open');return true}return false})()", value -> {
            if (!"true".equals(value)) super.onBackPressed();
        });
    }
    @Override protected void onDestroy() {
        if (preview != null) preview.stop();
        writer.execute(() -> { try { closeBackup(); } catch(IOException ignored) {} });
        writer.shutdown(); if (web != null) web.destroy(); super.onDestroy();
    }
}
