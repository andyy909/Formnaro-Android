package de.formnaro.mini;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.widget.Toast;

final class SamsungPenSetup {
    private static final String ROUTINES_PACKAGE = "com.samsung.android.app.routines";
    private static final String ROUTINES_TAB = ROUTINES_PACKAGE + ".action.LAUNCH_ROUTINE_TAB";
    private static final String SETUP_SHOWN = "sPenSetupShown";

    private final Activity activity;
    private final SharedPreferences preferences;
    private AlertDialog dialog;

    SamsungPenSetup(Activity activity, SharedPreferences preferences) {
        this.activity = activity;
        this.preferences = preferences;
    }

    boolean isAvailable() {
        return routinesIntent() != null;
    }

    void show(boolean firstStart) {
        if (activity.isFinishing() || activity.isDestroyed() || dialog != null) return;
        if (firstStart && preferences.getBoolean(SETUP_SHOWN, false)) return;
        Intent target = routinesIntent();
        if (target == null) return;

        String appName = activity.getApplicationInfo().loadLabel(activity.getPackageManager()).toString();
        dialog = new AlertDialog.Builder(activity)
                .setTitle("S-Pen-Taste einrichten")
                .setMessage("Nutze die Stift-Taste zum Rückgängigmachen in der Skizze. Eine Samsung-Routine schaltet die Menüöffnung aus, solange " + appName + " im Vordergrund ist.\n\n"
                        + "1. Routine erstellen → Wenn → App geöffnet → " + appName + ".\n"
                        + "2. Dann → S Pen-Befehl mit Stift-Taste öffnen → Aus.\n"
                        + "3. „Aktionen rückgängig machen“ aktiviert lassen und speichern.\n\n"
                        + "Wenn die Routine schon eingerichtet ist, kannst du direkt weiterzeichnen.")
                .setNegativeButton(firstStart ? "Später" : "Schließen", null)
                .setPositiveButton("Routinen öffnen", (dialog, button) -> openRoutines(target))
                .create();
        dialog.setOnDismissListener(ignored -> dialog = null);
        dialog.show();
        preferences.edit().putBoolean(SETUP_SHOWN, true).apply();
    }

    private Intent routinesIntent() {
        PackageManager packages = activity.getPackageManager();
        if (!"samsung".equalsIgnoreCase(Build.MANUFACTURER)
                || !packages.hasSystemFeature("com.sec.feature.spen_usp")) return null;

        Intent routinesTab = new Intent(ROUTINES_TAB).setPackage(ROUTINES_PACKAGE);
        if (canOpen(packages, routinesTab)) return routinesTab;
        Intent routinesMain = new Intent(Intent.ACTION_VIEW, Uri.parse("routines://main/launch"))
                .setPackage(ROUTINES_PACKAGE);
        return canOpen(packages, routinesMain) ? routinesMain : null;
    }

    private boolean canOpen(PackageManager packages, Intent intent) {
        ResolveInfo resolved = packages.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
        ActivityInfo target = resolved == null ? null : resolved.activityInfo;
        return target != null && target.exported
                && (target.permission == null || activity.checkSelfPermission(target.permission) == PackageManager.PERMISSION_GRANTED);
    }

    private void openRoutines(Intent target) {
        try {
            // Android must switch tasks for Samsung to end the foreground-app routine.
            activity.startActivity(target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            Toast.makeText(activity, "Öffne „Modi und Routinen“ in den Samsung-Einstellungen.", Toast.LENGTH_LONG).show();
        }
    }
}
