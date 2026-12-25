// Copyright (c) 2026 Abolfazlrwm
package app.chapar.android;

import static org.junit.Assert.assertTrue;

import android.accessibilityservice.AccessibilityService;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.ViewGroup;
import android.webkit.WebView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Presses the system back button in the real app and checks where the user ends up. */
@RunWith(AndroidJUnit4.class)
public class BackNavigationTest {
    private static final String CHAT = "#/c/01JCONVERSATIONDIRECT00000";

    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private MainActivity activity;
    private WebView web;

    @Before
    public void openTheApp() throws Exception {
        activity = (MainActivity) instrumentation.startActivitySync(
                new Intent(instrumentation.getTargetContext(), MainActivity.class)
                        .setAction(Intent.ACTION_MAIN)
                        .addCategory(Intent.CATEGORY_LAUNCHER)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        web = (WebView) ((ViewGroup) activity.findViewById(android.R.id.content)).getChildAt(0);
        waitFor("the web client did not load", () -> web.getProgress() == 100 && !url().isEmpty());
        waitFor("the app is not in front", MainActivity::isInForeground);
    }

    @After
    public void closeTheApp() {
        instrumentation.runOnMainSync(activity::finishAndRemoveTask);
    }

    @Test
    public void backLeavesTheChatFirstAndThenTheApp() throws Exception {
        openChatWithATap();
        waitFor("the chat did not open", () -> url().endsWith(CHAT) && web.canGoBack());

        pressBack();
        waitFor("back did not return to the chat list", () -> url().startsWith("https://") && !url().endsWith(CHAT));
        instrumentation.waitForIdleSync();
        assertTrue("back left the app from inside a chat", MainActivity.isInForeground());

        pressBack();
        waitFor("back on the chat list did not leave the app", () -> !MainActivity.isInForeground());
    }

    /**
     * The web client opens a chat by changing the fragment when the user taps it. A real tap matters:
     * WebView skips history entries that a page added without one.
     */
    private void openChatWithATap() throws Exception {
        AtomicBoolean ready = new AtomicBoolean();
        instrumentation.runOnMainSync(() -> web.evaluateJavascript(
                "const chat = document.createElement('div');"
                        + "chat.style = 'position: fixed; inset: 0; z-index: 9999';"
                        + "chat.onclick = () => { chat.remove(); location.hash = '" + CHAT + "'; };"
                        + "document.body.append(chat);",
                result -> ready.set(true)));
        waitFor("the page did not run the script", ready::get);

        int[] corner = new int[2];
        instrumentation.runOnMainSync(() -> web.getLocationOnScreen(corner));
        float x = corner[0] + web.getWidth() / 2f;
        float y = corner[1] + web.getHeight() / 2f;
        long down = SystemClock.uptimeMillis();
        instrumentation.sendPointerSync(MotionEvent.obtain(down, down, MotionEvent.ACTION_DOWN, x, y, 0));
        instrumentation.sendPointerSync(MotionEvent.obtain(down, down + 50, MotionEvent.ACTION_UP, x, y, 0));
    }

    /** The page the web client shows, or an empty string once the activity is gone. */
    private String url() {
        return activity.isDestroyed() || web.getUrl() == null ? "" : web.getUrl();
    }

    private void pressBack() {
        assertTrue(instrumentation.getUiAutomation()
                .performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK));
    }

    /** Waits up to 30 seconds for a condition that is read on the main thread. */
    private void waitFor(String failure, BooleanSupplier condition) throws Exception {
        long deadline = System.currentTimeMillis() + 30_000;
        AtomicBoolean met = new AtomicBoolean();
        while (System.currentTimeMillis() < deadline) {
            instrumentation.runOnMainSync(() -> met.set(condition.getAsBoolean()));
            if (met.get()) {
                return;
            }
            Thread.sleep(100);
        }
        String[] place = new String[1];
        instrumentation.runOnMainSync(
                () -> place[0] = activity.isDestroyed() ? "the app was closed" : "still at " + url());
        throw new AssertionError(failure + ": " + place[0]);
    }
}
