package de.formnaro.mini;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Speichert KI-Schlüssel AES/GCM-verschlüsselt über den Android-Schlüsselspeicher. */
final class TabletAiVault {
    private static final String ALIAS = "formnaro.ai.v1";
    private static final String STORAGE = "formnaro-ai";
    private static final String PREFIX = "key:";
    private static final char SPLIT = ':';
    private static final int MIN_KEY = 8;
    private static final int MAX_KEY = 512;
    private static final int MAX_ENTRY = 256 * 1024;
    private static final String DEEPSEEK = "https://api.deepseek.com";
    private static final String OPENAI = "https://api.openai.com";
    private final SharedPreferences storage;

    TabletAiVault(Context app) {
        storage = app.getSharedPreferences(STORAGE, Context.MODE_PRIVATE);
    }

    private SecretKey key(boolean create) {
        try {
            KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
            keys.load(null);
            KeyStore.Entry entry = keys.getEntry(ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            if (!create) throw new IllegalStateException("Die gespeicherten KI-Schlüssel konnten nicht entschlüsselt werden.");
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build());
            return generator.generateKey();
        } catch (IllegalStateException failure) {
            throw failure;
        } catch (Exception failure) {
            throw new IllegalStateException("Die gespeicherten KI-Schlüssel konnten nicht entschlüsselt werden.", failure);
        }
    }

    String get(String provider) {
        requireProvider(provider);
        String saved = storage.getString(PREFIX + provider, null);
        if (saved == null) return null;
        try {
            int cut = saved.indexOf(SPLIT);
            if (cut < 1 || cut == saved.length() - 1) throw new IllegalArgumentException();
            byte[] iv = Base64.decode(saved.substring(0, cut), Base64.NO_WRAP);
            byte[] content = Base64.decode(saved.substring(cut + 1), Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(content), StandardCharsets.UTF_8);
        } catch (Exception failure) {
            throw new IllegalStateException("Die gespeicherten KI-Schlüssel konnten nicht entschlüsselt werden.", failure);
        }
    }

    void put(String provider, String value) {
        requireProvider(provider);
        if (!validValue(provider, value))
            throw new IllegalArgumentException(DEEPSEEK.equals(provider) || OPENAI.equals(provider)
                    ? "Der Schlüssel muss 8 bis 512 druckbare Zeichen haben."
                    : "Der Eintrag muss 1 bis 256 KiB UTF-8 haben.");
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
            byte[] content = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            String saved = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + SPLIT
                    + Base64.encodeToString(content, Base64.NO_WRAP);
            if (!storage.edit().putString(PREFIX + provider, saved).commit())
                throw new IllegalStateException("Der KI-Schlüssel konnte nicht gespeichert werden.");
        } catch (IllegalStateException failure) {
            throw failure;
        } catch (Exception failure) {
            throw new IllegalStateException("Der KI-Schlüssel konnte nicht gespeichert werden.", failure);
        }
    }

    void remove(String provider) {
        requireProvider(provider);
        if (!storage.edit().remove(PREFIX + provider).commit())
            throw new IllegalStateException("Der KI-Schlüssel konnte nicht entfernt werden.");
    }

    boolean has(String provider) {
        requireProvider(provider);
        return storage.contains(PREFIX + provider);
    }

    static boolean validValue(String provider, String value) {
        if (value == null || value.isEmpty()) return false;
        if (DEEPSEEK.equals(provider) || OPENAI.equals(provider)) return validKey(value);
        return value.getBytes(StandardCharsets.UTF_8).length <= MAX_ENTRY;
    }

    static boolean validKey(String value) {
        if (value == null || value.length() < MIN_KEY || value.length() > MAX_KEY) return false;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c < 0x20 || c > 0x7e) return false;
        }
        return true;
    }

    private static void requireProvider(String provider) {
        if (provider == null || provider.isEmpty()) throw new IllegalArgumentException("Unbekannter KI-Anbieter.");
    }
}
