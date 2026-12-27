package io.trackforge.app;

import com.getcapacitor.BridgeActivity;

final class TrackForgeDistributionPlugins {
    private TrackForgeDistributionPlugins() {}

    static void register(BridgeActivity activity) {
        activity.registerPlugin(TrackForgeUpdatesPlugin.class);
    }
}
