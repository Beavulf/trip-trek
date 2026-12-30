package by.net.guildledger.triptrek;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.UUID;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/** У камеры временное право записи одного JPEG. Веб-страница получает отдельную копию для чтения. */
public final class PhotoProvider extends ContentProvider {
    private static final Set<String> writable = ConcurrentHashMap.newKeySet();

    static File folder(Context context) {
        return new File(context.getCacheDir(), "triptrek-photos");
    }

    static File create(Context context, String extension) throws IOException {
        File dir = folder(context);
        if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) throw new IOException();
        File file = new File(dir, UUID.randomUUID().toString() + "." + extension);
        if (!file.createNewFile()) throw new IOException();
        return file;
    }

    static Uri uri(Context context, File file) {
        return new Uri.Builder().scheme("content").authority(context.getPackageName() + ".photos")
                .appendPath(file.getName()).build();
    }

    static void camera(File file, boolean enabled) {
        if (enabled) writable.add(file.getName());
        else writable.remove(file.getName());
    }

    private File resolve(Uri uri) {
        Context context = getContext();
        String name = uri.getLastPathSegment();
        if (context == null || name == null ||
                !name.matches("[0-9a-f-]{36}\\.(jpg|png|webp|gif|heic|heif)")) return null;
        File file = new File(folder(context), name);
        return uri(context, file).equals(uri) && file.isFile() ? file : null;
    }

    @Override public boolean onCreate() { return true; }

    @Override public String getType(Uri uri) {
        File file = resolve(uri);
        if (file == null) return null;
        String name = file.getName();
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(name.lastIndexOf('.') + 1));
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        File file = resolve(uri);
        if (file == null) return null;
        if (projection == null) projection = new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(projection, 1);
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String column : projection) {
            if (OpenableColumns.DISPLAY_NAME.equals(column)) row.add(file.getName());
            else if (OpenableColumns.SIZE.equals(column)) row.add(file.length());
            else row.add(null);
        }
        return cursor;
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = resolve(uri);
        if (file == null) throw new FileNotFoundException();
        if ("r".equals(mode)) return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
        if (!writable.contains(file.getName()) ||
                !("w".equals(mode) || "wt".equals(mode) || "rw".equals(mode) || "rwt".equals(mode)))
            throw new FileNotFoundException();
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.parseMode(mode) & ~ParcelFileDescriptor.MODE_CREATE);
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
}
