// Copyright (c) 2026 Abolfazlrwm
package app.chapar.android;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps a live connection to the Chapar server for every signed-in account while the
 * app is closed, and shows message notifications. Runs as a foreground service of type
 * "remoteMessaging"; the required ongoing notification uses a silent, minimised channel.
 */
public class NotificationService extends Service {
    private static final String TAG = "ChaparService";
    static final String CHANNEL_MESSAGES = "messages";
    static final String CHANNEL_CONNECTION = "connection";
    static final String ACTION_OPEN = "app.chapar.android.OPEN";
    static final String EXTRA_ACCOUNT = "account";
    static final String EXTRA_CONVERSATION = "conversation";
    private static final int SERVICE_NOTIFICATION_ID = 1;
    private static final long PING_SECONDS = 45;
    private static final long STALE_MS = 130_000;
    private static final long CACHE_MS = 10 * 60_000;
    private static final int LINES_KEPT = 6;

    /** Pending notification lines per account and conversation. */
    private static final Map<String, ArrayDeque<String>> LINES = new ConcurrentHashMap<>();

    private final OkHttpClient http = new OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build();
    private final Map<String, Connection> connections = new HashMap<>();
    private final Map<String, CachedConversation> conversations = new ConcurrentHashMap<>();
    private final Map<String, CachedSettings> settings = new ConcurrentHashMap<>();
    private final Random random = new Random();
    /** Single thread owning the connection map and reconnect timers. */
    private ScheduledExecutorService loop;
    /** REST lookups and notification building. */
    private ExecutorService io;
    private ConnectivityManager.NetworkCallback networkCallback;

    // ---------- public entry points ----------

