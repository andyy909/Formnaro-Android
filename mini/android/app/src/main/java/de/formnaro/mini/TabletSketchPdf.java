package de.formnaro.mini;

import android.content.ContentResolver;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.util.Base64;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;

/** Rasterizes one PDF page into the existing photo-template bridge format. */
final class TabletSketchPdf {
    static final long MAX_BYTES = 40L * 1024 * 1024;
    static final int MAX_PAGES = 100;
    static final int MAX_EDGE = 1600;
    static final int MAX_PNG_BYTES = 8 * 1024 * 1024;
    private static final String TEMP_PREFIX = "sketch-pdf-";

    private TabletSketchPdf() {}

    static boolean isPdf(String mime, String name) {
        return "application/pdf".equals(mime) ||
                (name != null && name.toLowerCase(Locale.ROOT).endsWith(".pdf"));
    }

    /**
     * SAF providers are allowed to return a non-seekable stream, but PdfRenderer
     * needs a seekable file. Copy once with a hard size limit, then render from
     * the private cache copy.
     */
    static File copyToCache(ContentResolver resolver, Uri uri, File cacheDir) throws IOException {
        File temp;
        try {
            temp = File.createTempFile(TEMP_PREFIX, ".pdf", cacheDir);
        } catch (IOException error) {
            throw new IOException("PDF konnte nicht zwischengespeichert werden.", error);
        }
        boolean complete = false;
        try {
            try (InputStream input = resolver.openInputStream(uri);
                 FileOutputStream output = new FileOutputStream(temp)) {
                if (input == null) throw new IOException("Die PDF-Datei ist nicht lesbar.");
                byte[] block = new byte[64 * 1024];
                long total = 0;
                for (int count; (count = input.read(block)) != -1; ) {
                    total += count;
                    if (total > MAX_BYTES) throw new IOException("PDF ist größer als 40 MiB.");
                    output.write(block, 0, count);
                }
                if (total == 0) throw new IOException("Die PDF-Datei ist leer.");
            }
            complete = true;
            return temp;
        } catch (SecurityException error) {
            throw new IOException("Für die PDF-Datei fehlt die Lesefreigabe.", error);
        } finally {
            if (!complete) temp.delete();
        }
    }

    static int pageCount(File file) throws IOException {
        int pages;
        try (PdfRenderer renderer = open(file)) {
            pages = renderer.getPageCount();
        } catch (SecurityException error) {
            throw protectedPdf(error);
        } catch (IOException error) {
            throw openError(error);
        } catch (RuntimeException error) {
            throw new IOException("PDF konnte nicht geöffnet werden.", error);
        }
        if (pages < 1) throw new IOException("PDF enthält keine Seiten.");
        if (pages > MAX_PAGES) throw new IOException("PDF hat mehr als " + MAX_PAGES + " Seiten.");
        return pages;
    }

    static JSONObject render(File file, int index) throws IOException {
        try (PdfRenderer renderer = open(file)) {
            if (index < 0 || index >= renderer.getPageCount())
                throw new UserError("PDF-Seite ist nicht verfügbar.");
            try (PdfRenderer.Page page = renderer.openPage(index)) {
                int[] size = rasterSize(page.getWidth(), page.getHeight());
                Bitmap bitmap = Bitmap.createBitmap(size[0], size[1], Bitmap.Config.ARGB_8888);
                try {
                    bitmap.eraseColor(Color.WHITE);
                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                    ByteArrayOutputStream output = new ByteArrayOutputStream(1024 * 1024);
                    if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, output))
                        throw new UserError("PDF-Seite konnte nicht als Bild gespeichert werden.");
                    byte[] png = output.toByteArray();
                    if (png.length > MAX_PNG_BYTES)
                        throw new UserError("Die PDF-Seite ergibt ein zu großes Bild. Bitte eine einfachere Seite wählen.");
                    try {
                        return new JSONObject().put("ok", true).put("mime", "image/png")
                                .put("width", bitmap.getWidth()).put("height", bitmap.getHeight())
                                .put("base64", Base64.encodeToString(png, Base64.NO_WRAP));
                    } catch (org.json.JSONException error) {
                        throw new IOException("PDF-Seite konnte nicht als Bild gespeichert werden.", error);
                    }
                } finally {
                    bitmap.recycle();
                }
            }
        } catch (SecurityException error) {
            throw protectedPdf(error);
        } catch (IOException error) {
            throw renderError(error);
        } catch (IllegalArgumentException error) {
            throw new IOException("PDF-Seite hat eine ungültige Größe.", error);
        } catch (RuntimeException error) {
            throw new IOException("PDF-Seite konnte nicht gerendert werden.", error);
        } catch (OutOfMemoryError error) {
            throw new IOException("PDF-Seite ist zu groß für den Arbeitsspeicher. Bitte eine kleinere Seite wählen.", error);
        }
    }

    static int[] rasterSize(int width, int height) throws IOException {
        if (width < 1 || height < 1) throw new UserError("PDF-Seite hat keine gültige Größe.");
        double scale = (double) MAX_EDGE / Math.max(width, height);
        return new int[]{
                Math.max(1, (int) Math.round(width * scale)),
                Math.max(1, (int) Math.round(height * scale))
        };
    }

    static void pruneCache(File cacheDir) {
        File[] files = cacheDir.listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - 60L * 60 * 1000;
        for (File file : files)
            if (file.isFile() && file.getName().startsWith(TEMP_PREFIX) && file.lastModified() < cutoff)
                file.delete();
    }

    private static PdfRenderer open(File file) throws IOException {
        ParcelFileDescriptor fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
        try {
            return new PdfRenderer(fd);
        } catch (IOException | RuntimeException | Error error) {
            try { fd.close(); } catch (IOException closeError) { error.addSuppressed(closeError); }
            throw error;
        }
    }

    private static IOException protectedPdf(Exception error) {
        return new IOException("PDF ist passwortgeschützt oder verwendet eine nicht unterstützte Verschlüsselung.", error);
    }

    private static IOException openError(IOException error) {
        if (isPasswordError(error))
            return new IOException("PDF ist passwortgeschützt. Bitte eine entsperrte Datei wählen.", error);
        return new IOException("PDF konnte nicht geöffnet werden.", error);
    }

    private static IOException renderError(IOException error) {
        if (error instanceof UserError) return error;
        if (isPasswordError(error))
            return new IOException("PDF ist passwortgeschützt. Bitte eine entsperrte Datei wählen.", error);
        return new IOException("PDF-Seite konnte nicht gerendert werden.", error);
    }

    private static boolean isPasswordError(IOException error) {
        String message = error.getMessage();
        return message != null && message.toLowerCase(Locale.ROOT).contains("password");
    }

    /** An IOException whose message is already suitable for the user. */
    private static final class UserError extends IOException {
        UserError(String message) {
            super(message);
        }
    }
}
