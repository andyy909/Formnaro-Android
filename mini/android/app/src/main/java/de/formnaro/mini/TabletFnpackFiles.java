package de.formnaro.mini;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/** File capabilities live only in the app-private cache and on the I/O queue. */
final class TabletFnpackFiles {
    static final int CHUNK_BYTES = 256 * 1024;
    private static final long PACKAGE_BYTES = 64L * 1024 * 1024;
    private final File cache;
    private final Map<String, File> files = new HashMap<>();

    TabletFnpackFiles(File cache) {
        this.cache = cache;
    }

    void pruneAbandoned() {
        File[] oldFiles = cache.listFiles((folder, name) -> name.matches("[a-f0-9-]{36}\\.fnpack"));
        if (oldFiles == null) return;
        long cutoff = System.currentTimeMillis() - 24L * 60 * 60 * 1000;
        for (File file : oldFiles) if (file.lastModified() < cutoff) file.delete();
    }

    String create() throws IOException {
        if (files.size() >= 4) throw new IOException("Zu viele gleichzeitig bearbeitete Geometriepakete.");
        if (!cache.isDirectory() && !cache.mkdirs()) throw new IOException("Paketablage nicht verfügbar.");
        String id = UUID.randomUUID().toString();
        File file = new File(cache, id + ".fnpack");
        if (!file.createNewFile()) throw new IOException("Paketablage konnte nicht erstellt werden.");
        files.put(id, file);
        return id;
    }

    String ingest(InputStream source) throws IOException {
        return ingest(source, PACKAGE_BYTES, "Geometriepaket ist größer als 64 MiB.");
    }

    String ingest(InputStream source, long limit, String tooLarge) throws IOException {
        if (source == null) throw new IOException("Geometriepaket ist nicht lesbar.");
        String id = null;
        try (InputStream input = source) {
            id = create();
            try (FileOutputStream output = new FileOutputStream(file(id))) {
                byte[] bytes = new byte[CHUNK_BYTES];
                long position = 0;
                int length;
                while ((length = input.read(bytes)) != -1) {
                    position += length;
                    if (position > limit) throw new IOException(tooLarge);
                    output.write(bytes, 0, length);
                }
            }
            return id;
        } catch (IOException error) {
            if (id != null) release(id);
            throw error;
        }
    }

    File file(String id) throws IOException {
        File file = files.get(id);
        if (file == null) throw new IOException("Geöffnete Geometriepaket-Quelle fehlt.");
        return file;
    }

    File exportFile(String id, String format) throws IOException {
        File source = file(id);
        if ("glb".equals(format)) {
            ByteBuffer header = ByteBuffer.wrap(range(id, 0, 20)).order(ByteOrder.LITTLE_ENDIAN);
            if (header.getInt() != 0x46546c67 || header.getInt() != 2 || header.getInt() != source.length()
                    || header.getInt() <= 0 || header.getInt() != 0x4e4f534a)
                throw new IOException("Ungültige GLB-Ausgabe.");
        } else if ("3dm".equals(format)) {
            String header = new String(range(id, 0, 32), StandardCharsets.US_ASCII);
            if (!header.startsWith("3D Geometry File Format ") || source.length() <= 32)
                throw new IOException("Ungültige 3DM-Ausgabe.");
        } else {
            throw new IOException("Unbekanntes Exportformat.");
        }
        return source;
    }

    byte[] range(String id, long position, int size) throws IOException {
        File file = file(id);
        if (position < 0 || size < 1 || size > CHUNK_BYTES || position > file.length() - size)
            throw new IOException("Geometriepaket-Lesebereich ist ungültig.");
        byte[] bytes = new byte[size];
        try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
            input.seek(position);
            input.readFully(bytes);
        }
        return bytes;
    }

    void append(String id, long position, byte[] bytes) throws IOException {
        File file = file(id);
        if (position != file.length() || bytes.length < 1 || bytes.length > CHUNK_BYTES ||
                position > PACKAGE_BYTES - bytes.length)
            throw new IOException("Geometriepaket-Schreibbereich ist ungültig.");
        try (FileOutputStream output = new FileOutputStream(file, true)) {
            output.write(bytes);
        }
    }

    void release(String id) {
        File file = files.remove(id);
        if (file != null) file.delete();
    }

    void close() {
        for (File file : files.values()) file.delete();
        files.clear();
    }
}
