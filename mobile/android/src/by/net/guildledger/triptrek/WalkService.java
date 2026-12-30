package by.net.guildledger.triptrek;

import android.Manifest;
import android.app.*;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.*;
import java.time.LocalDate;
import java.util.Locale;

/** Одна явно начатая прогулка. После остановки приложения не запускается заново. */
public final class WalkService extends Service implements LocationListener {
    static final String CHANNEL = "walk_distance";
    private static final String STOP = "triptrek.walk.stop";
    private static final int NOTICE = 361;
    private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::check;
    private ResultReceiver receiver;
    private LocationManager gps;
    private WalkMeter meter;
    private LocalDate day;
    private int session;
    private long lastFix;
    private String previousText = "";

    static boolean visibleNotice(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled() && (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }

    private Notification notice(String text) {
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Intent stop = new Intent(this, WalkService.class).setAction(STOP).putExtra("session", session);
        PendingIntent action = PendingIntent.getService(this, session, stop, FLAGS);
        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.walk_notification)
                .setContentTitle("TripTrek · Прогулка")
                .setContentText(text)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setOngoing(true)
                // На новых версиях Android пользователь может смахнуть даже
                // постоянное уведомление. В этом случае тоже прекращаем запись.
                .setDeleteIntent(action)
                .setOnlyAlertOnce(true)
                .setContentIntent(PendingIntent.getActivity(this, 0, open, FLAGS))
                .addAction(new Notification.Action.Builder(null, "Остановить", action).build());
        if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return builder.build();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction())) {
            if (receiver == null) stopSelf();
            else if (intent == null || intent.getIntExtra("session", 0) == session) finish("paused");
            return START_NOT_STICKY;
        }
        if (receiver != null) return START_NOT_STICKY;
        receiver = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableExtra("receiver", ResultReceiver.class)
                : intent.getParcelableExtra("receiver");
        if (receiver == null) { stopSelf(); return START_NOT_STICKY; }
        session = intent.getIntExtra("session", 0);
        meter = new WalkMeter();
        day = LocalDate.now();
        lastFix = SystemClock.elapsedRealtime();
        try {
            NotificationManager notifications = getSystemService(NotificationManager.class);
            notifications.createNotificationChannel(new NotificationChannel(CHANNEL, "Счётчик прогулки", NotificationManager.IMPORTANCE_LOW));
            Notification first = notice("Ищем сигнал GPS…");
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTICE, first, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(NOTICE, first);
            gps = getSystemService(LocationManager.class);
            if (!visibleNotice(this)) finish("notifications");
            else if (!gps.isProviderEnabled(LocationManager.GPS_PROVIDER)) finish("gpsOff");
            else {
                gps.requestLocationUpdates(LocationManager.GPS_PROVIDER, 3000L, 0, this, Looper.getMainLooper());
                report("waiting");
                timer.postDelayed(tick, 15000);
            }
        } catch (SecurityException denied) { finish("denied"); }
        catch (RuntimeException unavailable) { finish("unavailable"); }
        return START_NOT_STICKY;
    }

    private boolean valid() {
        if (receiver == null) return false;
        if (!LocalDate.now().equals(day)) finish("expired");
        else if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) finish("denied");
        else if (!visibleNotice(this)) finish("notifications");
        return receiver != null;
    }

    private void check() {
        if (!valid()) return;
        long age = SystemClock.elapsedRealtime() - lastFix;
        if (age >= 180000) { finish("timeout"); return; }
        if (age >= 30000) report("weak");
        timer.postDelayed(tick, 15000);
    }

    @Override public void onLocationChanged(Location location) {
        if (!valid()) return;
        long now = SystemClock.elapsedRealtime();
        String status = meter.add(location.getLatitude(), location.getLongitude(), location.getAccuracy(),
                location.hasSpeed() ? location.getSpeed() : 0, location.getElapsedRealtimeNanos() / 1000000, now);
        if (!"weak".equals(status)) lastFix = now;
        report(status);
    }

    @Override public void onProviderDisabled(String provider) { finish("gpsOff"); }
    @Override public void onProviderEnabled(String provider) {}
    @Override public void onStatusChanged(String provider, int status, Bundle extras) {}

    private void report(String state) {
        int count = meter.meters();
        String distance = count < 1000 ? count + " м" : String.format(Locale.forLanguageTag("ru"), "%.2f км", count / 1000.0);
        String text = distance + switch (state) {
            case "weak" -> " · Слабый сигнал GPS";
            case "waiting" -> " · Ищем сигнал GPS";
            case "fast" -> " · Слишком быстро, участок пропущен";
            default -> " · Считаем пройденное";
        };
        if (!previousText.equals(text)) {
            previousText = text;
            try { getSystemService(NotificationManager.class).notify(NOTICE, notice(text)); }
            catch (RuntimeException unavailable) { finish("notifications"); return; }
        }
        send(state, false);
    }

    private void send(String state, boolean terminal) {
        Bundle bundle = new Bundle();
        bundle.putInt("meters", meter.meters());
        bundle.putString("state", state);
        receiver.send(terminal ? 1 : 0, bundle);
    }

    private void finish(String state) {
        if (receiver == null) return;
        timer.removeCallbacks(tick);
        if (gps != null) {
            try { gps.removeUpdates(this); } catch (RuntimeException ignored) {}
        }
        send(state, true);
        receiver = null;
        meter = null;
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }
    @Override public void onDestroy() { finish("paused"); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
