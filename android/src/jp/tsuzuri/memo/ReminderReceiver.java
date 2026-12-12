package jp.tsuzuri.memo;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class ReminderReceiver extends BroadcastReceiver {
    private static final String ACTION = "jp.tsuzuri.memo.REMINDER";
    private static final String SNOOZE = "jp.tsuzuri.memo.SNOOZE";
    private static final String PREFS = "reminders";

    private static SharedPreferences storage(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static Uri soundUri(Context context, String sound) {
        switch (sound) {
            case "silent": return null;
            case "bell":
            case "chime":
                return Uri.parse("android.resource://" + context.getPackageName() + "/raw/" + sound);
            default: return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        }
    }

    static String status(Context context) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        if (!notifications.areNotificationsEnabled()) return "notifications";
        AlarmManager alarm = context.getSystemService(AlarmManager.class);
        return Build.VERSION.SDK_INT < 31 || alarm.canScheduleExactAlarms() ? "exact" : "approximate";
    }

    private static long occurrence(JSONObject item, long from) throws JSONException {
        long at = item.getLong("start");
        String repeat = item.optString("repeat");
        if (at >= from || repeat.isEmpty()) return at;
        java.time.ZoneId zone = java.time.ZoneId.systemDefault();
        java.time.ZonedDateTime start = java.time.Instant.ofEpochMilli(at).atZone(zone);
        java.time.ZonedDateTime now = java.time.Instant.ofEpochMilli(from).atZone(zone);
        java.time.temporal.ChronoUnit unit;
        switch (repeat) {
            case "month": unit = java.time.temporal.ChronoUnit.MONTHS; break;
            case "week": unit = java.time.temporal.ChronoUnit.WEEKS; break;
            case "day": unit = java.time.temporal.ChronoUnit.DAYS; break;
            default: return at;
        }
        long steps = unit.between(start.toLocalDate(), now.toLocalDate());
        long next = start.plus(steps, unit).toInstant().toEpochMilli();
        while (next < from) next = start.plus(++steps, unit).toInstant().toEpochMilli();
        return next;
    }

    static void replace(Context context, String value) throws JSONException {
        JSONObject incoming = new JSONObject(value);
        String space = incoming.getString("space");
        JSONArray requested = incoming.getJSONArray("reminders");
        SharedPreferences prefs = storage(context);
        JSONObject prior = new JSONObject(prefs.getString("pending", "{}"));
        JSONObject pending = new JSONObject();
        long now = System.currentTimeMillis();
        for (int i = 0; i < requested.length(); i++) {
            JSONObject reminder = requested.getJSONObject(i);
            String id = reminder.getString("id");
            if (!id.matches("[a-zA-Z0-9_-]{1,150}")) continue;
            long at = reminder.getLong("at");
            String key = space + "|" + id;
            JSONObject old = prior.optJSONObject(key);
            reminder.put("start", at);
            boolean same = old != null && old.optLong("start", old.optLong("at")) == at &&
                old.optString("repeat").equals(reminder.optString("repeat"));
            long when = same ? old.getLong("at") : occurrence(reminder, now);
            if ((same || when > now) && prefs.getLong("fired:" + key, 0) != when)
                pending.put(key, reminder.put("at", when));
            JSONObject snooze = prior.optJSONObject(key + ":later");
            if (snooze != null && snooze.optLong("start") == at) pending.put(key + ":later", snooze);
        }
        if (!prefs.edit().putString("pending", pending.toString()).commit())
            throw new JSONException("Could not save alarms");
        refresh(context);
    }

    static void refresh(Context context) {
        SharedPreferences prefs = storage(context);
        AlarmManager alarm = context.getSystemService(AlarmManager.class);
        PendingIntent tick = PendingIntent.getBroadcast(context, 1,
            new Intent(context, ReminderReceiver.class).setAction(ACTION),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        try {
            JSONObject pending = new JSONObject(prefs.getString("pending", "{}"));
            long next = Long.MAX_VALUE;
            long now = System.currentTimeMillis();
            SharedPreferences.Editor edit = prefs.edit();
            java.util.Iterator<String> keys = pending.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                JSONObject note = pending.getJSONObject(key);
                long at = note.getLong("at");
                if (at <= now) {
                    if (prefs.getLong("fired:" + key, 0) != at && !"notifications".equals(status(context))) {
                        notify(context, note, key);
                        edit.putLong("fired:" + key, at);
                    }
                    if (note.has("repeat") && note.has("start")) {
                        long following = occurrence(note, now + 1);
                        if (following > now) {
                            note.put("at", following);
                            next = Math.min(next, following);
                        } else keys.remove();
                    } else keys.remove();
                } else next = Math.min(next, at);
            }
            edit.putString("pending", pending.toString()).commit();
            if (next == Long.MAX_VALUE) {
                alarm.cancel(tick);
            } else {
                try {
                    if (Build.VERSION.SDK_INT >= 31 && !alarm.canScheduleExactAlarms()) {
                        alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, tick);
                    } else {
                        alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, tick);
                    }
                } catch (SecurityException e) {
                    alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, tick);
                }
            }
        } catch (JSONException e) {
            android.util.Log.e(PREFS, "Could not read alarms", e);
        }
    }

    private static void notify(Context context, JSONObject note, String key) throws JSONException {
        String sound = note.getString("sound");
        String channelId = "notes_" + sound;
        String label;
        switch (sound) {
            case "bell": label = "ベル"; break;
            case "chime": label = "チャイム"; break;
            case "silent": label = "音なし"; break;
            default: label = "端末の通知音";
        }
        NotificationChannel channel = new NotificationChannel(channelId, "リマインダー・" + label,
            "silent".equals(sound) ? NotificationManager.IMPORTANCE_LOW : NotificationManager.IMPORTANCE_DEFAULT);
        channel.setSound(soundUri(context, sound), new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(channel);

        Intent open = new Intent(context, MainActivity.class)
            .setData(Uri.parse("tsuzuri://reminder/" + Uri.encode(key)))
            .putExtra("note", note.getString("id"))
            .putExtra("space", key.substring(0, key.lastIndexOf('|')))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openNote = PendingIntent.getActivity(context, 0, open,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String base = key.endsWith(":later") ? key.substring(0, key.length()-6) : key;
        Notification.Builder builder = new Notification.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("綴りのリマインダー")
            .setContentText(note.getString("title"))
            .setWhen(note.getLong("at"))
            .setContentIntent(openNote)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setAutoCancel(true);
        for (int minutes : new int[] {10, 60}) {
            Intent later = new Intent(context, ReminderReceiver.class).setAction(SNOOZE)
                .setData(Uri.parse("tsuzuri://later/" + Uri.encode(base) + "/" + minutes))
                .putExtra("key", base).putExtra("minutes", minutes).putExtra("item", note.toString());
            PendingIntent action = PendingIntent.getBroadcast(context, minutes, later,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            builder.addAction(new Notification.Action.Builder(null, minutes == 10 ? "10分後" : "1時間後", action).build());
        }
        manager.notify(base, 1, builder.build());
    }

    @Override public void onReceive(Context context, Intent intent) {
        if (SNOOZE.equals(intent.getAction())) {
            try {
                String key = intent.getStringExtra("key");
                JSONObject item = new JSONObject(intent.getStringExtra("item"));
                item.remove("repeat");
                item.put("at", System.currentTimeMillis() + 60000L * intent.getIntExtra("minutes", 10));
                SharedPreferences prefs = storage(context);
                JSONObject pending = new JSONObject(prefs.getString("pending", "{}"));
                pending.put(key + ":later", item);
                prefs.edit().putString("pending", pending.toString()).commit();
                context.getSystemService(NotificationManager.class).cancel(key, 1);
            } catch (JSONException e) { return; }
        }
        refresh(context);
    }
}
