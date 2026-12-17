/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
package io.github.abolfazlrwm.chapar;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** One immutable message attachment, one open destination. Never replay a local write failure. */
final class RangeDownload {
    private static final long MAX_SIZE = 32L * 1024 * 1024;
    private static final Pattern RANGE = Pattern.compile("bytes ([0-9]{1,9})-([0-9]{1,9})/([0-9]{1,9})");
    private static final int MAX_RETRIES = 5;

    interface Session {
        boolean active();
    }

    private RangeDownload() {}

    private static void waitBeforeRetry(int retry) throws IOException {
        try {
            Thread.sleep(500L << (retry - 1));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Download interrupted", e);
        }
    }

    private static long checkLength(Response response, long offset, long expected) throws IOException {
        ResponseBody body = response.body();
        if (body == null) throw new IOException("Missing body");
        long length = body.contentLength();
        long size;
        if (response.code() == 206) {
            Matcher match = RANGE.matcher(response.header("Content-Range", ""));
            if (!match.matches()) throw new IOException("Missing range");
            size = Long.parseLong(match.group(3));
            if (Long.parseLong(match.group(1)) != offset || Long.parseLong(match.group(2)) != size - 1) {
                throw new IOException("Unexpected range");
            }
        } else if (response.code() == 200 && offset == 0) {
            size = length;
        } else {
            throw new IOException("HTTP " + response.code());
        }
        if (size <= offset || size > MAX_SIZE || (expected >= 0 && expected != size)
                || (length >= 0 && length != size - offset)) {
            throw new IOException("Unexpected media size");
        }
        return size;
    }

    static void copy(OkHttpClient source, Request original, OutputStream out, Session session) throws IOException {
        OkHttpClient client = source.newBuilder().followRedirects(false).followSslRedirects(false)
                .retryOnConnectionFailure(false).build();
        byte[] buffer = new byte[64 * 1024];
        long offset = 0;
        long expected = -1;
        for (int attempt = 0; attempt <= MAX_RETRIES; attempt++) {
            if (attempt > 0) waitBeforeRetry(attempt);
            if (!session.active()) throw new IOException("Account changed");
            Request request = original.newBuilder().header("Accept-Encoding", "identity")
                    .header("Range", "bytes=" + offset + "-").build();
            Response result;
            try {
                result = client.newCall(request).execute();
            } catch (IOException offline) {
                continue;
            }
            try (Response response = result) {
                if (response.code() == 408 || (response.code() >= 500 && response.code() <= 599)) continue;
                expected = checkLength(response, offset, expected);
                InputStream in = response.body().byteStream();
                while (offset < expected) {
                    int count;
                    try {
                        count = in.read(buffer, 0, (int) Math.min(buffer.length, expected - offset));
                    } catch (IOException interrupted) {
                        break;
                    }
                    if (count <= 0) break;
                    if (!session.active()) throw new IOException("Account changed");
                    out.write(buffer, 0, count);
                    offset += count;
                }
                if (offset == expected) return;
            }
        }
        throw new IOException("Download incomplete");
    }
}
