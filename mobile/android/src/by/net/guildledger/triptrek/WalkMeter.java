package by.net.guildledger.triptrek;

/**
 * Те же границы шума, скорости и паузы, что в src/lib/map-distance.ts.
 * Опорная точка живёт только в памяти сервиса и не передаётся в WebView.
 * Время от старта устройства не скачет при смене часового пояса.
 */
final class WalkMeter {
    private long anchorTime = -1;
    private double anchorLat, anchorLng, anchorAccuracy;
    private int meters;

    int meters() { return meters; }

    String add(double lat, double lng, double accuracy, double speed, long time, long now) {
        if (!Double.isFinite(lat) || Math.abs(lat) > 90 || !Double.isFinite(lng) || Math.abs(lng) > 180
                || !Double.isFinite(accuracy) || accuracy <= 0 || accuracy > 30
                || time < 0 || time > now + 5000 || now - time > 30000) return "weak";
        if (time <= anchorTime) return "walking";
        if (speed > 3.5) {
            anchorTime = -1;
            return "fast";
        }
        if (anchorTime >= 0 && time - anchorTime <= 60000) {
            double a = Math.sin(Math.toRadians(lat - anchorLat) / 2);
            double b = Math.sin(Math.toRadians(lng - anchorLng) / 2);
            double h = a*a + Math.cos(Math.toRadians(lat)) * Math.cos(Math.toRadians(anchorLat)) * b*b;
            int delta = (int) Math.round(12742000 * Math.asin(Math.sqrt(Math.min(1, h))));
            if (delta < Math.max(8, 0.7 * (anchorAccuracy + accuracy))) return "walking";
            if (delta * 1000.0 / (time - anchorTime) > 3.5) return "fast";
            meters += delta;
        }
        anchorTime = time;
        anchorLat = lat;
        anchorLng = lng;
        anchorAccuracy = accuracy;
        return "walking";
    }
}
