/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
package io.github.abolfazlrwm.chapar;

import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;
import org.json.JSONObject;

/** Durable handoff. The scheduler receives only an opaque id; never bytes, URLs or a bearer token. */
public final class TransferWorker extends Worker {
    private static final int BLOCK = 192 * 1024;
    private static final long LIFE = TimeUnit.DAYS.toMillis(7);
    private static final Map<String, TransferEngine> running = new HashMap<>();
    private volatile TransferEngine engine;
    private long lastProgress;

    public TransferWorker(Context context, WorkerParameters parameters) {
        super(context, parameters);
    }

    private static SharedPreferences session(Context context) {
        return context.getSharedPreferences(ServerConfigActivity.PREFS_NAME, Context.MODE_PRIVATE);
    }

    private static SharedPreferences queue(Context context) {
        return context.getSharedPreferences("chapar_transfers_v1", Context.MODE_PRIVATE);
    }

    private static String hash(String value) {
        return TransferEngine.hash(value.getBytes(StandardCharsets.UTF_8));
    }

    private static File file(Context context, String id) {
        return new File(context.getNoBackupFilesDir(), "transfer-" + id);
    }

    private static JSONObject load(Context context, String id) throws JSONException {
        return new JSONObject(queue(context).getString(id, "{}"));
    }

    private static void save(Context context, String id, JSONObject row) throws IOException {
        if (!queue(context).edit().putString(id, row.toString()).commit()) throw new IOException("Queue write");
    }

    private static boolean current(Context context, JSONObject row, String token) {
        SharedPreferences prefs = session(context);
        return !token.isEmpty() && token.equals(prefs.getString(ServerConfigActivity.KEY_AUTH_TOKEN, ""))
                && hash(token).equals(row.optString("session"))
                && row.optString("user").equals(prefs.getString(ServerConfigActivity.KEY_USER_ID, ""))
                && UrlRules.sameOrigin(row.optString("origin"), prefs.getString(ServerConfigActivity.KEY_SERVER_URL, ""))
                && row.optLong("expires") > System.currentTimeMillis();
    }

    private static void cancel(Context context, String id) {
        TransferEngine task = running.remove(id);
        if (task != null) task.stop();
        WorkManager.getInstance(context).cancelUniqueWork("transfer:" + id);
    }

    private static void remove(Context context, String id) {
        cancel(context, id);
        queue(context).edit().remove(id).apply();
        file(context, id).delete();
    }

    static synchronized void purge(Context context) {
        for (String id : queue(context).getAll().keySet()) remove(context, id);
    }

    static synchronized void sweep(Context context) {
        String token = session(context).getString(ServerConfigActivity.KEY_AUTH_TOKEN, "");
        for (String id : queue(context).getAll().keySet()) {
            try {
                if (!current(context, load(context, id), token)) remove(context, id);
            } catch (JSONException corrupt) {
                remove(context, id);
            }
        }
    }

