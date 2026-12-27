package de.formnaro.mini;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.zip.CRC32;

public final class MarkerCamPngTest {
    private static final byte[] MARKER = "MarkerCam\0metric-v1".getBytes(StandardCharsets.ISO_8859_1);

    public static void main(String[] args) throws IOException {
        if (args.length == 1) {
            try (var input = Files.newInputStream(Path.of(args[0]))) {
                var size = MarkerCamPng.read(input);
                if (size == null) throw new AssertionError("MarkerCam scale missing from " + args[0]);
                System.out.println(size.widthMm() + " " + size.heightMm());
            }
            return;
        }
        expect(new MarkerCamPng.Size(200, 60), read(png(20000, 20000, 1, MARKER, false)));
        expect(null, read(png(20000, 20000, 1, null, false)));
        expect(null, read(png(20000, 20000, 1, "MarkerCam\0metric-v2".getBytes(StandardCharsets.ISO_8859_1), false)));
        expect(null, read(png(20000, 19999, 1, MARKER, false)));
        expect(null, read(png(20000, 20000, 0, MARKER, false)));
        expect(null, read(png(0, 0, 1, MARKER, false)));
        rejectCorruption(png(20000, 20000, 1, MARKER, true));
        byte[] valid = png(20000, 20000, 1, MARKER, false);
        rejectCorruption(Arrays.copyOf(valid, valid.length - 1));
        System.out.println("8 MarkerCam PNG checks passed");
    }

    private static MarkerCamPng.Size read(byte[] png) throws IOException {
        return MarkerCamPng.read(new ByteArrayInputStream(png));
    }

    private static void expect(MarkerCamPng.Size expected, MarkerCamPng.Size actual) {
        if (!java.util.Objects.equals(expected, actual)) throw new AssertionError("Expected " + expected + ", got " + actual);
    }

    private static void rejectCorruption(byte[] png) throws IOException {
        try {
            read(png);
            throw new AssertionError("Corrupt PNG metadata was accepted");
        } catch (IOException expected) {
            // The import reads the image normally when the metric metadata fails.
        }
    }

    private static byte[] png(int x, int y, int unit, byte[] marker, boolean badCrc) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        DataOutputStream png = new DataOutputStream(bytes);
        png.writeLong(0x89504e470d0a1a0aL);
        chunk(png, "IHDR", ByteBuffer.allocate(13).putInt(4000).putInt(1200)
                .put((byte) 8).put((byte) 2).array(), false);
        chunk(png, "pHYs", ByteBuffer.allocate(9).putInt(x).putInt(y).put((byte) unit).array(), badCrc);
        if (marker != null) chunk(png, "tEXt", marker, false);
        chunk(png, "IDAT", new byte[0], false);
        chunk(png, "IEND", new byte[0], false);
        return bytes.toByteArray();
    }

    private static void chunk(DataOutputStream png, String name, byte[] data, boolean badCrc) throws IOException {
        byte[] type = name.getBytes(StandardCharsets.US_ASCII);
        CRC32 crc = new CRC32();
        crc.update(type);
        crc.update(data);
        png.writeInt(data.length);
        png.write(type);
        png.write(data);
        png.writeInt((int) crc.getValue() + (badCrc ? 1 : 0));
    }
}
