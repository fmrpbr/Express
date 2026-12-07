package com.fmrpbr.express.v2;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.ContentResolver;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name="ExpressNotifications")
public class ExpressNotificationsPlugin extends Plugin {
    private static final String[] CATEGORIES = {"orders", "quotes", "reminders", "updates", "alerts"};
    private static final String OFFER = "courier_offers";
    private static final String QUIET_CHANNEL = "express_night_silent_v1";
    private static final String PREFERENCES = "express_notification_audio";
    private static final String BELL_DURATION = "bell_duration";
    private static final String SILENT_MODE = "ring_in_silent_mode";
    private static final String[] NAMES={"Novos pedidos", "Novas cotações", "Lembretes", "Atualizações de entregas", "Alertas operacionais"};
    private static final long[] STANDARD_VIBRATION = {0, 200, 100, 200};
    private static final long[] OFFER_VIBRATION = {0, 180, 80, 180, 80, 180, 260, 180, 80, 180};

    @PluginMethod public void bindOfferNotifications(PluginCall call) {
        String owner = call.getString("owner", "");
        boolean courier = Boolean.TRUE.equals(call.getBoolean("courier", true));
        ExpressOfferNotice.bind(getContext(), courier ? owner : "");
        ExpressManagedNotice.bind(getContext(), owner, courier);
        call.resolve();
    }

    @PluginMethod public void postAlert(PluginCall call) {
        if (ExpressManagedNotice.showLocal(getContext(), call.getString("title"), call.getString("body"),
            call.getString("category"), call.getObject("extra"), Boolean.TRUE.equals(call.getBoolean("courier")))) {
            call.resolve();
        } else call.reject("Permita as notificações do Express nas configurações do Android.");
    }

    @PluginMethod public void sampleOfferNotice(PluginCall call) {
        if (ExpressOfferNotice.sample(getContext(), call.getString("channelId", ""))) call.resolve();
        else call.reject("Ative as notificações do motoboy neste aparelho primeiro.");
    }

    @Override public void load() {
        routeOfferIntent(getActivity().getIntent());
        routeNotificationIntent(getActivity().getIntent());
    }

    @Override protected void handleOnNewIntent(Intent intent) {
        routeOfferIntent(intent);
        routeNotificationIntent(intent);
    }

    private void routeNotificationIntent(Intent intent) {
        JSObject result = ExpressManagedNotice.consumeTap(getContext(), intent);
        if (result != null) notifyListeners("managedNoticeAction", result, true);
    }

    private void routeOfferIntent(Intent intent) {
        if (intent == null || (!ExpressOfferNotice.ACCEPT.equals(intent.getAction()) &&
            !ExpressOfferNotice.OPEN.equals(intent.getAction()))) return;
        org.json.JSONObject notice = ExpressOfferNotice.matching(getContext(), intent);
        if (notice == null) return;
        JSObject result = new JSObject();
        result.put("accept", ExpressOfferNotice.ACCEPT.equals(intent.getAction()));
        result.put("owner", notice.optString("owner"));
        result.put("orderId", notice.optString("orderId"));
        result.put("noticeKey", notice.optString("noticeKey"));
        result.put("expiresAt", notice.optLong("expiresAt"));
        ExpressOfferNotice.dismiss(getContext(), intent);
        notifyListeners("offerAction", result, true);
    }

    static Uri bell(Context context) {
        return bell(context, bellDuration(context));
    }