    /** Starts or stops the service to match the saved accounts and the user's choice. */
    static void sync(Context context) {
        Context app = context.getApplicationContext();
        boolean wanted = NativeStore.backgroundEnabled(app)
                && !NativeStore.accounts(app).isEmpty()
                && notificationsAllowed(app);
        Intent intent = new Intent(app, NotificationService.class);
        if (!wanted) {
            app.stopService(intent);
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                app.startForegroundService(intent);
            } else {
                app.startService(intent);
            }
        } catch (RuntimeException error) {
            // Android may refuse to start a foreground service from the background
            // (for example right after an update); the next app launch retries.
            Log.w(TAG, "could not start service", error);
        }
    }

    static boolean notificationsAllowed(Context context) {
        if (Build.VERSION.SDK_INT >= 33
                && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return manager == null || Build.VERSION.SDK_INT < 24 || manager.areNotificationsEnabled();
    }

    static void createChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }
        NotificationChannel messages = new NotificationChannel(
                CHANNEL_MESSAGES, context.getString(R.string.channel_messages), NotificationManager.IMPORTANCE_HIGH);
        messages.setDescription(context.getString(R.string.channel_messages_description));
        messages.enableVibration(true);
        manager.createNotificationChannel(messages);
        NotificationChannel connection = new NotificationChannel(
                CHANNEL_CONNECTION, context.getString(R.string.channel_connection), NotificationManager.IMPORTANCE_MIN);
        connection.setDescription(context.getString(R.string.channel_connection_description));
        connection.setShowBadge(false);
        manager.createNotificationChannel(connection);
    }

    // ---------- service lifecycle ----------

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels(this);
        loop = Executors.newSingleThreadScheduledExecutor();
        io = Executors.newFixedThreadPool(2);
        loop.scheduleWithFixedDelay(this::keepAlive, PING_SECONDS, PING_SECONDS, TimeUnit.SECONDS);
        ConnectivityManager connectivity = getSystemService(ConnectivityManager.class);
        if (connectivity != null && Build.VERSION.SDK_INT >= 24) {
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    post(NotificationService.this::reconnectNow);
                }
            };
            try {
                connectivity.registerDefaultNetworkCallback(networkCallback);
            } catch (RuntimeException error) {
                networkCallback = null;
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification ongoing = ongoingNotification();
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(SERVICE_NOTIFICATION_ID, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
            } else {
                startForeground(SERVICE_NOTIFICATION_ID, ongoing);
            }
        } catch (RuntimeException error) {
            Log.w(TAG, "foreground start refused", error);
            stopSelf();
            return START_NOT_STICKY;
        }
        post(this::refresh);
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (networkCallback != null) {
            ConnectivityManager connectivity = getSystemService(ConnectivityManager.class);
            try {
                if (connectivity != null) {
                    connectivity.unregisterNetworkCallback(networkCallback);
                }
            } catch (RuntimeException ignored) {
                // Already unregistered.
            }
        }
        post(() -> {
            for (Connection connection : connections.values()) {
                connection.close();
            }
            connections.clear();
        });
        loop.shutdown();
        io.shutdown();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private Notification ongoingNotification() {
        Notification.Builder builder = builder(CHANNEL_CONNECTION)
                .setSmallIcon(R.drawable.ic_stat_chapar)
                .setContentTitle(getString(R.string.app_name))
                .setContentText(getString(R.string.service_running))
                .setOngoing(true)
                .setShowWhen(false)
                .setContentIntent(openIntent(null, null));
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_MIN);
        }
        return builder.build();
    }

    @SuppressWarnings("deprecation")
    private Notification.Builder builder(String channel) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, channel)
                : new Notification.Builder(this);
    }

    private PendingIntent openIntent(String accountId, String conversationId) {
        Intent intent = new Intent(this, MainActivity.class)
                .setAction(ACTION_OPEN)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (accountId != null) {
            intent.putExtra(EXTRA_ACCOUNT, accountId);
        }
        if (conversationId != null) {
            intent.putExtra(EXTRA_CONVERSATION, conversationId);
        }
        int code = (String.valueOf(accountId) + ":" + conversationId).hashCode();
        return PendingIntent.getActivity(this, code, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Runs on the connection thread; ignored once the service is shutting down. */
    private void post(Runnable task) {
        try {
            loop.execute(task);
        } catch (RejectedExecutionException ignored) {
            // Service destroyed.
        }
    }

    private void background(Runnable task) {
        try {
            io.execute(task);
        } catch (RejectedExecutionException ignored) {
            // Service destroyed.
        }
    }

    // ---------- connections (loop thread only) ----------

    private void refresh() {
        List<NativeStore.Account> accounts = NativeStore.accounts(this);
        Set<String> wanted = new HashSet<>();
        for (NativeStore.Account account : accounts) {
            wanted.add(account.key());
            if (!connections.containsKey(account.key())) {
                Connection connection = new Connection(account);
                connections.put(account.key(), connection);
                connection.open();
            }
        }
        for (String key : new HashSet<>(connections.keySet())) {
            if (!wanted.contains(key)) {
                Connection removed = connections.remove(key);
                if (removed != null) {
                    removed.close();
                }
            }
        }
        if (connections.isEmpty()) {
            stopSelf();
        }
    }

    private void reconnectNow() {
        for (Connection connection : connections.values()) {
            connection.reconnectSoon(0);
        }
    }

    private void keepAlive() {
        long now = System.currentTimeMillis();
        for (Connection connection : connections.values()) {
            connection.keepAlive(now);
        }
    }

    private long backoffMs(int attempt) {
        long seconds = Math.min(300, 2L << Math.min(attempt, 8));
        return seconds * 1000 + random.nextInt(2000);
    }

    /** One live WebSocket for one account. */
    private final class Connection extends WebSocketListener {
        final NativeStore.Account account;
        WebSocket socket;
        ScheduledFuture<?> retry;
        int attempt;
        long lastFrameAt;
        boolean closed;

        Connection(NativeStore.Account account) {
            this.account = account;
        }

        void open() {
            if (closed || socket != null) {
                return;
            }
            long cursor = NativeStore.cursor(NotificationService.this, account.id);
            String url = account.apiBase.replaceFirst("^http", "ws") + "/v2/live" + (cursor >= 0 ? "?since=" + cursor : "");
            Request request = new Request.Builder()
                    .url(url)
                    .header("Authorization", "Bearer " + account.token)
                    .header("Sec-WebSocket-Protocol", "chapar.v2")
                    .build();
            lastFrameAt = System.currentTimeMillis();
            socket = http.newWebSocket(request, this);
        }

        void close() {
            closed = true;
            if (retry != null) {
                retry.cancel(false);
            }
            if (socket != null) {
                socket.close(1000, "bye");
                socket = null;
            }
        }

        void reconnectSoon(long delayMs) {
            if (closed || socket != null) {
                return;
            }
            if (retry != null) {
                retry.cancel(false);
            }
            try {
                retry = loop.schedule(this::open, delayMs, TimeUnit.MILLISECONDS);
            } catch (RejectedExecutionException ignored) {
                // Service destroyed.
            }
        }

        void keepAlive(long now) {
            if (socket == null) {
                return;
            }
            if (now - lastFrameAt > STALE_MS) {
                // No pong for too long: the connection is dead even if TCP has not noticed.
                socket.cancel();
                return;
            }
            socket.send("ping");
        }

        private void dropped(WebSocket which, int code) {
            if (which != socket) {
                return;
            }
            socket = null;
            if (closed) {
                return;
            }
            if (code == 4001 || code == 401) {
                // Session revoked or expired: stop using this account.
                NativeStore.removeAccount(NotificationService.this, account.id);
                connections.remove(account.key());
                closed = true;
                if (connections.isEmpty()) {
                    stopSelf();
                }
                return;
            }
            reconnectSoon(backoffMs(attempt++));
        }

        private void handle(String text) {
            lastFrameAt = System.currentTimeMillis();
            if ("pong".equals(text)) {
                return;
            }
            try {
                JSONObject frame = new JSONObject(text);
                switch (frame.optString("type")) {
                    case "hello":
                        attempt = 0;
                        if (NativeStore.cursor(NotificationService.this, account.id) < 0) {
                            NativeStore.setCursor(NotificationService.this, account.id, frame.optLong("seq", 0));
                        }
                        break;
                    case "resync":
                        // Missed more than the server keeps: start from now.
                        NativeStore.clearCursor(NotificationService.this, account.id);
                        if (socket != null) {
                            socket.close(1000, "resync");
                        }
                        break;
                    case "event":
                        if (frame.has("seq")) {
                            long seq = frame.getLong("seq");
                            if (seq > NativeStore.cursor(NotificationService.this, account.id)) {
                                NativeStore.setCursor(NotificationService.this, account.id, seq);
                            }
                        }
                        JSONObject event = frame.getJSONObject("event");
                        background(() -> onEvent(account, event));
                        break;
                    default:
                        break;
                }
            } catch (JSONException error) {
                Log.w(TAG, "bad frame", error);
            }
        }

        @Override
        public void onMessage(WebSocket webSocket, String text) {
            post(() -> {
                if (webSocket == socket) {
                    handle(text);
                }
            });
        }

        @Override
        public void onClosing(WebSocket webSocket, int code, String reason) {
            webSocket.close(1000, null);
            post(() -> dropped(webSocket, code));
        }

        @Override
        public void onClosed(WebSocket webSocket, int code, String reason) {
            post(() -> dropped(webSocket, code));
        }

        @Override
        public void onFailure(WebSocket webSocket, Throwable error, Response response) {
            int code = response != null ? response.code() : 0;
            post(() -> dropped(webSocket, code));
        }
    }

    // ---------- events and notifications (io threads) ----------

    private void onEvent(NativeStore.Account account, JSONObject event) {
        try {
            String type = event.optString("type");
            String conversationId = event.optString("conversation_id");
            if ("conversation.updated".equals(type)) {
                conversations.remove(account.id + ":" + conversationId);
            } else if ("read".equals(type)) {
                if (account.id.equals(event.optString("account_id"))) {
                    cancel(account, conversationId);
                }
            } else if ("message.new".equals(type)) {
                JSONObject message = event.getJSONObject("message");
                if (!account.id.equals(message.optString("sender_id")) && !MainActivity.isInForeground()) {
                    notifyMessage(account, conversationId, message);
                }
            }
        } catch (JSONException | IOException | RuntimeException error) {
            Log.w(TAG, "event failed", error);
        }
    }

    private void notifyMessage(NativeStore.Account account, String conversationId, JSONObject message)
            throws IOException, JSONException {
        CachedConversation conversation = conversation(account, conversationId);
        if (conversation.mutedUntil > System.currentTimeMillis()) {
            return;
        }
        boolean previews = previews(account);
        String sender = conversation.names.containsKey(message.optString("sender_id"))
                ? conversation.names.get(message.optString("sender_id"))
                : "";
        String title = "group".equals(conversation.kind) && !sender.isEmpty()
                ? getString(R.string.sender_in_group, sender, conversation.title)
                : conversation.title;
        String body = body(message, conversation.secret, previews);

        String key = account.id + ":" + conversationId;
        ArrayDeque<String> lines = LINES.computeIfAbsent(key, k -> new ArrayDeque<>());
        int count;
        synchronized (lines) {
            lines.addLast("group".equals(conversation.kind) && !sender.isEmpty() ? sender + ": " + body : body);
            while (lines.size() > LINES_KEPT) {
                lines.removeFirst();
            }
            count = lines.size();
        }
        Notification.Builder builder = builder(CHANNEL_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_chapar)
                .setContentTitle(title)
                .setContentText(body)
                .setWhen(message.optLong("created_at", System.currentTimeMillis()))
                .setShowWhen(true)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setContentIntent(openIntent(account.id, conversationId));
        if (count > 1) {
            Notification.InboxStyle style = new Notification.InboxStyle();
            synchronized (lines) {
                for (String line : lines) {
                    style.addLine(line);
                }
            }
            builder.setStyle(style).setNumber(count);
        } else {
            builder.setStyle(new Notification.BigTextStyle().bigText(body));
        }
        if (NativeStore.accounts(this).size() > 1 && !account.username.isEmpty()) {
            builder.setSubText("@" + account.username);
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.notify(conversationId, account.id.hashCode(), builder.build());
        }
    }

    private String body(JSONObject message, boolean secret, boolean previews) {
        if (secret || message.has("encrypted")) {
            return getString(R.string.secret_message);
        }
        if (!previews) {
            return getString(R.string.new_message);
        }
        String text = message.isNull("text") ? "" : message.optString("text", "");
        JSONArray attachments = message.optJSONArray("attachments");
        String label = "";
        if (attachments != null && attachments.length() > 0) {
            String kind = attachments.optJSONObject(0) == null ? "file" : attachments.optJSONObject(0).optString("kind", "file");
            switch (kind) {
                case "photo":
                    label = getString(R.string.kind_photo);
                    break;
                case "video":
                    label = getString(R.string.kind_video);
                    break;
                case "audio":
                    label = getString(R.string.kind_audio);
                    break;
                case "voice":
                    label = getString(R.string.kind_voice);
                    break;
                default:
                    label = getString(R.string.kind_file);
                    break;
            }
        }
        if (text.length() > 200) {
            text = text.substring(0, 200) + "…";
        }
        if (!label.isEmpty() && !text.isEmpty()) {
            return label + " · " + text;
        }
        return !text.isEmpty() ? text : !label.isEmpty() ? label : getString(R.string.new_message);
    }

    private void cancel(NativeStore.Account account, String conversationId) {
        LINES.remove(account.id + ":" + conversationId);
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.cancel(conversationId, account.id.hashCode());
        }
    }

    // ---------- REST lookups (cached) ----------

    private static final class CachedConversation {
        long fetchedAt;
        String kind = "direct";
        String title = "";
        boolean secret;
        long mutedUntil;
        final Map<String, String> names = new HashMap<>();
    }

    private static final class CachedSettings {
        long fetchedAt;
        boolean previews = true;
    }

    private JSONObject get(NativeStore.Account account, String path) throws IOException, JSONException {
        Request request = new Request.Builder()
                .url(account.apiBase + path)
                .header("Authorization", "Bearer " + account.token)
                .build();
        try (Response response = http.newCall(request).execute()) {
            ResponseBody body = response.body();
            if (!response.isSuccessful() || body == null) {
                throw new IOException("HTTP " + response.code() + " for " + path);
            }
            return new JSONObject(body.string());
        }
    }

    private CachedConversation conversation(NativeStore.Account account, String id) throws IOException, JSONException {
        String key = account.id + ":" + id;
        CachedConversation cached = conversations.get(key);
        if (cached != null && System.currentTimeMillis() - cached.fetchedAt < CACHE_MS) {
            return cached;
        }
        JSONObject detail = get(account, "/v2/conversations/" + id);
        JSONObject view = detail.getJSONObject("conversation");
        CachedConversation fresh = new CachedConversation();
        fresh.fetchedAt = System.currentTimeMillis();
        fresh.kind = view.optString("kind", "direct");
        fresh.secret = view.optBoolean("secret", false);
        fresh.mutedUntil = view.isNull("muted_until") ? 0 : view.optLong("muted_until", 0);
        JSONObject peer = view.optJSONObject("peer");
        if ("direct".equals(fresh.kind) && peer != null) {
            fresh.title = peer.optString("display_name", getString(R.string.app_name));
        } else {
            fresh.title = view.isNull("title") ? getString(R.string.app_name) : view.optString("title");
        }
        JSONArray members = detail.optJSONArray("members");
        if (members != null) {
            for (int i = 0; i < members.length(); i++) {
                JSONObject member = members.optJSONObject(i);
                JSONObject person = member == null ? null : member.optJSONObject("account");
                if (person != null) {
                    fresh.names.put(person.optString("id"), person.optString("display_name"));
                }
            }
        }
        conversations.put(key, fresh);
        return fresh;
    }

    private boolean previews(NativeStore.Account account) {
        CachedSettings cached = settings.get(account.id);
        if (cached != null && System.currentTimeMillis() - cached.fetchedAt < CACHE_MS) {
            return cached.previews;
        }
        CachedSettings fresh = new CachedSettings();
        fresh.fetchedAt = System.currentTimeMillis();
        try {
            fresh.previews = get(account, "/v2/me/settings").optBoolean("push_previews", true);
        } catch (IOException | JSONException error) {
            fresh.previews = cached == null || cached.previews;
        }
        settings.put(account.id, fresh);
        return fresh.previews;
    }
}
