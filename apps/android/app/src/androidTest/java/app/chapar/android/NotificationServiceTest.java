// Copyright (c) 2026 Abolfazlrwm
package app.chapar.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.IOException;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Runs the real background service on a device against a fake Chapar server and checks
 * the notifications Android actually shows.
 */
@RunWith(AndroidJUnit4.class)
public class NotificationServiceTest {
    private static final String ACCOUNT = "01JACCOUNTME00000000000000";
    private static final String PEER = "01JACCOUNTBOB0000000000000";
    private static final String DIRECT = "01JCONVERSATIONDIRECT00000";
    private static final String SECRET = "01JCONVERSATIONSECRET00000";
    private static final String MUTED = "01JCONVERSATIONMUTED000000";
    private static final String TOKEN = "chp2_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

    private Context context;
    private NotificationManager notifications;
    private MockWebServer server;
    private final BlockingQueue<WebSocket> sockets = new LinkedBlockingQueue<>();
    private final BlockingQueue<RecordedRequest> liveRequests = new LinkedBlockingQueue<>();

    @Before
    public void setUp() throws Exception {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        notifications = context.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 33) {
            InstrumentationRegistry.getInstrumentation().getUiAutomation()
                    .grantRuntimePermission(context.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        }
        notifications.cancelAll();
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                String path = request.getPath() == null ? "" : request.getPath();
                if (!("Bearer " + TOKEN).equals(request.getHeader("Authorization"))) {
                    return new MockResponse().setResponseCode(401);
                }
                if (path.startsWith("/v2/live")) {
                    liveRequests.add(request);
                    return new MockResponse().withWebSocketUpgrade(new WebSocketListener() {
                        @Override
                        public void onOpen(WebSocket webSocket, Response response) {
                            webSocket.send("{\"type\":\"hello\",\"seq\":0,\"server_time\":0}");
                            sockets.add(webSocket);
                        }

                        @Override
                        public void onMessage(WebSocket webSocket, String text) {
                            if ("ping".equals(text)) {
                                webSocket.send("pong");
                            }
                        }
                    });
                }
                try {
                    if (path.equals("/v2/me/settings")) {
                        return json(new JSONObject().put("push_previews", true));
                    }
                    if (path.equals("/v2/conversations/" + DIRECT)) {
                        return json(conversation(DIRECT, false, JSONObject.NULL));
                    }
                    if (path.equals("/v2/conversations/" + SECRET)) {
                        return json(conversation(SECRET, true, JSONObject.NULL));
                    }
                    if (path.equals("/v2/conversations/" + MUTED)) {
                        return json(conversation(MUTED, false, System.currentTimeMillis() + 3_600_000L));
                    }
                } catch (Exception error) {
                    return new MockResponse().setResponseCode(500);
                }
                return new MockResponse().setResponseCode(404);
            }
        });
        server.start();
        JSONArray accounts = new JSONArray().put(new JSONObject()
                .put("id", ACCOUNT)
                .put("username", "tester")
                .put("token", TOKEN)
                .put("api_base", server.url("/").toString()));
        NativeStore.saveAccounts(context, accounts.toString());
        NativeStore.setBackgroundEnabled(context, true);
        NativeStore.clearCursor(context, ACCOUNT);
    }

    @After
    public void tearDown() throws Exception {
        NativeStore.saveAccounts(context, "[]");
        context.stopService(new Intent(context, NotificationService.class));
        notifications.cancelAll();
        for (WebSocket socket : sockets) {
            socket.close(1001, "test finished");
        }
        try {
            server.shutdown();
        } catch (IOException ignored) {
            // The service's pooled keep-alive connections can outlive the test briefly.
        }
    }

    @Test
    public void deliversNotificationsWhileTheAppIsClosed() throws Exception {
        assertFalse("the app UI must be closed", MainActivity.isInForeground());
        NotificationService.sync(context);

        WebSocket live = sockets.poll(30, TimeUnit.SECONDS);
        assertNotNull("service did not connect to the live stream", live);
        RecordedRequest connect = liveRequests.poll(1, TimeUnit.SECONDS);
        assertNotNull(connect);
        assertEquals("/v2/live", connect.getPath());
        waitFor("ongoing service notification", () -> byId(1));

        // A message in a direct chat: titled with the sender, showing the text.
        live.send(frame(1, message(DIRECT, 1, PEER, "سلام از آزمون دستگاه", false)));
        StatusBarNotification direct = waitFor("direct message notification", () -> byTag(DIRECT));
        Notification shown = direct.getNotification();
        assertEquals("باب", String.valueOf(shown.extras.getCharSequence(Notification.EXTRA_TITLE)));
        assertEquals("سلام از آزمون دستگاه", String.valueOf(shown.extras.getCharSequence(Notification.EXTRA_TEXT)));
        if (Build.VERSION.SDK_INT >= 26) {
            assertEquals(NotificationService.CHANNEL_MESSAGES, shown.getChannelId());
        }
        assertNotNull("tapping must open the chat", shown.contentIntent);

        // A secret-chat message never reveals content.
        live.send(frame(2, message(SECRET, 1, PEER, null, true)));
        StatusBarNotification secret = waitFor("secret message notification", () -> byTag(SECRET));
        assertEquals(context.getString(R.string.secret_message),
                String.valueOf(secret.getNotification().extras.getCharSequence(Notification.EXTRA_TEXT)));

        // Muted chats and my own messages stay silent.
        live.send(frame(3, message(MUTED, 1, PEER, "نباید دیده شود", false)));
        live.send(frame(4, message(DIRECT, 2, ACCOUNT, "پیام خودم", false)));
        Thread.sleep(3000);
        assertNull("muted chat must not notify", byTag(MUTED));
        assertEquals("سلام از آزمون دستگاه",
                String.valueOf(byTag(DIRECT).getNotification().extras.getCharSequence(Notification.EXTRA_TEXT)));

        // Reading the chat on another device removes its notification.
        live.send(frame(5, new JSONObject()
                .put("type", "read").put("conversation_id", DIRECT).put("account_id", ACCOUNT).put("seq", 2)));
        waitFor("notification removed after read", () -> byTag(DIRECT) == null ? Boolean.TRUE : null);
        waitFor("cursor saved", () -> NativeStore.cursor(context, ACCOUNT) == 5 ? Boolean.TRUE : null);

        // A dropped connection resumes from the saved cursor.
        live.close(1001, "server restart");
        WebSocket resumed = sockets.poll(30, TimeUnit.SECONDS);
        assertNotNull("service did not reconnect", resumed);
        RecordedRequest again = liveRequests.poll(1, TimeUnit.SECONDS);
        assertNotNull(again);
        assertEquals("/v2/live?since=5", again.getPath());

        // A revoked session removes the account and stops the service.
        resumed.close(4001, "session revoked");
        waitFor("account removed", () -> NativeStore.accounts(context).isEmpty() ? Boolean.TRUE : null);
        waitFor("service stopped", () -> byId(1) == null ? Boolean.TRUE : null);
        assertTrue(NativeStore.accounts(context).isEmpty());
    }

    // ---------- helpers ----------

    private static MockResponse json(JSONObject body) {
        return new MockResponse().setHeader("content-type", "application/json").setBody(body.toString());
    }

    private JSONObject conversation(String id, boolean secret, Object mutedUntil) throws Exception {
        JSONObject peer = new JSONObject().put("id", PEER).put("username", "bob").put("display_name", "باب");
        JSONObject me = new JSONObject().put("id", ACCOUNT).put("username", "tester").put("display_name", "من");
        return new JSONObject()
                .put("conversation", new JSONObject()
                        .put("id", id).put("kind", "direct").put("secret", secret).put("title", JSONObject.NULL)
                        .put("peer", peer).put("muted_until", mutedUntil))
                .put("members", new JSONArray()
                        .put(new JSONObject().put("account", peer))
                        .put(new JSONObject().put("account", me)));
    }

    private static JSONObject message(String conversation, int seq, String sender, String text, boolean encrypted)
            throws Exception {
        JSONObject message = new JSONObject()
                .put("id", conversation + seq).put("conversation_id", conversation).put("seq", seq).put("version", seq)
                .put("sender_id", sender).put("client_id", "c" + seq)
                .put("text", text == null ? JSONObject.NULL : text)
                .put("attachments", new JSONArray()).put("reply_to", JSONObject.NULL)
                .put("created_at", System.currentTimeMillis())
                .put("edited_at", JSONObject.NULL).put("deleted_at", JSONObject.NULL);
        if (encrypted) {
            message.put("encrypted", "{\"v\":1}");
        }
        return new JSONObject().put("type", "message.new").put("conversation_id", conversation).put("message", message);
    }

    private static String frame(long seq, JSONObject event) throws Exception {
        return new JSONObject().put("type", "event").put("seq", seq).put("event", event).toString();
    }

    private StatusBarNotification byTag(String tag) {
        for (StatusBarNotification item : notifications.getActiveNotifications()) {
            if (tag.equals(item.getTag())) {
                return item;
            }
        }
        return null;
    }

    private StatusBarNotification byId(int id) {
        for (StatusBarNotification item : notifications.getActiveNotifications()) {
            if (item.getId() == id && item.getTag() == null) {
                return item;
            }
        }
        return null;
    }

    private static <T> T waitFor(String what, Supplier<T> probe) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 30_000;
        while (System.currentTimeMillis() < deadline) {
            T value = probe.get();
            if (value != null) {
                return value;
            }
            Thread.sleep(200);
        }
        throw new AssertionError("timed out waiting for " + what);
    }
}