    private static Uri bell(Context context, int duration) {
        String sound = duration == 0 ? "express_bell" : "express_bell_" + duration + "s";
        return Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + context.getPackageName() + "/raw/" + sound);
    }

    private static int bellDuration(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getInt(BELL_DURATION, 0);
    }

    private static boolean ringsInSilentMode(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getBoolean(SILENT_MODE, false);
    }

    private static String channelId(String category, boolean audible, int duration) {
        String version = duration == 0 ? "v2" : "v3_" + duration + "s";
        return "express_" + category + (audible ? "_audible_" : "_sound_") + version;
    }

    private static void createChannel(Context context, String category, String name, boolean audible, int duration, long[] vibration) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        String id = channelId(category, audible, duration);
        // Android owns the choices made for any channel that already exists.
        if (manager.getNotificationChannel(id) != null) return;

        String previousId = OFFER.equals(category) ? "express_courier_offers_v2" : "express_" + category + "_sound_v1";
        if (duration != 0) previousId = channelId(category, audible, bellDuration(context));
        if (previousId.equals(id)) previousId = channelId(category, audible, 0);
        NotificationChannel previous = manager.getNotificationChannel(previousId);
        if (audible && previous == null) previous = manager.getNotificationChannel(channelId(category, false, duration));
        int importance = previous == null ? NotificationManager.IMPORTANCE_HIGH : previous.getImportance();
        String displayName = duration == 0 ? name : name + " · " + duration + " s";
        if (audible) displayName += " · modo silencioso";
        NotificationChannel channel = new NotificationChannel(id, displayName, importance);
        channel.setDescription(audible
            ? "Usa o volume de alarmes e segue a configuração de Não perturbe."
            : "Avisos do Express Entregas. Escolha o toque desta categoria.");
        boolean preserveSound = previous != null && (previous.getSound() == null ||
            Build.VERSION.SDK_INT >= 30 && previous.hasUserSetSound());
        channel.setSound(preserveSound ? previous.getSound() : bell(context, duration), new AudioAttributes.Builder()
            .setUsage(audible ? AudioAttributes.USAGE_ALARM : AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        if (previous == null || previous.shouldVibrate()) {
            long[] previousPattern = previous != null ? previous.getVibrationPattern() : null;
            channel.setVibrationPattern(previousPattern == null ? vibration : previousPattern);
            channel.enableVibration(true);
        }
        channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }

    private static void prepareChannels(Context context, boolean courier, boolean audible, int duration) {
        if (Build.VERSION.SDK_INT < 26) return;
        for (int i = 0; i < CATEGORIES.length; i++) {
            createChannel(context, CATEGORIES[i], NAMES[i], audible, duration, STANDARD_VIBRATION);
        }
        if (courier) createChannel(context, OFFER, "Ofertas de corrida", audible, duration, OFFER_VIBRATION);
    }

    static String notificationChannel(Context context, String kind, boolean courier, boolean quiet) {
        if (quiet) {
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationManager manager = context.getSystemService(NotificationManager.class);
                if (manager.getNotificationChannel(QUIET_CHANNEL) == null) {
                    NotificationChannel channel = new NotificationChannel(QUIET_CHANNEL, "Avisos no horário silencioso", NotificationManager.IMPORTANCE_DEFAULT);
                    channel.setSound(null, null);
                    channel.enableVibration(false);
                    channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PRIVATE);
                    manager.createNotificationChannel(channel);
                }
            }
            return QUIET_CHANNEL;
        }
        int index = switch (kind == null ? "" : kind) {
            case "order" -> 0;
            case "quote" -> 1;
            case "reminder" -> 2;
            case "alert" -> 4;
            default -> 3;
        };
        boolean offer = courier && index == 0;
        boolean audible = ringsInSilentMode(context);
        String category = offer ? OFFER : CATEGORIES[index];
        int duration = bellDuration(context);
        if (Build.VERSION.SDK_INT >= 26) {
            createChannel(context, category, offer ? "Ofertas de corrida" : NAMES[index], audible, duration,
                offer ? OFFER_VIBRATION : STANDARD_VIBRATION);
        }
        return channelId(category, audible, duration);
    }

    static String offerChannel(Context context, String requested, boolean quiet) {
        return notificationChannel(context, requested.startsWith("express_reminders_") ? "reminder" : "order", true, quiet);
    }

    @PluginMethod public void prepare(PluginCall call) {
        try {
            Context context = getContext();
            boolean courier = Boolean.TRUE.equals(call.getBoolean("courier"));
            boolean audible = ringsInSilentMode(context);
            int duration = bellDuration(context);
            prepareChannels(context, courier, audible, duration);
            JSObject result = new JSObject();
            String schema = duration == 0
                ? (audible ? "sound-v2-audible" : "sound-v2")
                : (audible ? "sound-v3-audible-" : "sound-v3-") + duration + "s";
            result.put("notificationSchema", schema);
            result.put("offerSound", courier);
            result.put("managedAlerts", true);
            call.resolve(result);
        } catch (RuntimeException error) {
            call.reject("Não foi possível preparar os canais de notificação.");
        }
    }

    @PluginMethod public void setBellDuration(PluginCall call) {
        Integer duration = call.getInt("duration");
        if (duration == null || (duration != 0 && duration != 1 && duration != 3)) {
            call.reject("Escolha uma duração válida para a campainha.");
            return;
        }
        try {
            Context context = getContext();
            boolean courier = Boolean.TRUE.equals(call.getBoolean("courier"));
            prepareChannels(context, courier, false, duration);
            if (ringsInSilentMode(context)) prepareChannels(context, courier, true, duration);
            context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit().putInt(BELL_DURATION, duration).apply();
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Não foi possível alterar a duração da campainha.");
        }
    }

    @PluginMethod public void setSilentMode(PluginCall call) {
        if (Build.VERSION.SDK_INT < 26) {
            call.reject("Esta opção requer Android 8 ou mais recente.");
            return;
        }
        Context context = getContext();
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled"));
        boolean courier = Boolean.TRUE.equals(call.getBoolean("courier"));
        try {
            // Prepare the ordinary channels first to inherit the user's existing sound choices.
            int duration = bellDuration(context);
            prepareChannels(context, courier, false, duration);
            if (enabled) prepareChannels(context, courier, true, duration);
            context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit().putBoolean(SILENT_MODE, enabled).apply();
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Não foi possível alterar o toque no modo silencioso.");
        }
    }

    @PluginMethod public void status(PluginCall call){
        try{
            Context context=getContext();
            NotificationManager manager=(NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);
            AudioManager audio=(AudioManager)context.getSystemService(Context.AUDIO_SERVICE);
            PowerManager power=(PowerManager)context.getSystemService(Context.POWER_SERVICE);
            JSObject result=new JSObject();
            boolean audible = ringsInSilentMode(context);
            int duration = bellDuration(context);
            result.put("bellDuration", duration);
            int stream = audible ? AudioManager.STREAM_ALARM : AudioManager.STREAM_NOTIFICATION;
            result.put("permission",NotificationManagerCompat.from(context).areNotificationsEnabled());
            result.put("silentModeSupported",Build.VERSION.SDK_INT >= 26);
            result.put("silentMode",audible);
            result.put("ringerMode",audio.getRingerMode());result.put("volume",audio.getStreamVolume(stream));
            result.put("maxVolume",audio.getStreamMaxVolume(stream));
            result.put("doNotDisturb",manager.getCurrentInterruptionFilter()!=NotificationManager.INTERRUPTION_FILTER_ALL);
            result.put("batteryOptimized",!power.isIgnoringBatteryOptimizations(context.getPackageName()));
            JSArray channels=new JSArray();
            if(Build.VERSION.SDK_INT>=26)for(int i=0;i<CATEGORIES.length;i++){
                boolean offer = i == 0 && Boolean.TRUE.equals(call.getBoolean("courier"));
                String id = channelId(offer ? OFFER : CATEGORIES[i], audible, duration);
                String name = offer ? "Ofertas de corrida" : NAMES[i];
                NotificationChannel channel=manager.getNotificationChannel(id);JSObject entry=new JSObject();
                entry.put("id",id);entry.put("name",name);entry.put("exists",channel!=null);
                entry.put("importance",channel==null?0:channel.getImportance());
                entry.put("sound",channel!=null&&channel.getSound()!=null);channels.put(entry);
            }
            result.put("channels",channels);call.resolve(result);
        }catch(Exception e){call.reject("Não foi possível conferir as configurações do Android.");}
    }
    @PluginMethod public void settings(PluginCall call){
        try{
            String channel = call.getString("channel", "");
            int duration = bellDuration(getContext());
            boolean audible = ringsInSilentMode(getContext());
            boolean known = channel.equals(channelId(OFFER, audible, duration));
            for (String category : CATEGORIES) {
                known |= channel.equals(channelId(category, audible, duration));
            }
            Intent intent;
            if(known&&Build.VERSION.SDK_INT>=26){intent=new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,getContext().getPackageName()).putExtra(Settings.EXTRA_CHANNEL_ID,channel);}
            else {intent=new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,getContext().getPackageName());}
            getActivity().startActivity(intent);call.resolve();
        }catch(Exception e){call.reject("Abra as notificações do Express nas configurações do Android.");}
    }

    @PluginMethod public void lockScreenSettings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_SETTINGS));
            call.resolve();
        } catch (RuntimeException ignored) {
            call.reject("Abra Configurações do Android e procure Notificações na tela de bloqueio.");
        }
    }
}
