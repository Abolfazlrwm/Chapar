// Copyright (c) 2026 Abolfazlrwm
package app.chapar.android;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.os.Environment;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import androidx.webkit.WebViewAssetLoader;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/** Hosts the bundled Chapar web client in a secure-origin WebView. */
public class MainActivity extends Activity {
    static final String ORIGIN_HOST = "appassets.androidplatform.net";
    static final String START_URL = "https://" + ORIGIN_HOST + "/index.html";
    private static final int FILE_REQUEST = 1;
    private static final int PERMISSION_REQUEST = 2;
    private static final int NOTIFICATION_REQUEST = 3;
    private static volatile boolean foreground;

    private WebView web;
    private boolean pageReady;
    private boolean askedForNotifications;
    /** Conversation to open from a notification tap, waiting for the web client. */
    private volatile String launchTarget = "";
    /** Set on Android 16 and later while back has a page to return to. */
    private OnBackInvokedCallback pageBack;

    /** True while the user is looking at the app (the web client notifies by itself). */
    static boolean isInForeground() {
        return foreground;
    }
    private ValueCallback<Uri[]> pendingFiles;
    private PermissionRequest pendingPermission;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebViewAssetLoader assets = new WebViewAssetLoader.Builder()
                .setDomain(ORIGIN_HOST)
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        NotificationService.createChannels(this);
        readLaunchTarget(getIntent());

        web = new WebView(this);
        setContentView(web);
        web.addJavascriptInterface(new ChaparBridge(this), "ChaparAndroid");
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assets.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                updatePageBack();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                deliverLaunchTarget();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (ORIGIN_HOST.equals(url.getHost())) {
                    return false;
                }
                // Links to other sites open in the browser.
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException ignored) {
                    // Nothing can open it.
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingFiles != null) {
                    pendingFiles.onReceiveValue(null);
                }
                pendingFiles = callback;
                Intent intent = params.createIntent();
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(intent, FILE_REQUEST);
                    return true;
                } catch (ActivityNotFoundException error) {
                    pendingFiles = null;
                    return false;
                }
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                List<String> needed = new ArrayList<>();
                for (String resource : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)
                            && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                        needed.add(Manifest.permission.RECORD_AUDIO);
                    }
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)
                            && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        needed.add(Manifest.permission.CAMERA);
                    }
                }
                if (needed.isEmpty()) {
                    request.grant(request.getResources());
                } else {
                    pendingPermission = request;
                    requestPermissions(needed.toArray(new String[0]), PERMISSION_REQUEST);
                }
            }
        });

        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, length) -> {
            if (!url.startsWith("https://")) {
                return;
            }
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            String name = URLUtil.guessFileName(url, contentDisposition, mimeType);
            request.setTitle(name);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            DownloadManager manager = getSystemService(DownloadManager.class);
            if (manager != null) {
                manager.enqueue(request);
            }
        });

        if (savedInstanceState != null) {
            web.restoreState(savedInstanceState);
        } else {
            web.loadUrl(START_URL);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        readLaunchTarget(intent);
        deliverLaunchTarget();
    }

    @Override
    protected void onResume() {
        super.onResume();
        foreground = true;
    }

    @Override
    protected void onPause() {
        foreground = false;
        super.onPause();
    }

    private void readLaunchTarget(Intent intent) {
        if (intent == null || !NotificationService.ACTION_OPEN.equals(intent.getAction())) {
            return;
        }
        String account = intent.getStringExtra(NotificationService.EXTRA_ACCOUNT);
        String conversation = intent.getStringExtra(NotificationService.EXTRA_CONVERSATION);
        if (account == null || conversation == null) {
            return;
        }
        try {
            launchTarget = new JSONObject().put("account", account).put("conversation", conversation).toString();
        } catch (JSONException ignored) {
            launchTarget = "";
        }
    }

    /** Tells a running web client to open the tapped conversation. */
    private void deliverLaunchTarget() {
        if (!pageReady || launchTarget.isEmpty()) {
            return;
        }
        String detail = launchTarget;
        launchTarget = "";
        web.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('chapar:open', { detail: " + detail + " }))", null);
    }

    /** Called by the web client once it is ready (covers cold starts). */
    synchronized String takeLaunchTarget() {
        String target = launchTarget;
        launchTarget = "";
        return target;
    }

    /** Asks for notification permission when needed, then starts or stops the service. */
    void ensureBackgroundDelivery() {
        if (Build.VERSION.SDK_INT >= 33
                && NativeStore.backgroundEnabled(this)
                && !NativeStore.accounts(this).isEmpty()
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !askedForNotifications) {
            askedForNotifications = true;
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_REQUEST);
            return;
        }
        NotificationService.sync(this);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != FILE_REQUEST || pendingFiles == null) {
            return;
        }
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int count = data.getClipData().getItemCount();
                result = new Uri[count];
                for (int i = 0; i < count; i++) {
                    result[i] = data.getClipData().getItemAt(i).getUri();
                }
            } else if (data.getData() != null) {
                result = new Uri[] {data.getData()};
            }
        }
        pendingFiles.onReceiveValue(result);
        pendingFiles = null;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == NOTIFICATION_REQUEST) {
            NotificationService.sync(this);
            return;
        }
        if (requestCode != PERMISSION_REQUEST || pendingPermission == null) {
            return;
        }
        boolean granted = true;
        for (int result : results) {
            granted &= result == PackageManager.PERMISSION_GRANTED;
        }
        if (granted) {
            pendingPermission.grant(pendingPermission.getResources());
        } else {
            pendingPermission.deny();
        }
        pendingPermission = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    /**
     * Android 16 no longer calls onBackPressed: back goes to a registered callback, or leaves the
     * app when there is none. One is registered only while the web client has a page to go back to,
     * so back on the first page stays with the system.
     */
    private void updatePageBack() {
        if (Build.VERSION.SDK_INT < 36) {
            return;
        }
        OnBackInvokedDispatcher dispatcher = getOnBackInvokedDispatcher();
        if (web.canGoBack() && pageBack == null) {
            pageBack = web::goBack;
            dispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, pageBack);
        } else if (!web.canGoBack() && pageBack != null) {
            dispatcher.unregisterOnBackInvokedCallback(pageBack);
            pageBack = null;
        }
    }

    /** Back before Android 16; updatePageBack covers later versions. */
    @SuppressLint("GestureBackNavigation")
    @Override
    public void onBackPressed() {
        if (web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
