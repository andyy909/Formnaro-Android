package de.formnaro.mini;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.PersistableBundle;
import android.util.Base64;
import android.view.Gravity;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.Toast;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.WriterException;
import com.journeyapps.barcodescanner.BarcodeEncoder;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.security.SecureRandom;

final class MarkerCamReceiveSetup {
    private static final String KEY = "pairing_key";
    private static final int BASE64_FLAGS = Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP;
    private final Activity activity;
    private final SharedPreferences preferences;
    private final MarkerCamReceiver.FrameHandler handler;
    private MarkerCamReceiver receiver;
    private InetAddress address;
    private AlertDialog activeDialog;

    MarkerCamReceiveSetup(Activity activity, MarkerCamReceiver.FrameHandler handler) {
        this.activity = activity;
        this.handler = handler;
        preferences = activity.getSharedPreferences("markercam_receive", Context.MODE_PRIVATE);
    }

    void show() {
        InetAddress wifi = wifiAddress();
        if (wifi == null) {
            Toast.makeText(activity, "Verbinde das Tablet für MarkerCam mit dem WLAN.", Toast.LENGTH_LONG).show();
            return;
        }
        String code = preferences.getString(KEY, null);
        if (code == null) {
            code = newKey();
            preferences.edit().putString(KEY, code).apply();
        }
        start();
        if (receiver != null) showCode(address.getHostAddress() + "#" + code);
    }

    void start() {
        String code = preferences.getString(KEY, null);
        InetAddress wifi = wifiAddress();
        if (code == null || wifi == null) {
            stop();
            return;
        }
        if (receiver != null && wifi.equals(address)) return;
        stop();
        try {
            MarkerCamReceiver candidate = new MarkerCamReceiver(
                    wifi, Base64.decode(code, BASE64_FLAGS), handler);
            candidate.start();
            receiver = candidate;
            address = wifi;
        } catch (IOException | IllegalArgumentException e) {
            Toast.makeText(activity, "MarkerCam-Empfang konnte im WLAN nicht gestartet werden.", Toast.LENGTH_LONG).show();
        }
    }

    void stop() {
        if (receiver != null) receiver.close();
        receiver = null;
        address = null;
    }

    boolean dismissDialog() {
        if (activeDialog == null || !activeDialog.isShowing()) return false;
        activeDialog.dismiss();
        return true;
    }

    private void showDialog(AlertDialog.Builder builder) {
        AlertDialog dialog = builder.create();
        activeDialog = dialog;
        dialog.setOnDismissListener(ignored -> {
            if (activeDialog == dialog) activeDialog = null;
        });
        dialog.show();
    }

    private void showCode(String code) {
        AlertDialog.Builder dialog = new AlertDialog.Builder(activity)
                .setTitle("Mit MarkerCam koppeln")
                .setMessage(code)
                .setNegativeButton("Schließen", null)
                .setNeutralButton("Kopplung löschen", (d, w) -> {
                    preferences.edit().remove(KEY).apply();
                    stop();
                })
                .setPositiveButton("Kopieren", (d, w) -> {
                    ClipboardManager clipboard = activity.getSystemService(ClipboardManager.class);
                    if (clipboard == null) return;
                    ClipData clip = ClipData.newPlainText("MarkerCam-Kopplung", code);
                    PersistableBundle extras = new PersistableBundle();
                    extras.putBoolean("android.content.extra.IS_SENSITIVE", true);
                    clip.getDescription().setExtras(extras);
                    clipboard.setPrimaryClip(clip);
                });
        try {
            int size = Math.round(224 * activity.getResources().getDisplayMetrics().density);
            ImageView image = new ImageView(activity);
            image.setContentDescription("MarkerCam-Kopplungscode als QR-Code");
            image.setImageBitmap(new BarcodeEncoder().encodeBitmap(code, BarcodeFormat.QR_CODE, size, size));
            FrameLayout panel = new FrameLayout(activity);
            panel.addView(image, new FrameLayout.LayoutParams(size, size, Gravity.CENTER));
            dialog.setMessage("Für einzelne Fotos in MarkerCam „Tablet koppeln“ wählen. QR-Code scannen oder Code eingeben. Formnaro beim Empfang im Vordergrund lassen.\n" + code)
                    .setView(panel);
        } catch (WriterException error) {
            // The same pairing code remains available as text if QR rendering fails.
        }
        showDialog(dialog);
    }

    private static String newKey() {
        byte[] key = new byte[16];
        new SecureRandom().nextBytes(key);
        return Base64.encodeToString(key, BASE64_FLAGS);
    }

    @SuppressWarnings("deprecation")
    private InetAddress wifiAddress() {
        ConnectivityManager manager = activity.getSystemService(ConnectivityManager.class);
        if (manager == null) return null;
        for (Network network : manager.getAllNetworks()) {
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            if (capabilities == null || !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue;
            LinkProperties properties = manager.getLinkProperties(network);
            if (properties == null) continue;
            for (LinkAddress link : properties.getLinkAddresses()) {
                InetAddress ip = link.getAddress();
                if (ip instanceof Inet4Address && ip.isSiteLocalAddress()) return ip;
            }
        }
        return null;
    }
}
