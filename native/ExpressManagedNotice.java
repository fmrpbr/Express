package com.fmrpbr.express.v2;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import java.util.Map;
import java.util.UUID;

final class ExpressManagedNotice {
    static final String MODE = "express-managed-v1";
    private static final String ACTION = "com.fmrpbr.express.v2.OPEN_NOTICE";
    private static final String PREFIX = "express-managed:";
    private static final String OWNER = "expressNoticeOwner";
    private static final String EXTRA = "expressNoticeData";
    private static final int ID = 3702;
    private static final String[] FIELDS = {"type", "orderId", "noticeId", "alertId", "offer"};

    private ExpressManagedNotice() {}

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("express_managed_notices", Context.MODE_PRIVATE);
    }

    static synchronized void bind(Context context, String owner, boolean courier) {
        SharedPreferences prefs = preferences(context);
        if (!owner.equals(prefs.getString("owner", ""))) {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            for (StatusBarNotification notice : manager.getActiveNotifications()) {
                if (notice.getTag() != null && notice.getTag().startsWith(PREFIX)) {
                    manager.cancel(notice.getTag(), ID);
                }
            }
        }
        prefs.edit().putString("owner", owner).putBoolean("courier", courier).apply();
    }

    static synchronized void showRemote(Context context, Map<String, String> data) {
        SharedPreferences prefs = preferences(context);
        String owner = data.get("owner");
        String id = data.get("notificationId");
        if (owner == null || owner.isEmpty() || !owner.equals(prefs.getString("owner", "")) ||
            id == null || !id.matches("[a-f0-9]{64}")) return;
        try {
            if (Long.parseLong(data.get("expiresAt")) <= System.currentTimeMillis()) return;
        } catch (NumberFormatException ignored) { return; }
        Bundle extra = new Bundle();
        for (String field : FIELDS) {
            if (data.containsKey(field)) extra.putString(field, data.get(field));
        }
        post(context, id, owner, data.get("title"), data.get("body"), data.get("category"), extra, prefs.getBoolean("courier", false));
    }

    static synchronized boolean showLocal(Context context, String title, String body, String category, JSObject data, boolean courier) {
        Bundle extra = new Bundle();
        if (data != null) {
            for (String field : FIELDS) {
                if (data.has(field)) extra.putString(field, data.optString(field));
            }
        }
        return post(context, UUID.randomUUID().toString(), preferences(context).getString("owner", ""),
            title, body, category, extra, courier);
    }

    private static boolean post(Context context, String id, String owner, String title, String body, String category, Bundle extra, boolean courier) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        boolean quiet = ExpressQuietHours.activeAt(System.currentTimeMillis());
        String channel = ExpressNotificationsPlugin.notificationChannel(context, category, courier, quiet);
        Intent launch = new Intent(context, MainActivity.class).setAction(ACTION)
            .setData(Uri.parse("express://notification/" + id))
            .putExtra(OWNER, owner).putExtra(EXTRA, extra)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE);
        String text = body == null ? "" : body;
        NotificationCompat.Builder alert = new NotificationCompat.Builder(context, channel)
            .setContentTitle(title == null ? "Express Entregas" : title)
            .setContentText(text).setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_express_notification).setColor(0xffed1726)
            .setPriority(NotificationCompat.PRIORITY_HIGH).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true).setOnlyAlertOnce(true).setContentIntent(tap);
        if (quiet) alert.setSilent(true);
        else if (Build.VERSION.SDK_INT < 26) alert.setSound(ExpressNotificationsPlugin.bell(context));
        try {
            context.getSystemService(NotificationManager.class).notify(PREFIX + id, ID, alert.build());
            return true;
        } catch (SecurityException ignored) { return false; }
    }

    static JSObject consumeTap(Context context, Intent intent) {
        if (intent == null || !ACTION.equals(intent.getAction())) return null;
        String owner = intent.getStringExtra(OWNER);
        Bundle data = intent.getBundleExtra(EXTRA);
        intent.removeExtra(OWNER);
        intent.removeExtra(EXTRA);
        if (data == null || owner == null || !owner.equals(preferences(context).getString("owner", ""))) return null;
        JSObject result = new JSObject();
        result.put("owner", owner);
        for (String field : FIELDS) {
            if (data.containsKey(field)) result.put(field, data.getString(field));
        }
        return result;
    }
}
