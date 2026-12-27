package io.trackforge.app;

import com.getcapacitor.BridgeActivity;
import io.trackforge.app.billing.TrackForgeBillingPlugin;

final class TrackForgeDistributionPlugins {
    private TrackForgeDistributionPlugins() {}

    static void register(BridgeActivity activity) {
        activity.registerPlugin(TrackForgeBillingPlugin.class);
    }
}
