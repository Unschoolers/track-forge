package io.trackforge.app;

import java.util.HashMap;
import java.util.Map;

/** Per-destination radio pacing. A slow peer never lowers the cadence of other peers. */
final class AdaptivePeerRates {
    private static final int[] HZ = {30, 15, 8, 4, 2, 1};
    private static final int[] PERIOD_MS = {34, 67, 125, 250, 500, 1000};
    private static final int HEALTHY_POSE_MS = 160;
    private static final int RECOVERY_INTERVAL_MS = 1000;
    private static final int[] CLEAN_POSES_TO_RECOVER = {0, 8, 8, 3, 3, 3};

    private static final class State {
        int tier;
        int healthy;
        long lastPoseAt = -1;
        long lastProgressAt = -1;
        long recoveryStart;
    }

    private final Map<String, State> peers = new HashMap<>();
    private State state(String peer) { return peers.computeIfAbsent(peer, ignored -> new State()); }

    int rateHz(String peer) { return HZ[state(peer).tier]; }

    boolean canSend(String peer, boolean progress, long now) {
        State current = state(peer);
        // JavaScript already paces healthy poses at 30 Hz. Rechecking the
        // interval after bridge dispatch drops valid samples due to clock rounding
        // and scheduling jitter. The per-peer outstanding window still bounds work.
        if (!progress && current.tier == 0) return true;
        long last = progress ? current.lastProgressAt : current.lastPoseAt;
        return last < 0 || now - last >= (progress
            ? Math.max(150, PERIOD_MS[current.tier]) : PERIOD_MS[current.tier]) - 2;
    }

    void sent(String peer, boolean progress, long now) {
        State current = state(peer);
        if (progress) current.lastProgressAt = now;
        else current.lastPoseAt = now;
    }

    void failed(String peer, boolean progress, long now) {
        // Ranking and score packets have their own window. Only pose outcomes
        // can change the movement tier or interrupt a clean delivery streak.
        if (progress) return;
        State current = state(peer);
        current.healthy = 0;
        current.recoveryStart = now;
        if (current.tier < HZ.length - 1) current.tier++;
    }

    void delivered(String peer, boolean progress, long now) {
        if (progress) return;
        State current = state(peer);
        long age = now - current.lastPoseAt;
        // A long delivery is congestion even when Google Nearby eventually succeeds.
        if (age > Math.max(HEALTHY_POSE_MS, PERIOD_MS[current.tier] * 2)) {
            failed(peer, false, now);
            return;
        }
        if (current.tier == 0) return;
        if (age > HEALTHY_POSE_MS) {
            current.healthy = 0;
            current.recoveryStart = now;
            return;
        }
        // Probe one tier at a time. At low rates, eight samples alone could
        // keep a recovered connection at one update per second for eight seconds.
        current.healthy++;
        if (current.healthy >= CLEAN_POSES_TO_RECOVER[current.tier]
                && now - current.recoveryStart >= RECOVERY_INTERVAL_MS) {
            current.tier--;
            current.healthy = 0;
            current.recoveryStart = now;
        }
    }

    void disconnect(String peer) { peers.remove(peer); }
    void clear() { peers.clear(); }
}
