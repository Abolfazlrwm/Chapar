/*! Copyright (c) 2026 DarkPoesidon. Abraneh: https://github.com/DarkPoesidon/Abraneh. PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
package io.github.abolfazlrwm.chapar;

import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.widget.Toast;
import androidx.annotation.RequiresApi;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import okhttp3.Request;

/** Saves a chat file to Downloads with the session's token. WebView can't save the page's blobs. */
final class FileDownload {
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    private FileDownload() {
    }

    static void start(Context context, String url, String name, String mime, String token) {
        Context app = context.getApplicationContext();
        String safeName = name.replaceAll("[/\\\\\\p{Cntrl}]", "_");
        EXECUTOR.execute(() -> {
            Handler main = new Handler(Looper.getMainLooper());
            try {
                Uri saved = fetch(app, url, safeName, mime, token);
                main.post(() -> finished(app, saved, safeName, mime));
            } catch (IOException | RuntimeException e) {
                main.post(() -> Toast.makeText(app, app.getString(R.string.download_failed), Toast.LENGTH_LONG).show());
            }
        });
    }

    private static Uri fetch(Context context, String url, String name, String mime, String token) throws IOException {
        if (name.isEmpty() || name.equals(".") || name.equals("..")) name = "download";
        Request request = new Request.Builder().url(url).header("Authorization", "Bearer " + token).build();
        SharedPreferences prefs = context.getSharedPreferences(ServerConfigActivity.PREFS_NAME, Context.MODE_PRIVATE);
        RangeDownload.Session session = () -> !token.isEmpty() && token.equals(prefs.getString(ServerConfigActivity.KEY_AUTH_TOKEN, ""));
        return save(context, name, mime, out -> RangeDownload.copy(ProxySettings.client(context), request, out, session));
    }

    interface Writer {
        void copy(OutputStream out) throws IOException;
    }

    static void failed(Context context) {
        new Handler(Looper.getMainLooper()).post(() ->
                Toast.makeText(context, context.getString(R.string.download_failed), Toast.LENGTH_LONG).show());
    }

    /** Publish a verified, complete private file. Never launch an activity from a background job. */
    static void publish(Context context, File file, String name, String mime, RangeDownload.Session session) throws IOException {
        String safeName = name.replaceAll("[/\\\\\\p{Cntrl}]", "_");
        Uri saved = save(context, safeName, mime, out -> {
            try (FileInputStream input = new FileInputStream(file)) {
                byte[] buffer = new byte[65536];
                int n;
                while ((n = input.read(buffer)) != -1) {
                    if (!session.active()) throw new IOException("Session ended");
                    out.write(buffer, 0, n);
                }
            }
        });
        if (saved != null) new Handler(Looper.getMainLooper()).post(() -> Toast.makeText(context,
                context.getString(R.string.download_saved, safeName), Toast.LENGTH_LONG).show());
    }

    private static Uri save(Context context, String name, String mime, Writer writer) throws IOException {
        if (name.isEmpty() || name.equals(".") || name.equals("..")) name = "download";
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? toMediaStore(context, name, mime, writer)
                : toAppFolder(context, name, writer);
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private static Uri toMediaStore(Context context, String name, String mime, Writer writer) throws IOException {
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("No download entry");
        try {
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) throw new IOException("No output");
                writer.copy(out);
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            if (resolver.update(uri, values, null, null) != 1) throw new IOException("Cannot publish download");
            return uri;
        } catch (IOException | RuntimeException error) {
            resolver.delete(uri, null, null);
            throw error;
        }
    }

    /** Before Android 10, avoid a storage permission and never overwrite an earlier download. */
    private static Uri toAppFolder(Context context, String name, Writer writer) throws IOException {
        File folder = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (folder == null) throw new IOException("No storage");
        File file = new File(folder, name);
        for (int n = 1; !file.createNewFile(); n++) {
            if (n > 1000) throw new IOException("No free file name");
            file = new File(folder, n + "-" + name);
        }
        try {
            try (OutputStream out = new FileOutputStream(file)) {
                writer.copy(out);
            }
            return FileProvider.getUriForFile(context, context.getPackageName() + ".provider", file);
        } catch (IOException | RuntimeException error) {
            if (!file.delete()) file.deleteOnExit();
            throw error;
        }
    }

    private static void finished(Context context, Uri uri, String name, String mime) {
        Toast.makeText(context, context.getString(R.string.download_saved, name), Toast.LENGTH_LONG).show();
        if (mime.startsWith("image/")) return;
        Intent open = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(open);
        } catch (ActivityNotFoundException ignored) {
            // The file is saved; there is just no app for this type.
        }
    }
}
