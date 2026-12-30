package by.net.guildledger.triptrek;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.webkit.*;
import java.util.ArrayList;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

/**
 * На одну прогулку — один порт, только у активного корня приложения.
 * Сервис никогда не получает cookie, участника, идентификатор поездки или дня.
 * Смена документа разрывает соединение и останавливает фоновую запись.
 */
final class WalkBridge {
    private static final String SCHEME = "triptrek-walk";
    private final Activity activity;
    private final WebView web;
    private final BooleanSupplier fullRoot;
    private WebMessagePort port;
    private AlertDialog prompt;
    private int sequence, request = -1;
    private boolean ready, accepted, started, terminal;
    private String latest;
    private final Runnable timeout = this::close;

    WalkBridge(Activity activity, WebView web, BooleanSupplier fullRoot) {
        this.activity = activity;
        this.web = web;
        this.fullRoot = fullRoot;
    }

    boolean intercept(WebResourceRequest req) {
        Uri uri = req.getUrl();
        if (!SCHEME.equalsIgnoreCase(uri.getScheme())) return false;
        // Запуск из iframe, с неактивной страницы или без касания игнорируем.
        if (!req.isForMainFrame() || !fullRoot.getAsBoolean() || !req.hasGesture() || req.isRedirect()
                || !"GET".equals(req.getMethod()) || !uri.toString().matches("triptrek-walk://start/[a-f0-9]{32}")) return true;
        if (terminal) close();
        if (port != null) return true;
        try {
            WebMessagePort[] pair = web.createWebMessageChannel();
            port = pair[0];
            port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override public void onMessage(WebMessagePort endpoint, WebMessage message) {
                    if (endpoint != port) return;
                    if ("stop".equals(message.getData())) { close(); return; }
                    if ("ready".equals(message.getData()) && !ready && fullRoot.getAsBoolean()) {
                        ready = true;
                        web.removeCallbacks(timeout);
                        confirm();
                    }
                }
            });
            web.postWebMessage(new WebMessage("triptrek:walk:" + uri.getLastPathSegment(),
                    new WebMessagePort[]{pair[1]}), Uri.parse(BuildConfig.ORIGIN));
            web.postDelayed(timeout, 7000);
        } catch (RuntimeException unavailable) { close(); }
        return true;
    }

    private void confirm() {
        prompt = new AlertDialog.Builder(activity)
                .setTitle("Считать расстояние при заблокированном экране?")
                .setMessage("При сворачивании приложения GPS продолжит работать. Остановить прогулку можно в уведомлении или на карте. Сохраняются только метры. Для записи нужны точное положение и уведомления.")
                .setPositiveButton("Начать", (dialog, button) -> {
                    if (dialog != prompt) return;
                    prompt = null;
                    if (!fullRoot.getAsBoolean()) { end("paused"); return; }
                    ArrayList<String> permissions = new ArrayList<>();
                    if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
                        permissions.add(Manifest.permission.ACCESS_COARSE_LOCATION);
                        permissions.add(Manifest.permission.ACCESS_FINE_LOCATION);
                    }
                    if (Build.VERSION.SDK_INT >= 33 && !granted(Manifest.permission.POST_NOTIFICATIONS))
                        permissions.add(Manifest.permission.POST_NOTIFICATIONS);
                    if (permissions.isEmpty()) { accepted = true; resume(); return; }
                    request = 0x7000 + (++sequence & 0x0fff);
                    try { activity.requestPermissions(permissions.toArray(new String[0]), request); }
                    catch (RuntimeException unavailable) { end("unavailable"); }
                })
                .setNegativeButton("Отмена", (dialog, button) -> { if (dialog == prompt) end("paused"); })
                .setOnCancelListener(dialog -> { if (dialog == prompt) end("paused"); })
                .show();
    }

    private boolean granted(String permission) {
        return activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    void result(int code, int[] grants) {
        if (request < 0 || code != request || port == null) return;
        request = -1;
        if (grants.length == 0) { end("paused"); return; }
        // Перед стартом location service Activity уже должна снова быть видимой.
        accepted = true;
        resume();
    }

    void resume() {
        if (port == null || !fullRoot.getAsBoolean()) return;
        if (!accepted || started || terminal) { send(); return; }
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) { end("denied"); return; }
        if (!WalkService.visibleNotice(activity)) { end("notifications"); return; }
        WebMessagePort target = port;
        ResultReceiver result = new ResultReceiver(new Handler(Looper.getMainLooper())) {
            @Override protected void onReceiveResult(int code, Bundle data) {
                if (port != target || terminal) return;
                if (code != 0) {
                    terminal = true;
                    started = false;
                }
                update(data.getString("state"), data.getInt("meters"));
            }
        };
        try {
            activity.startForegroundService(new Intent(activity, WalkService.class)
                    .putExtra("session", ++sequence).putExtra("receiver", result));
            started = true;
        } catch (RuntimeException unavailable) { end("unavailable"); }
    }

    private void end(String reason) {
        terminal = true;
        update(reason, 0);
    }

    private void update(String state, int meters) {
        // Абсолютный итог можно безопасно повторить после сворачивания.
        // Когда WebView неактивен, храним только последнее сообщение.
        latest = "{\"state\":" + JSONObject.quote(state) + ",\"meters\":" + meters + "}";
        send();
    }

    private void send() {
        if (port == null || latest == null || !fullRoot.getAsBoolean()) return;
        try { port.postMessage(new WebMessage(latest)); }
        catch (RuntimeException lost) { close(); }
    }

    void close() {
        web.removeCallbacks(timeout);
        if (started) activity.stopService(new Intent(activity, WalkService.class));
        if (prompt != null) prompt.dismiss();
        if (port != null) port.close();
        prompt = null;
        port = null;
        request = -1;
        ready = accepted = started = terminal = false;
        latest = null;
    }
}
