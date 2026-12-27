package de.formnaro.mini;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.zip.CRC32;

final class MarkerCamPng {
    private static final long SIGNATURE = 0x89504e470d0a1a0aL;
    private static final int HEADER = 0x49484452; // IHDR
    private static final int DENSITY = 0x70485973; // pHYs
    private static final int TEXT = 0x74455874; // tEXt
    private static final int IMAGE = 0x49444154; // IDAT
    private static final int END = 0x49454e44; // IEND
    private static final byte[] KEYWORD = "MarkerCam\0".getBytes(StandardCharsets.ISO_8859_1);
    private static final byte[] MARKER = "MarkerCam\0metric-v1".getBytes(StandardCharsets.ISO_8859_1);

    record Size(double widthMm, double heightMm) {}

    private MarkerCamPng() {}

    static Size read(InputStream source) throws IOException {
        DataInputStream input = new DataInputStream(source);
        if (input.readLong() != SIGNATURE || input.readInt() != 13 || input.readInt() != HEADER) return null;
        ByteBuffer header = ByteBuffer.wrap(readChunk(input, HEADER, 13));
        int width = header.getInt();
        int height = header.getInt();
        if (width <= 0 || height <= 0) return null;
        long pixelsPerMeter = 0;
        boolean marker = false;
        boolean image = false;
        while (true) {
            int length = input.readInt();
            int type = input.readInt();
            if (length < 0 || type == HEADER) return null;
            if (type == END) {
                if (length != 0 || !image || !marker || pixelsPerMeter == 0) return null;
                readChunk(input, END, 0);
                return new Size(width * 1000.0 / pixelsPerMeter, height * 1000.0 / pixelsPerMeter);
            }
            if (type == IMAGE) image = true;
            if (type == DENSITY) {
                if (image || length != 9 || pixelsPerMeter != 0) return null;
                ByteBuffer density = ByteBuffer.wrap(readChunk(input, type, length));
                int x = density.getInt();
                if (x != density.getInt() || density.get() != 1 || x == 0) return null;
                pixelsPerMeter = Integer.toUnsignedLong(x);
            } else if (type == TEXT && length >= KEYWORD.length) {
                byte[] prefix = new byte[KEYWORD.length];
                input.readFully(prefix);
                if (Arrays.equals(prefix, KEYWORD)) {
                    if (marker || length != MARKER.length) return null;
                    byte[] data = Arrays.copyOf(prefix, length);
                    input.readFully(data, prefix.length, length - prefix.length);
                    checkCrc(input, type, data);
                    if (!Arrays.equals(data, MARKER)) return null;
                    marker = true;
                } else {
                    skipChunk(input, length - prefix.length);
                }
            } else {
                skipChunk(input, length);
            }
        }
    }

    private static void skipChunk(DataInputStream input, int length) throws IOException {
        if (input.skipBytes(length) != length) throw new IOException("Unvollständiger PNG-Block.");
        input.readInt();
    }

    private static byte[] readChunk(DataInputStream input, int type, int length) throws IOException {
        byte[] data = new byte[length];
        input.readFully(data);
        checkCrc(input, type, data);
        return data;
    }

    private static void checkCrc(DataInputStream input, int type, byte[] data) throws IOException {
        CRC32 crc = new CRC32();
        for (int shift = 24; shift >= 0; shift -= 8) crc.update(type >>> shift);
        crc.update(data);
        if ((int) crc.getValue() != input.readInt()) throw new IOException("Ungültige PNG-Prüfsumme.");
    }
}
