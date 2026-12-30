package by.net.guildledger.triptrek;

// Обычный JVM-тест, без SDK и доступа к геолокации устройства.
public final class WalkMeterTest {
    private static void step(WalkMeter meter, int seconds, double lng, double accuracy, double speed,
                             String status, int expected) {
        long time = seconds * 1000L;
        String actual = meter.add(0, lng, accuracy, speed, time, time);
        if (!status.equals(actual) || meter.meters() != expected)
            throw new AssertionError(seconds + "s: " + actual + ", " + meter.meters());
    }
    public static void main(String[] args) {
        WalkMeter meter = new WalkMeter();
        step(meter, 0, 0, 5, 1, "walking", 0);
        step(meter, 5, 0.00005, 5, 1, "walking", 0);
        step(meter, 10, 0.0001, 5, 1, "walking", 11);
        step(meter, 10, 0.02, 5, 1, "walking", 11);
        step(meter, 15, 0.04, 100, 1, "weak", 11);
        step(meter, 20, 0.2, 5, 1, "fast", 11);
        step(meter, 25, 0.0002, 5, 1, "walking", 22);
        step(meter, 30, 0.1, 5, 20, "fast", 22);
        step(meter, 40, 0.04, 5, 1, "walking", 22);
        step(meter, 120, 0.1, 5, 1, "walking", 22);
        step(meter, 128, 0.1001, 5, 1, "walking", 33);
        step(meter, 138, Double.NaN, 5, 1, "weak", 33);
        if (!meter.add(0, 0.1, 5, 1, 0, 100000).equals("weak")) throw new AssertionError("Старое измерение");
        System.out.println("WalkMeter OK");
    }
}
