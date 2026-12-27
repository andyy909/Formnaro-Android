package de.formnaro.mini;

import java.util.Locale;
import java.util.Map;

/** Physical display scale for CAD drawings. Old installations may have a local correction. */
record DrawingDisplayScale(String profile, double pixelsPerMm, double factor) {
    static DrawingDisplayScale resolve(String model, String device, float xdpi, float ydpi,
                                       int densityDpi, Map<String, ?> legacy) {
        String hardware = (model + " " + device).toLowerCase(Locale.ROOT);
        String id = legacy.get("device_id") instanceof String saved && !saved.trim().isEmpty()
                ? saved : detect(hardware);
        double factor = 1;
        try {
            Object stored = legacy.get("cal_scale");
            double value = stored == null ? 1 : Double.parseDouble(stored.toString());
            if (Double.isFinite(value)) factor = Math.max(.85, Math.min(1.15, value));
        } catch (NumberFormatException ignored) {
            // No valid correction was stored.
        }
        double ppi = switch (id) {
            case "tabs7" -> 266;
            case "note20" -> 496;
            case "v3" -> 402;
            default -> xdpi >= 120 && xdpi <= 700 && ydpi >= 120 && ydpi <= 700
                    ? (xdpi + ydpi) / 2.0 : Math.max(160, Math.min(640, densityDpi));
        };
        return new DrawingDisplayScale(Math.round(ppi) + " PPI", ppi * factor / 25.4, factor);
    }

    private static String detect(String hardware) {
        if (hardware.matches(".*(sm-t97[056]|gts7xl).*")) return "tabs7";
        if (hardware.matches(".*(sm-n98[56]|c2s|c2q).*")) return "note20";
        if (hardware.matches(".*(fcp-n49|fcp-an10|magic v3).*")) return "v3";
        return "auto";
    }
}
