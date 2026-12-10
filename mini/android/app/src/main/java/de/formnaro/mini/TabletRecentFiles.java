package de.formnaro.mini;

import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps references to the last opened mini and CAD files without copying them.
 * The index and one PNG preview per entry live in the app-private directory.
 */
final class TabletRecentFiles {
    private static final Pattern ID = Pattern.compile("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");
    private static final String INDEX = "index.json";
    private static final String IMAGE_PREFIX = "data:image/png;base64,";
    private static final byte[] IMAGE_SIGNATURE =
            {(byte) 0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a};
    private static final int LIMIT = 3;
    private static final int NAME_LENGTH = 120;
    private static final int IMAGE_BYTES = 256 * 1024;
    private static final int IMAGE_SIDE = 512;
    private final File dir;
    private final ContentResolver resolver;

    TabletRecentFiles(File dir, ContentResolver resolver) {
        this.dir = dir;
        this.resolver = resolver;
    }

    static final class Entry {
        final Uri uri;
        final String name;
        final String kind;

        Entry(Uri uri, String name, String kind) {
            this.uri = uri;
            this.name = name;
            this.kind = kind;
        }
    }

    String remember(Uri uri, String name, String kind) throws IOException {
        if (uri == null) throw new IOException("Die Datei ist nicht lesbar.");
        String label = name == null ? "" : name.trim();
        if (label.isEmpty() || label.length() > NAME_LENGTH)
            throw new IOException("Der Name muss 1 bis 120 Zeichen haben.");
        if (!"mini".equals(kind) && !"cad".equals(kind)) throw new IOException("Unbekannte Dateiart.");
        boolean granted = grant(uri);
        if (!granted && !readable(uri)) throw new IOException("Die Datei ist nicht mehr lesbar.");
        String reference = uri.toString();
        JSONArray saved = read().optJSONArray("items");
        if (saved == null) saved = new JSONArray();
        String id = null;
        JSONArray items = new JSONArray();
        List<JSONObject> duplicates = new ArrayList<>();
        for (int i = 0; i < saved.length(); i++) {
            JSONObject item = saved.optJSONObject(i);
            if (item == null) continue;
            if (reference.equals(item.optString("uri"))) {
                if (id == null) id = item.optString("id");
                else duplicates.add(item);
                continue;
            }
            items.put(item);
        }
        boolean known = id != null && valid(id);
        if (!known) id = UUID.randomUUID().toString();
        try {
            JSONObject fresh = new JSONObject().put("id", id).put("uri", reference).put("name", label)
                    .put("kind", kind).put("openedAt", System.currentTimeMillis());
            JSONArray next = new JSONArray().put(fresh);
            for (int i = 0; i < items.length(); i++) next.put(items.optJSONObject(i));
            JSONArray kept = new JSONArray();
            for (int i = 0; i < next.length() && i < LIMIT; i++) kept.put(next.optJSONObject(i));
            write(new File(dir, INDEX),
                    new JSONObject().put("version", 1).put("items", kept).toString()
                            .getBytes(StandardCharsets.UTF_8));
            for (int i = LIMIT; i < next.length(); i++) discard(next.getJSONObject(i), kept);
            for (JSONObject duplicate : duplicates) discard(duplicate, kept);
            return id;
        } catch (IOException failure) {
            if (granted && !known) release(uri);
            throw failure;
        } catch (JSONException failure) {
            if (granted && !known) release(uri);
            throw new IOException("Zuletzt geöffnete Dateien konnten nicht gespeichert werden.", failure);
        }
    }

    JSONObject list() {
        try {
            JSONArray items = new JSONArray();
            JSONArray saved = read().optJSONArray("items");
            if (saved != null) {
                for (int i = 0; i < saved.length() && i < LIMIT; i++) {
                    JSONObject item = saved.optJSONObject(i);
                    if (item == null) continue;
                    String id = item.getString("id");
                    String image = readImage(id);
                    items.put(new JSONObject().put("id", id).put("name", item.getString("name"))
                            .put("kind", item.getString("kind"))
                            .put("openedAt", item.optLong("openedAt"))
                            .put("image", image == null ? JSONObject.NULL : image));
                }
            }
            return new JSONObject().put("items", items);
        } catch (JSONException failure) {
            return emptyList();
        }
    }

