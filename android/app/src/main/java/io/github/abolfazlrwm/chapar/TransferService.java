/*! Chapar background transfers · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
package io.github.abolfazlrwm.chapar;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/**
 * Keeps the app's process alive while the page transfers files with the app in the background,
 * and shows their progress. The page itself moves the bytes; this service only keeps Android
 * from stopping it and tells the person what is happening. When the app is fully closed the
 * transfer stops, and the page resumes kept transfers on the next launch.
 */
public class TransferService extends Service {
    static final String CHANNEL_ID = "chapar_transfers";
    static final int NOTIFICATION_ID = 4107;
    static final String EXTRA_COUNT = "count";
    static final String EXTRA_PERCENT = "percent";
    private static volatile boolean running;

    /** Called by the page through WebAppInterface. A count of zero stops the service. */
    static void update(Context context, int count, int percent) {
        if (context == null) return;
        Context app = context.getApplicationContext();
        if (count <= 0) {
            if (running) {
                try {
                    app.stopService(new Intent(app, TransferService.class));
                } catch (RuntimeException ignored) {
                }
            }
            running = false;
            return;
        }
        if (running) {
            // getSystemService(Class) needs Android 6; the app still supports Android 5.
            NotificationManager manager = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) manager.notify(NOTIFICATION_ID, build(app, count, percent));
            return;
        }
        Intent intent = new Intent(app, TransferService.class)
                .putExtra(EXTRA_COUNT, count)
                .putExtra(EXTRA_PERCENT, percent);
        try {
            ContextCompat.startForegroundService(app, intent);
            running = true;
        } catch (RuntimeException e) {
            // Android refuses a new foreground service from the background. The page keeps
            // transferring for as long as the process lives, and resumes after a restart.
            running = false;
        }
    }

    static boolean isRunning() {
        return running;
    }

    static Notification build(Context context, int count, int percent) {
        ensureChannel(context);
        int share = Math.max(0, Math.min(100, percent));
        Intent open = new Intent(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent content = PendingIntent.getActivity(context, 4107, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_notify)
                .setContentTitle(context.getString(R.string.transfer_title, count))
                .setContentText(context.getString(R.string.transfer_text, share))
                .setProgress(100, share, share == 0)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setShowWhen(false)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setContentIntent(content)
                .build();
    }

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID,
                context.getString(R.string.transfer_channel), NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        channel.setDescription(context.getString(R.string.transfer_channel_description));
        manager.createNotificationChannel(channel);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        int count = intent == null ? 0 : intent.getIntExtra(EXTRA_COUNT, 0);
        int percent = intent == null ? 0 : intent.getIntExtra(EXTRA_PERCENT, 0);
        Notification notification = build(this, Math.max(1, count), percent);
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0;
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type);
            running = true;
        } catch (RuntimeException e) {
            running = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        if (count <= 0) {
            running = false;
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    /** Android 15 limits data sync services; the page resumes kept transfers later. */
    @Override
    public void onTimeout(int startId, int foregroundServiceType) {
        running = false;
        stopSelf();
    }

    /** The page that moved the bytes left with the task. */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        running = false;
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
