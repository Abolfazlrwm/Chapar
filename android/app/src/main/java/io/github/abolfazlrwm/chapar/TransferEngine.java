/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
package io.github.abolfazlrwm.chapar;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.json.JSONException;
import org.json.JSONObject;

/** Network protocol shared with public/transfers.js. One attempt; WorkManager owns backoff. */
final class TransferEngine {
    static final int PART = 1024 * 1024;
    static final int MAX = 32 * PART;
    private final OkHttpClient client;
    private final String token;
    private volatile Call active;
    private volatile boolean stopped;

    interface Progress {
        void check(long done) throws IOException;
    }

    static final class Rejected extends IOException {
        private static final long serialVersionUID = 1L;
        final int status;
        Rejected(int status) {
            super("Transfer rejected: " + status);
            this.status = status;
        }
    }

    TransferEngine(OkHttpClient base, String token) {
        this.token = token;
        client = base.newBuilder().followRedirects(false).followSslRedirects(false)
                .retryOnConnectionFailure(false).readTimeout(120, TimeUnit.SECONDS)
                .writeTimeout(120, TimeUnit.SECONDS).build();
    }

    void stop() {
        stopped = true;
        Call call = active;
        if (call != null) call.cancel();
    }

    static String hash(byte[] bytes) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
            StringBuilder hex = new StringBuilder(64);
            for (byte b : digest) {
                hex.append(Character.forDigit((b >>> 4) & 15, 16));
                hex.append(Character.forDigit(b & 15, 16));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }

    private Response execute(Request.Builder request) throws IOException {
        active = client.newCall(request.header("Authorization", "Bearer " + token)
                .header("Accept-Encoding", "identity").build());
        if (stopped) throw new IOException("Stopped");
        Response response = active.execute();
        if (response.isSuccessful()) return response;
        int code = response.code();
        response.close();
        if (code == 408 || code == 429 || code >= 500) throw new IOException("Retry");
        throw new Rejected(code);
    }

    JSONObject run(JSONObject job, File file, boolean probe, Progress progress) throws IOException, JSONException {
        int size = job.getInt("size");
        String chat = job.getString("chat"), key = job.getString("key");
        if (size <= 0 || size > MAX || !UrlRules.isChatId(chat) || !UrlRules.isChatId(key)) throw new Rejected(0);
        boolean up = job.getBoolean("up");
        boolean album = job.optBoolean("album");
        boolean multipart = size > PART || album;
        HttpUrl.Builder path = HttpUrl.get(job.getString("origin")).newBuilder()
                .encodedPath("/api/chats/" + chat + (up && multipart ? "/transfers/" + key : "/media"))
                .query(null).fragment(null);
        try (RandomAccessFile data = new RandomAccessFile(file, up ? "r" : "rw")) {
            if (!up) {
                download(path.addPathSegment(key).build(), data, size, progress);
                return new JSONObject();
            }
            if (data.length() != size) throw new Rejected(0);
            HttpUrl url = path.build();
            int offset = 0, rewinds = 0;
            boolean verify = probe && multipart;
            while (true) {
                progress.check(offset);
                Request.Builder request = new Request.Builder().url(url);
                if (!verify) {
                    data.seek(offset);
                    byte[] part = new byte[Math.min(PART, size - offset)];
                    data.readFully(part);
                    HttpUrl.Builder target = url.newBuilder().encodedQuery(job.getString("query"));
                    if (multipart) {
                        target.setQueryParameter("offset", Integer.toString(offset))
                                .setQueryParameter("size", Integer.toString(size))
                                .setQueryParameter("sha256", hash(part));
                    }
                    request.url(target.build()).header("Content-Type", job.getString("mime"))
                            .post(RequestBody.create(part, null));
                }
                JSONObject reply;
                try (Response response = execute(request)) {
                    if (response.body().source().request(128 * 1024L)) throw new Rejected(0);
                    reply = new JSONObject(response.body().string());
                }
                JSONObject message = reply.optJSONObject("message");
                if (message != null) {
                    if (message.optString("id").isEmpty() || !chat.equals(message.optString("chatId"))
                            || !key.equals(message.optString("clientMsgId"))) throw new Rejected(0);
                    return message;
                }
                double next = reply.optDouble("offset", -1);
                if (album && reply.optBoolean("staged") && next == size) {
                    return new JSONObject().put("staged", true).put("clientMsgId", key).put("chatId", chat);
                }
                if (!multipart || next < 0 || next >= size || next % PART != 0
                        || (!verify && next <= offset && ++rewinds > 6)) throw new Rejected(0);
                offset = (int) next;
                verify = false;
            }
        }
    }

    private void download(HttpUrl url, RandomAccessFile data, int size, Progress progress) throws IOException {
        long done = data.length();
        if (done > size) throw new Rejected(0);
        progress.check(done);
        if (done == size) return;
        Request.Builder request = new Request.Builder().url(url);
        if (done > 0) request.header("Range", "bytes=" + done + "-");
        try (Response response = execute(request)) {
            String range = "bytes " + done + "-" + (size - 1) + "/" + size;
            long declared = response.body().contentLength();
            if (response.code() != (done == 0 ? 200 : 206)
                    || (done > 0 && !range.equals(response.header("Content-Range")))
                    || (declared >= 0 && declared != size - done)) throw new Rejected(0);
            InputStream input = response.body().byteStream();
            byte[] block = new byte[65536];
            data.seek(done);
            int count;
            while ((count = input.read(block)) != -1) {
                if (done + count > size) throw new Rejected(0);
                progress.check(done);
                data.write(block, 0, count);
                done += count;
            }
            if (done != size) throw new IOException("Short response");
            data.getFD().sync();
        }
    }
}
