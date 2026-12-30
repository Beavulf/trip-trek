package by.net.guildledger.triptrek;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.pm.PackageManager;
import android.webkit.GeolocationPermissions;
import java.util.function.BooleanSupplier;

/** Разрешение только на открытой главной странице. Геопозиция не нужна для запуска приложения. */
final class ForegroundLocation {
    private final Activity activity;
    private final BooleanSupplier fullRoot;
    private GeolocationPermissions.Callback callback;
    private String origin;
    private AlertDialog prompt;
    private int sequence;
    private int request = -1;
    private boolean granted;

    ForegroundLocation(Activity activity, BooleanSupplier fullRoot) {
        this.activity = activity;
        this.fullRoot = fullRoot;
    }

    void ask(String source, GeolocationPermissions.Callback target) {
        if (!fullRoot.getAsBoolean() || callback != null ||
                !(BuildConfig.ORIGIN.equals(source) || (BuildConfig.ORIGIN + "/").equals(source))) {
            target.invoke(source, false, false);
            return;
        }
        callback = target;
        origin = source;
        prompt = new AlertDialog.Builder(activity)
                .setTitle("Определить ваше местоположение?")
                .setMessage("TripTrek использует координаты для выбранного действия. Можно разрешить примерное местоположение.")
                .setPositiveButton("Разрешить", (dialog, button) -> {
                    if (dialog != prompt) return;
                    prompt = null;
                    if (!fullRoot.getAsBoolean()) { cancel(); return; }
                    if (permitted()) { finish(true); return; }
                    request = 0x6000 + (++sequence & 0x0fff);
                    try {
                        activity.requestPermissions(new String[]{
                            Manifest.permission.ACCESS_COARSE_LOCATION,
                            Manifest.permission.ACCESS_FINE_LOCATION
                        }, request);
                    } catch (RuntimeException unavailable) { cancel(); }
                })
                .setNegativeButton("Без геопозиции", (dialog, button) -> { if (dialog == prompt) cancel(); })
                .setOnCancelListener(dialog -> { if (dialog == prompt) cancel(); })
                .show();
    }

    private boolean permitted() {
        return activity.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                activity.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    void result(int code, int[] results) {
        if (request < 0 || request != code || callback == null) return;
        request = -1;
        if (results.length == 0 || !permitted()) { cancel(); return; }
        // Системный диалог иногда отдаёт результат до onResume.
        granted = true;
        resume();
    }

    void resume() {
        if (granted && fullRoot.getAsBoolean()) finish(permitted());
    }

    private void finish(boolean allow) {
        GeolocationPermissions.Callback target = callback;
        String source = origin;
        hide();
        if (target != null) target.invoke(source, allow, false);
    }

    void cancel() { finish(false); }

    void hide() {
        if (prompt != null) prompt.dismiss();
        prompt = null;
        callback = null;
        origin = null;
        request = -1;
        granted = false;
    }
}