    Entry entry(String id) throws IOException {
        if (!valid(id)) throw new FileNotFoundException("Ungültige Kennung.");
        JSONObject item = find(id);
        if (item == null) throw new FileNotFoundException("Dieser Eintrag ist nicht mehr vorhanden.");
        Uri uri = Uri.parse(item.optString("uri"));
        if (!readable(uri)) throw new FileNotFoundException("Die Datei ist nicht mehr lesbar.");
        return new Entry(uri, item.optString("name"), item.optString("kind"));
    }

    void image(String id, String dataUrl) throws IOException {
        if (!valid(id)) throw new IOException("Ungültige Kennung.");
        if (find(id) == null) throw new IOException("Dieser Eintrag ist nicht mehr vorhanden.");
        write(imageFile(id), decode(dataUrl));
    }

    void remove(String id) throws IOException {
        if (!valid(id)) throw new IOException("Ungültige Kennung.");
        JSONArray saved = read().optJSONArray("items");
        if (saved == null) return;
        JSONObject removed = null;
        JSONArray kept = new JSONArray();
        try {
            for (int i = 0; i < saved.length(); i++) {
                JSONObject item = saved.optJSONObject(i);
                if (item == null) continue;
                if (id.equals(item.optString("id"))) {
                    if (removed == null) removed = item;
                    continue;
                }
                kept.put(item);
            }
            if (removed == null) return;
            write(new File(dir, INDEX),
                    new JSONObject().put("version", 1).put("items", kept).toString()
                            .getBytes(StandardCharsets.UTF_8));
        } catch (JSONException failure) {
            throw new IOException("Zuletzt geöffnete Dateien konnten nicht gespeichert werden.", failure);
        }
        discard(removed, kept);
    }

    private boolean grant(Uri uri) {
        try {
            resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            return true;
        } catch (RuntimeException failure) {
            // Nicht jeder Anbieter vergibt dauerhafte Rechte; dann zählt die aktuelle Lesbarkeit.
            return false;
        }
    }

