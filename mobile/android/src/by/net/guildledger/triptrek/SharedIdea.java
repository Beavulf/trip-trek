package by.net.guildledger.triptrek;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;
import android.webkit.WebMessage;
import android.webkit.WebView;
import android.widget.Toast;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

/** До подтверждения в форме это только черновик. Не записываем текст в URL, Bundle или на диск. */
final class SharedIdea {
    private final Activity activity;
    private final WebView web;
    private final BooleanSupplier fullRoot;
    private final Runnable check = this::deliver;
    private AlertDialog preview;
    private String pending;
    private long deadline;

    SharedIdea(Activity activity, WebView web, BooleanSupplier fullRoot) {
        this.activity = activity;
        this.web = web;
        this.fullRoot = fullRoot;
    }

    void offer(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        activity.setIntent(new Intent(Intent.ACTION_MAIN));
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        if (pending != null || preview != null) {
            message("Сначала завершите добавление предыдущей идеи.");
            return;
        }
        String text = readText(intent);
        if (text == null) {
            message("Поделитесь текстом или ссылкой до 2000 знаков.");
            return;
        }
        preview = new AlertDialog.Builder(activity)
                .setTitle("Добавить в идеи поездки?")
                .setMessage("Участники увидят идею, только когда вы сохраните её в поездке.\n\n" + text)
                .setPositiveButton("Открыть черновик", (dialog, button) -> {
                    if (dialog != preview) return;
                    pending = "{\"type\":\"triptrek:idea\",\"text\":" + JSONObject.quote(text) + "}";
                    deadline = SystemClock.elapsedRealtime() + 120_000L;
                    if (!fullRoot.getAsBoolean()) web.loadUrl(BuildConfig.ORIGIN + "/?tab=itinerary");
                    web.post(check);
                })
                .setNegativeButton("Отмена", null)
                .setOnDismissListener(dialog -> { if (dialog == preview) preview = null; })
                .show();
    }

    private static String readText(Intent intent) {
        try {
            if (!"text/plain".equals(intent.getType()) || intent.getData() != null ||
                    intent.hasExtra(Intent.EXTRA_STREAM)) return null;
            CharSequence raw = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (raw == null || raw.length() > 2000) return null;
            String text = raw.toString().trim();
            return text.isEmpty() || text.indexOf('\0') >= 0 ? null : text;
        } catch (RuntimeException invalid) {
            return null;
        }
    }

    private void deliver() {
        String data = pending;
        if (data == null) return;
        if (SystemClock.elapsedRealtime() >= deadline) {
            clear();
            message("Не удалось открыть черновик. Войдите в поездку и поделитесь ещё раз.");
            return;
        }
        if (!fullRoot.getAsBoolean()) {
            web.postDelayed(check, 500);
            return;
        }
        // onPageFinished может опередить авторизацию и подключение обработчика React.
        web.evaluateJavascript("location.pathname === '/' && window.__tripIdeaReady === true", result -> {
            if (pending != data) return;
            if ("true".equals(result) && fullRoot.getAsBoolean() && SystemClock.elapsedRealtime() < deadline) {
                pending = null;
                web.postWebMessage(new WebMessage(data), Uri.parse(BuildConfig.ORIGIN));
            } else {
                web.postDelayed(check, 250);
            }
        });
    }

    void clear() {
        pending = null;
        web.removeCallbacks(check);
        if (preview != null) preview.dismiss();
        preview = null;
    }

    private void message(String text) {
        Toast.makeText(activity, text, Toast.LENGTH_LONG).show();
    }
}
