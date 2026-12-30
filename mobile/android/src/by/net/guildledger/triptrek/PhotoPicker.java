package by.net.guildledger.triptrek;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Process;
import android.provider.MediaStore;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class PhotoPicker {
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final long MIB = 1024L * 1024L;
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private static final int CAMERA_GRANT = READ | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static final String[] TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"};
    private final Activity activity;
    private ValueCallback<Uri[]> callback;
    private AlertDialog chooser;
    private File camera;
    private int limit;
    private Set<String> allowed;
    private int request;
    private volatile int generation;

    public PhotoPicker(Activity activity) {
        this.activity = activity;
        IO.execute(() -> {
            File[] old = PhotoProvider.folder(activity).listFiles();
            long cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L;
            if (old != null) for (File file : old) {
                if (file.isFile() && file.lastModified() < cutoff) file.delete();
            }
        });
    }

    public void open(ValueCallback<Uri[]> target, FileChooserParams params) {
        cancel();
        callback = target;
        if (activity.isFinishing() || activity.isDestroyed() ||
                (params.getMode() != FileChooserParams.MODE_OPEN &&
                        params.getMode() != FileChooserParams.MODE_OPEN_MULTIPLE)) {
            cancel();
            return;
        }
        allowed = new LinkedHashSet<>();
        for (String value : params.getAcceptTypes()) {
            if (value == null) continue;
            for (String item : value.split(",")) {
                String type = item.trim().toLowerCase(Locale.ROOT);
                if ("image/jpg".equals(type) || ".jpg".equals(type) || ".jpeg".equals(type)) type = "image/jpeg";
                for (String candidate : TYPES) {
                    if ("image/*".equals(type) || candidate.equals(type)) allowed.add(candidate);
                }
            }
        }
        if (allowed.isEmpty()) {
            message("Приложение принимает только фото. Для импорта других файлов откройте TripTrek в браузере.");
            cancel();
            return;
        }
        limit = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE ? 500 : 1;
        if (params.isCaptureEnabled() || !allowed.contains("image/jpeg")) {
            launch(params.isCaptureEnabled() && allowed.contains("image/jpeg"));
            return;
        }
        try {
            chooser = new AlertDialog.Builder(activity)
                    .setTitle("Добавить фото")
                    .setItems(new String[]{"Снять фото", "Выбрать на устройстве"}, (dialog, index) -> {
                        if (chooser != dialog) return;
                        chooser = null;
                        launch(index == 0);
                    })
                    .setNegativeButton("Отмена", null)
                    .setOnDismissListener(dialog -> {
                        // Запоздалое закрытие старого окна не отменяет новый выбор.
                        if (chooser == dialog) {
                            chooser = null;
                            cancel();
                        }
                    })
                    .create();
            chooser.show();
        } catch (RuntimeException unavailable) {
            cancel();
        }
    }

    private void launch(boolean capture) {
        if (activity.isFinishing() || activity.isDestroyed()) {
            cancel();
            return;
        }
        request = 0x4100 + (generation & 0x0fff);
        try {
            Intent intent;
            if (capture) {
                intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                camera = PhotoProvider.create(activity, "jpg");
                PhotoProvider.camera(camera, true);
                Uri output = PhotoProvider.uri(activity, camera);
                intent.putExtra(MediaStore.EXTRA_OUTPUT, output);
                intent.setClipData(ClipData.newRawUri("Фото", output));
                intent.addFlags(CAMERA_GRANT);
            } else {
                intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("image/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, allowed.toArray(new String[0]))
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, limit > 1);
            }
            activity.startActivityForResult(intent, request);
        } catch (IOException | RuntimeException error) {
            if (capture) {
                File unused = releaseCamera();
                if (unused != null) unused.delete();
                message("Камера недоступна. Выберите готовое фото.");
                launch(false);
            } else {
                message("Не удалось открыть выбор фото.");
                cancel();
            }
        }
    }

    private File releaseCamera() {
        File file = camera;
        camera = null;
        if (file != null) {
            PhotoProvider.camera(file, false);
            activity.revokeUriPermission(PhotoProvider.uri(activity, file), CAMERA_GRANT);
        }
        return file;
    }

    public void cancel() {
        generation++;
        request = -1;
        AlertDialog previousChooser = chooser;
        chooser = null;
        if (previousChooser != null && previousChooser.isShowing()) previousChooser.dismiss();
        File file = releaseCamera();
        if (file != null) file.delete();
        ValueCallback<Uri[]> previous = callback;
        callback = null;
        if (previous != null) previous.onReceiveValue(null);
    }

    public void result(int requestCode, int resultCode, Intent data) {
        if (request < 0 || requestCode != request || callback == null) return;
        if (resultCode != Activity.RESULT_OK) {
            cancel();
            return;
        }
        request = -1;
        LinkedHashSet<Uri> selected = new LinkedHashSet<>();
        try {
            // Камера пишет в заранее выделенный файл. Возвращённый ею URI не используем.
            if (camera == null && data != null && (data.getFlags() & READ) != 0) {
                ClipData clips = data.getClipData();
                if (clips != null) {
                    if (clips.getItemCount() > limit) {
                        message("Выберите до " + limit + " фото за раз.");
                        cancel();
                        return;
                    }
                    for (int i = 0; i < clips.getItemCount(); i++) selected.add(clips.getItemAt(i).getUri());
                } else selected.add(data.getData());
            }
        } catch (RuntimeException invalid) {
            cancel();
            return;
        }
        File capture = releaseCamera();
        int token = generation;
        Set<String> types = allowed;
        if (selected.size() > 5) message("Проверяем выбранные фото…");
        IO.execute(() -> {
            ArrayList<File> files = new ArrayList<>();
            long remaining = 512 * MIB;
            int total = capture != null ? 1 : selected.size();
            if (capture != null) selected.add(null);
            for (Uri item : selected) {
                if (token != generation || remaining <= 0) break;
                try (InputStream input = capture != null ? new FileInputStream(capture) : openExternal(item)) {
                    File file = copyImage(input, Math.min(64 * MIB, remaining), token, types);
                    remaining -= file.length();
                    files.add(file);
                } catch (IOException | RuntimeException ignored) {
                    // При отказе облачного провайдера оставляем доступными остальные снимки.
                }
            }
            if (capture != null) capture.delete();
            activity.runOnUiThread(() -> {
                if (token != generation || activity.isFinishing() || activity.isDestroyed()) {
                    IO.execute(() -> { for (File file : files) file.delete(); });
                    if (token == generation) cancel();
                    return;
                }
                Uri[] result = new Uri[files.size()];
                for (int i = 0; i < result.length; i++) result[i] = PhotoProvider.uri(activity, files.get(i));
                if (result.length == 0) message("Не удалось прочитать фото. Проверьте формат и свободное место.");
                else if (result.length < total) message("Принято фото " + result.length + " из " + total + ". Проверьте выбор.");
                ValueCallback<Uri[]> target = callback;
                callback = null;
                target.onReceiveValue(result.length == 0 ? null : result);
            });
        });
    }

    private InputStream openExternal(Uri uri) throws IOException {
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null ||
                uri.getAuthority().contains("@") ||
                (activity.getPackageName() + ".photos").equalsIgnoreCase(uri.getAuthority()) ||
                activity.checkUriPermission(uri, Process.myPid(), Process.myUid(), READ) != PackageManager.PERMISSION_GRANTED)
            throw new IOException();
        InputStream input = activity.getContentResolver().openInputStream(uri);
        if (input == null) throw new IOException();
        return input;
    }

    // Проверяем содержимое копии, которую получит WebView. Не доверяем расширению,
    // MIME провайдера или повторному чтению URI стороннего приложения.
    private File copyImage(InputStream input, long limit, int token, Set<String> types) throws IOException {
        File file = PhotoProvider.create(activity, "part");
        try {
            limit = Math.min(limit, file.getUsableSpace() - 32 * MIB);
            try (FileOutputStream stream = new FileOutputStream(file)) {
                byte[] chunk = new byte[65536];
                int n;
                while ((n = input.read(chunk)) != -1) {
                    if (token != generation || n <= 0 || (limit -= n) < 0) throw new IOException();
                    stream.write(chunk, 0, n);
                }
            }
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(file.getPath(), options);
            if (options.outWidth < 1 || options.outHeight < 1 || options.outMimeType == null ||
                    (long) options.outWidth * options.outHeight > 100_000_000L ||
                    !types.contains(options.outMimeType)) throw new IOException();
            String ext = options.outMimeType.substring(6);
            File published = new File(file.getParentFile(), file.getName().replace(".part", "." + ("jpeg".equals(ext) ? "jpg" : ext)));
            if (!file.renameTo(published)) throw new IOException();
            return published;
        } finally {
            if (file.exists()) file.delete();
        }
    }

    private void message(String text) {
        Toast.makeText(activity, text, Toast.LENGTH_LONG).show();
    }
}
