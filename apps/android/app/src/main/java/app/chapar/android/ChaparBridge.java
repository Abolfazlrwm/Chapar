// Copyright (c) 2026 Abolfazlrwm
package app.chapar.android;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

/**
 * JavaScript interface exposed to the bundled web client as `window.ChaparAndroid`.
 * Only pages from the app's own asset origin are ever loaded in the WebView.
 */
final class ChaparBridge {
    private final MainActivity activity;

    ChaparBridge(MainActivity activity) {
        this.activity = activity;
    }

    /** Signed-in accounts: JSON array of {id, username, token, api_base}. */
    @JavascriptInterface
    public void setAccounts(String json) {
        NativeStore.saveAccounts(activity, json);
        activity.runOnUiThread(activity::ensureBackgroundDelivery);
    }

    @JavascriptInterface
    public boolean isBackgroundEnabled() {
        return NativeStore.backgroundEnabled(activity);
    }

    /** Turns message delivery while the app is closed on or off. */
    @JavascriptInterface
    public void setBackgroundEnabled(boolean enabled) {
        NativeStore.setBackgroundEnabled(activity, enabled);
        activity.runOnUiThread(activity::ensureBackgroundDelivery);
    }

    @JavascriptInterface
    public boolean notificationsAllowed() {
        return NotificationService.notificationsAllowed(activity);
    }

    @JavascriptInterface
    public boolean isIgnoringBatteryOptimizations() {
        PowerManager power = activity.getSystemService(PowerManager.class);
        return power == null || power.isIgnoringBatteryOptimizations(activity.getPackageName());
    }

    /** Asks Android to keep the connection alive in battery saving (Doze) mode. */
    @SuppressLint("BatteryLife")
    @JavascriptInterface
    public void requestBatteryExemption() {
        activity.runOnUiThread(() -> {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + activity.getPackageName()));
            try {
                activity.startActivity(intent);
            } catch (ActivityNotFoundException error) {
                try {
                    activity.startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                } catch (ActivityNotFoundException ignored) {
                    // No settings screen on this device.
                }
            }
        });
    }

    /** Conversation to open after tapping a notification (JSON), or an empty string. */
    @JavascriptInterface
    public String takeLaunchTarget() {
        return activity.takeLaunchTarget();
    }
}
