package de.formnaro.mini;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Iterator;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;

/** Saves the PC certificate pin together with its device credential. */
final class TabletPcPeers {
    private static final String ALIAS = "formnaro.pc-peers.v1";
    private static final String VAULT = "peers";
    private final SharedPreferences storage;

    TabletPcPeers(Context app) {
        storage = app.getSharedPreferences("formnaro-pc-peers", Context.MODE_PRIVATE);
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        KeyStore.Entry entry = keys.getEntry(ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        if (!create) throw new IOException("Die gespeicherten PCs konnten nicht entschlüsselt werden.");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    private JSONObject read() throws Exception {
        String saved = storage.getString(VAULT, null);
        if (saved == null) return new JSONObject();
        try {
            JSONObject envelope = new JSONObject(saved);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            byte[] iv = Base64.decode(envelope.getString("iv"), Base64.NO_WRAP);
            cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, iv));
            byte[] content = cipher.doFinal(Base64.decode(envelope.getString("data"), Base64.NO_WRAP));
            return new JSONObject(new String(content, StandardCharsets.UTF_8));
        } catch (Exception failure) {
            throw new IOException("Die gespeicherten PCs konnten nicht entschlüsselt werden.", failure);
        }
    }

    private void save(JSONObject values) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        byte[] content = cipher.doFinal(values.toString().getBytes(StandardCharsets.UTF_8));
        String envelope = new JSONObject().put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .put("data", Base64.encodeToString(content, Base64.NO_WRAP)).toString();
        if (!storage.edit().putString(VAULT, envelope).commit())
            throw new IOException("Die PC-Freigabe konnte nicht gespeichert werden.");
    }

    void remember(String fingerprint, String name, String host, int port, String deviceKey) throws Exception {
        JSONObject values = read();
        if (!values.has(fingerprint) && values.length() >= 16)
            throw new IOException("Vor dem Speichern einen bekannten PC entfernen.");
        values.put(fingerprint, new JSONObject().put("name", name).put("host", host)
                .put("port", port).put("deviceKey", deviceKey));
        save(values);
    }

    JSONObject get(String fingerprint) throws Exception {
        JSONObject pc = read().optJSONObject(fingerprint);
        if (pc == null) throw new IOException("Dieser PC ist auf dem Tablet nicht gespeichert.");
        return pc;
    }

    JSONArray list() throws Exception {
        JSONObject values = read();
        JSONArray pcs = new JSONArray();
        for (Iterator<String> keys = values.keys(); keys.hasNext();) {
            String fingerprint = keys.next();
            JSONObject entry = values.getJSONObject(fingerprint);
            pcs.put(new JSONObject().put("id", fingerprint).put("name", entry.getString("name"))
                    .put("host", entry.getString("host")));
        }
        return pcs;
    }

    void forget(String fingerprint) throws Exception {
        JSONObject values = read();
        if (values.remove(fingerprint) != null) save(values);
    }
}
