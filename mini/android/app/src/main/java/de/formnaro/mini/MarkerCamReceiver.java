package de.formnaro.mini;

import java.io.Closeable;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Objects;
import java.util.concurrent.TimeUnit;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** Receives authenticated MarkerCam frames on one explicitly selected LAN address. */
final class MarkerCamReceiver implements AutoCloseable {
    static final int PORT = 47864;

    private static final int KEY_BYTES = 16;
    private static final int NONCE_BYTES = 12;
    private static final int TAG_BYTES = 16;
    private static final int MAX_PNG_BYTES = 12 * 1024 * 1024;
    private static final int READ_TIMEOUT_MS = 3_000;
    private static final long FRAME_TIMEOUT_NANOS = TimeUnit.SECONDS.toNanos(15);
    private static final byte[] PNG_SIGNATURE = {
            (byte) 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
    };

    interface FrameHandler {
        /** Runs on the receiver thread. Return true when the frame has been accepted. */
        boolean accepts(byte[] png);
    }

    private final InetAddress bindAddress;
    private final byte[] key;
    private final FrameHandler handler;
    private final SecureRandom random = new SecureRandom();

    private ServerSocket listener;
    private Socket activeClient;
    private boolean closed;

    MarkerCamReceiver(InetAddress bindAddress, byte[] key, FrameHandler handler) {
        this.bindAddress = Objects.requireNonNull(bindAddress);
        if (bindAddress.isAnyLocalAddress()) {
            throw new IllegalArgumentException("MarkerCam requires a specific LAN address");
        }
        this.handler = Objects.requireNonNull(handler);
        if (key == null || key.length != KEY_BYTES) {
            throw new IllegalArgumentException("Invalid MarkerCam key length");
        }
        this.key = key.clone();
    }

    synchronized void start() throws IOException {
        if (closed || listener != null) {
            throw new IllegalStateException("MarkerCam receiver cannot be started again");
        }
        ServerSocket server = new ServerSocket();
        try {
            server.setReuseAddress(true);
            server.bind(new InetSocketAddress(bindAddress, PORT), 2);
            listener = server;
            new Thread(() -> receiveFrames(server), "MarkerCamReceiver").start();
        } catch (IOException | RuntimeException error) {
            listener = null;
            closeQuietly(server);
            throw error;
        }
    }

    private void receiveFrames(ServerSocket server) {
        try {
            while (!server.isClosed()) {
                try (Socket client = server.accept()) {
                    synchronized (this) {
                        if (closed) {
                            return;
                        }
                        activeClient = client;
                    }
                    try {
                        receiveFrame(client);
                    } catch (IOException ignored) {
                        // A disconnected client must not stop the listener.
                    } finally {
                        synchronized (this) {
                            activeClient = null;
                        }
                    }
                }
            }
        } catch (IOException ignored) {
            // Closing the listener interrupts accept().
        } finally {
            close();
            Arrays.fill(key, (byte) 0);
        }
    }

    private void receiveFrame(Socket client) throws IOException {
        client.setSoTimeout(READ_TIMEOUT_MS);
        DataInputStream input = new DataInputStream(client.getInputStream());
        DataOutputStream output = new DataOutputStream(client.getOutputStream());
        byte[] challenge = new byte[NONCE_BYTES];
        random.nextBytes(challenge);
        output.write(challenge);
        output.flush();

        byte[] proof = null;
        try {
            long deadline = System.nanoTime() + FRAME_TIMEOUT_NANOS;
            byte[] nonce = new byte[NONCE_BYTES];
            readFrame(client, input, nonce, deadline);
            int length = input.readInt();
            if (length >= PNG_SIGNATURE.length + TAG_BYTES && length <= MAX_PNG_BYTES + TAG_BYTES) {
                byte[] ciphertext = new byte[length];
                readFrame(client, input, ciphertext, deadline);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"),
                        new GCMParameterSpec(TAG_BYTES * Byte.SIZE, nonce));
                cipher.updateAAD(challenge);
                byte[] payload = cipher.doFinal(ciphertext);
                if (hasPngSignature(payload) && !client.isClosed()
                        && handler.accepts(payload) && !client.isClosed()) {
                    Mac mac = Mac.getInstance("HmacSHA256");
                    mac.init(new SecretKeySpec(key, "HmacSHA256"));
                    mac.update((byte) 1);
                    mac.update(challenge);
                    mac.update(nonce);
                    proof = mac.doFinal();
                }
            }
        } catch (IOException | GeneralSecurityException | RuntimeException ignored) {
            // All invalid frames receive the same failure byte.
        }
        output.writeByte(proof == null ? 0 : 1);
        if (proof != null) {
            output.write(proof);
        }
        output.flush();
    }

    private static void readFrame(Socket client, DataInputStream input, byte[] data, long deadline)
            throws IOException {
        int offset = 0;
        while (offset < data.length) {
            long remaining = deadline - System.nanoTime();
            if (remaining <= 0) {
                throw new SocketTimeoutException();
            }
            int timeout = (int) Math.max(1,
                    Math.min(READ_TIMEOUT_MS, TimeUnit.NANOSECONDS.toMillis(remaining)));
            client.setSoTimeout(timeout);
            int count = input.read(data, offset, data.length - offset);
            if (count < 0) {
                throw new EOFException();
            }
            offset += count;
        }
    }

    private static boolean hasPngSignature(byte[] png) {
        if (png.length < PNG_SIGNATURE.length) return false;
        for (int i = 0; i < PNG_SIGNATURE.length; i++) {
            if (png[i] != PNG_SIGNATURE[i]) {
                return false;
            }
        }
        return true;
    }

    @Override
    public synchronized void close() {
        if (closed) {
            return;
        }
        closed = true;
        closeQuietly(listener);
        closeQuietly(activeClient);
        if (listener == null) {
            Arrays.fill(key, (byte) 0);
        }
    }

    private static void closeQuietly(Closeable resource) {
        if (resource != null) {
            try {
                resource.close();
            } catch (IOException ignored) {
                // Continue closing remaining resources.
            }
        }
    }
}