    private static void schedule(Context context, String id, JSONObject row) throws JSONException, IOException {
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(TransferWorker.class)
                .setInputData(new Data.Builder().putString("id", id).build())
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED)
                        .setRequiresStorageNotLow(true).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS).build();
        row.put("state", "queued").put("work", request.getId().toString());
        save(context, id, row);
        WorkManager.getInstance(context).enqueueUniqueWork("transfer:" + id, ExistingWorkPolicy.REPLACE, request);
    }

    // WebView invokes the interface on its own bridge thread. No network calls here.
    static synchronized String command(Context context, String token, String json) {
        try {
            if (token == null || json == null || json.length() > 280000) return "";
            JSONObject req = new JSONObject(json);
            String action = req.getString("action");
            String origin = req.getString("origin"), user = req.getString("user");
            String normalized = okhttp3.HttpUrl.get(origin).newBuilder().username("").password("")
                    .query(null).fragment(null).encodedPath("/").build().toString();
            if (!origin.startsWith("https://") || user.isEmpty() || !normalized.equals(origin + "/")) return "";
            JSONObject identity = new JSONObject().put("origin", origin).put("user", user)
                    .put("session", hash(token)).put("expires", System.currentTimeMillis() + LIFE);
            if (!current(context, identity, token)) return "";
            if (action.equals("purge")) {
                purge(context);
                return "{}";
            }
            String chat = req.getString("chat"), key = req.getString("key");
            boolean up = req.getBoolean("up"), export = req.optBoolean("export");
            if (!UrlRules.isChatId(chat) || !UrlRules.isChatId(key) || (export && up)) return "";
            String id = hash(origin + "|" + user + "|" + chat + "|" + key + "|" + up + "|" + export);
            JSONObject row = load(context, id);
            if (action.equals("remove")) {
                if (row.length() > 0) remove(context, id);
                return "{}";
            }
            File bytes = file(context, id);
            if (action.equals("open")) {
                int size = req.getInt("size");
                if (size < 1 || size > TransferEngine.MAX) return "";
                if (!current(context, row, token) || row.optInt("size") != size) {
                    if (row.length() > 0) remove(context, id);
                    if (queue(context).getAll().size() >= 32 || context.getFilesDir().getUsableSpace() < size + 4194304L) return "";
                    String query = req.optString("query"), mime = req.optString("mime");
                    if (query.length() > 8192 || mime.length() > 255) return "";
                    row = identity.put("chat", chat).put("key", key).put("up", up).put("size", size)
                            .put("query", query).put("mime", mime).put("album", req.optBoolean("album"))
                            .put("probe", req.optBoolean("probe")).put("state", "copy");
                    if (export) row.put("name", req.getString("name"));
                    if (bytes.exists() && !bytes.delete()) return "";
                    save(context, id, row);
                }
                if (export && (row.getString("state").equals("copy") || row.getString("state").equals("failed"))) {
                    schedule(context, id, row);
                    return "{}";
                }
            } else if (!current(context, row, token)) return "";
            String state = row.getString("state");
            int size = row.getInt("size");
            if (action.equals("write") && state.equals("copy")) {
                byte[] block = Base64.decode(req.getString("bytes"), Base64.NO_WRAP);
                try (RandomAccessFile out = new RandomAccessFile(bytes, "rw")) {
                    long offset = out.length();
                    if (offset != req.getInt("offset") || block.length > BLOCK || offset + block.length > size) return "";
                    out.seek(offset);
                    out.write(block);
                    if (out.length() == size) out.getFD().sync();
                }
            } else if (action.equals("read") && !up && state.equals("complete")) {
                int offset = req.getInt("offset");
                if (offset < 0 || offset >= size || bytes.length() != size) return "";
                byte[] block = new byte[Math.min(BLOCK, size - offset)];
                try (RandomAccessFile in = new RandomAccessFile(bytes, "r")) {
                    in.seek(offset);
                    in.readFully(block);
                }
                return new JSONObject().put("bytes", Base64.encodeToString(block, Base64.NO_WRAP)).toString();
            } else if (action.equals("pause") && (state.equals("queued") || state.equals("retry"))) {
                row.put("state", "paused").put("work", "");
                save(context, id, row);
                cancel(context, id);
            } else if (action.equals("start") && (state.equals("copy") || state.equals("paused") || state.equals("failed"))) {
                if (up && bytes.length() != size) return "";
                schedule(context, id, row);
            } else if (action.equals("open") && (state.equals("queued") || state.equals("retry")) && !running.containsKey(id)) {
                // Repair an interrupted handoff (process died between metadata commit and enqueue).
                schedule(context, id, row);
            }
            return new JSONObject().put("state", row.getString("state")).put("copied", bytes.length())
                    .put("done", up ? row.optLong("done") : bytes.length()).put("status", row.optInt("status"))
                    .put("result", row.optJSONObject("result")).toString();
        } catch (Exception unavailable) {
            return "";
        }
    }

    private boolean owns(Context context, String id, JSONObject row, String token) {
        return !isStopped() && running.get(id) == engine && current(context, row, token);
    }

    @Override public void onStopped() {
        TransferEngine task = engine;
        if (task != null) task.stop();
    }

    @Override public Result doWork() {
        Context context = getApplicationContext();
        String id = getInputData().getString("id");
        if (id == null || !id.matches("[0-9a-f]{64}")) return Result.failure();
        NotificationManager notices = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        String tag = getId().toString();
        String token = session(context).getString(ServerConfigActivity.KEY_AUTH_TOKEN, "");
        try {
            JSONObject row;
            synchronized (TransferWorker.class) {
                row = load(context, id);
                if (!tag.equals(row.optString("work")) || isStopped()) return Result.success();
                if (!current(context, row, token)) {
                    remove(context, id);
                    return Result.failure();
                }
                engine = new TransferEngine(ProxySettings.client(context), token);
                TransferEngine previous = running.put(id, engine);
                if (previous != null) previous.stop();
            }
            boolean export = row.has("name");
            try {
                boolean probe = row.optBoolean("probe") || getRunAttemptCount() > 0;
                row.put("probe", true).put("state", "queued");
                JSONObject result = engine.run(row, file(context, id), probe, done -> {
                    synchronized (TransferWorker.class) {
                        if (!owns(context, id, row, token)) throw new IOException("No longer active");
                        long now = System.currentTimeMillis();
                        if (now - lastProgress < 750) return;
                        lastProgress = now;
                        try {
                            row.put("done", done);
                            queue(context).edit().putString(id, row.toString()).apply();
                            int percent = (int) (done * 100 / row.optInt("size"));
                            if (notices != null) notices.notify(tag, 4108, TransferService.build(context, 1, percent));
                        } catch (JSONException | RuntimeException ignored) {
                            // A denied notification permission does not cancel a transfer.
                        }
                    }
                });
                synchronized (TransferWorker.class) {
                    if (!owns(context, id, row, token)) return Result.failure();
                    if (!export) {
                        row.put("state", "complete").put("work", "").put("result", result).put("done", row.getInt("size"));
                        save(context, id, row);
                        if (row.getBoolean("up")) file(context, id).delete();
                        return Result.success();
                    }
                }
                FileDownload.publish(context, file(context, id), row.getString("name"), row.getString("mime"),
                        () -> !isStopped() && current(context, row, token));
                synchronized (TransferWorker.class) {
                    if (owns(context, id, row, token)) {
                        queue(context).edit().remove(id).apply();
                        file(context, id).delete();
                    }
                }
                return Result.success();
            } catch (IOException | JSONException | IllegalArgumentException error) {
                synchronized (TransferWorker.class) {
                    if (!owns(context, id, row, token)) return Result.failure();
                    boolean retry = error instanceof IOException && !(error instanceof TransferEngine.Rejected)
                            && getRunAttemptCount() < 6;
                    int code = error instanceof TransferEngine.Rejected ? ((TransferEngine.Rejected) error).status : 0;
                    row.put("state", retry ? "retry" : "failed").put("status", code);
                    if (!retry) row.put("work", "");
                    save(context, id, row);
                    if (export && !retry) FileDownload.failed(context);
                    return retry ? Result.retry() : Result.failure();
                }
            }
        } catch (IOException | JSONException invalid) {
            return Result.failure();
        } finally {
            synchronized (TransferWorker.class) {
                if (running.get(id) == engine) running.remove(id);
            }
            if (notices != null) notices.cancel(tag, 4108);
        }
    }
}
