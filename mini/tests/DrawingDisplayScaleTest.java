package de.formnaro.mini;

import java.util.Map;

public final class DrawingDisplayScaleTest {
    public static void main(String[] args) {
        expect(266, 1, "SM-T976B", Map.of());
        expect(496, 1, "SM-N986B", Map.of());
        expect(402, 1, "FCP-N49", Map.of());
        expect(310, 1, "unknown", Map.of());
        expect(310, 1, "SM-T970", Map.of("device_id", "auto"));
        expect(266, .97, "unknown", Map.of("device_id", "tabs7", "cal_scale", "0.97"));
        expect(266, 1.15, "SM-T975", Map.of("cal_scale", 2));
        expect(266, 1, "SM-T975", Map.of("cal_scale", "NaN"));
        expect(266, 1, "SM-T975", Map.of("cal_scale", "invalid"));
        var fallback = DrawingDisplayScale.resolve("", "", Float.NaN, 0, 320, Map.of());
        if (fallback.pixelsPerMm() != 320 / 25.4) throw new AssertionError(fallback);
        System.out.println("10 drawing display scale checks passed");
    }

    private static void expect(int ppi, double factor, String model, Map<String, ?> legacy) {
        var scale = DrawingDisplayScale.resolve(model, "", 300, 320, 320, legacy);
        if (scale.factor() != factor || Math.abs(scale.pixelsPerMm() - ppi * factor / 25.4) > 1e-8)
            throw new AssertionError(scale);
    }
}