    private void release(Uri uri) {
        try {
            resolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (RuntimeException ignored) {
        }
    }

    private boolean readable(Uri uri) {
        try (InputStream input = resolver.openInputStream(uri)) {
            return input != null;
        } catch (IOException | RuntimeException failure) {
            return false;
        }
    }

    /** A damaged or missing index yields an empty list instead of a crash. */
    private JSONObject read() {
        try {
            File file = new File(dir, INDEX);
            if (!file.isFile()) return new JSONObject();
            JSONObject saved = new JSONObject(
                    new String(new AtomicFile(file).readFully(), StandardCharsets.UTF_8));
            JSONArray entries = saved.optJSONArray("items");
            JSONArray items = new JSONArray();
            if (entries != null) {
                for (int i = 0; i < entries.length(); i++) {
                    JSONObject item = clean(entries.optJSONObject(i));
                    if (item != null) items.put(item);
                }
            }
            return new JSONObject().put("version", 1).put("items", items);
        } catch (Exception failure) {
            return new JSONObject();
        }
    }

    private static JSONObject clean(JSONObject item) {
        if (item == null) return null;
        try {
            String id = item.getString("id");
            String uri = item.getString("uri");
            String name = item.getString("name").trim();
            String kind = item.getString("kind");
            if (!valid(id) || uri.isEmpty() || name.isEmpty() || name.length() > NAME_LENGTH
                    || (!"mini".equals(kind) && !"cad".equals(kind))) return null;
            return new JSONObject().put("id", id).put("uri", uri).put("name", name).put("kind", kind)
                    .put("openedAt", item.optLong("openedAt"));
        } catch (JSONException failure) {
            return null;
        }
    }

    private JSONObject find(String id) {
        JSONArray items = read().optJSONArray("items");
        if (items == null) return null;
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && id.equals(item.optString("id"))) return item;
        }
        return null;
    }

    private static boolean contains(JSONArray items, String id) {
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && id.equals(item.optString("id"))) return true;
        }
        return false;
    }

    /** Releases the permission and removes the preview of an entry that is no longer listed. */
    private void discard(JSONObject item, JSONArray kept) {
        String uri = item.optString("uri");
        if (!uri.isEmpty() && !containsUri(kept, uri)) release(Uri.parse(uri));
        String id = item.optString("id");
        if (valid(id) && !contains(kept, id)) new AtomicFile(imageFile(id)).delete();
    }

    private static boolean containsUri(JSONArray items, String uri) {
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && uri.equals(item.optString("uri"))) return true;
        }
        return false;
    }

    private String readImage(String id) {
        if (!valid(id)) return null;
        File file = imageFile(id);
        if (!file.isFile() || file.length() > IMAGE_BYTES) return null;
        try {
            byte[] bytes = new AtomicFile(file).readFully();
            if (bytes.length < IMAGE_SIGNATURE.length || bytes.length > IMAGE_BYTES) return null;
            return IMAGE_PREFIX + Base64.encodeToString(bytes, Base64.NO_WRAP);
        } catch (IOException failure) {
            return null;
        }
    }

    private static byte[] decode(String dataUrl) throws IOException {
        if (dataUrl == null || dataUrl.length() <= IMAGE_PREFIX.length()
                || !dataUrl.regionMatches(true, 0, IMAGE_PREFIX, 0, IMAGE_PREFIX.length()))
            throw new IOException("Das Bild ist keine PNG-Daten-URL.");
        byte[] png;
        try {
            png = Base64.decode(dataUrl.substring(IMAGE_PREFIX.length()), Base64.DEFAULT);
        } catch (IllegalArgumentException failure) {
            throw new IOException("Das Bild ist keine gültige PNG-Datei.", failure);
        }
        if (png == null || png.length < 24 || png.length > IMAGE_BYTES)
            throw new IOException("Das Bild ist größer als 256 KiB oder keine PNG-Datei.");
        for (int i = 0; i < IMAGE_SIGNATURE.length; i++)
            if (png[i] != IMAGE_SIGNATURE[i]) throw new IOException("Das Bild ist keine PNG-Datei.");
        if (png[8] != 0 || png[9] != 0 || png[10] != 0 || png[11] != 13
                || png[12] != 'I' || png[13] != 'H' || png[14] != 'D' || png[15] != 'R')
            throw new IOException("Das Bild ist keine PNG-Datei.");
        int width = side(png, 16);
        int height = side(png, 20);
        if (width < 1 || height < 1 || width > IMAGE_SIDE || height > IMAGE_SIDE)
            throw new IOException("Das Bild ist größer als 512 × 512 Pixel.");
        return png;
    }

    private static int side(byte[] png, int at) {
        return ((png[at] & 0xff) << 24) | ((png[at + 1] & 0xff) << 16)
                | ((png[at + 2] & 0xff) << 8) | (png[at + 3] & 0xff);
    }

    /** AtomicFile logs rename failures without throwing, so read the result back. */
    private static void write(File file, byte[] bytes) throws IOException {
        File folder = file.getParentFile();
        if (folder != null && !folder.isDirectory() && !folder.mkdirs())
            throw new IOException("Ordner für zuletzt geöffnete Dateien nicht verfügbar.");
        AtomicFile target = new AtomicFile(file);
        FileOutputStream output = null;
        try {
            output = target.startWrite();
            output.write(bytes);
            output.getFD().sync();
            target.finishWrite(output);
        } catch (IOException failure) {
            if (output != null) target.failWrite(output);
            throw failure;
        }
        if (!Arrays.equals(bytes, new AtomicFile(file).readFully()))
            throw new IOException("Zuletzt geöffnete Dateien konnten nicht gesichert werden.");
    }

    private File imageFile(String id) {
        return new File(dir, id + ".png");
    }

    private static boolean valid(String id) {
        return id != null && ID.matcher(id).matches();
    }

    private static JSONObject emptyList() {
        try {
            return new JSONObject().put("items", new JSONArray());
        } catch (JSONException failure) {
            return new JSONObject();
        }
    }
}
