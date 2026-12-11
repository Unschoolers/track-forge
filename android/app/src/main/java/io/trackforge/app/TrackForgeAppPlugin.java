package io.trackforge.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Native lifecycle action; confirmation belongs to the shared web UI. */
@CapacitorPlugin(name = "TrackForgeApp")
public class TrackForgeAppPlugin extends Plugin {
    @PluginMethod
    public void openPlayStore(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                Intent store = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=io.trackforge.app"));
                store.setPackage("com.android.vending");
                try { getActivity().startActivity(store); }
                catch (ActivityNotFoundException unavailable) {
                    getActivity().startActivity(new Intent(Intent.ACTION_VIEW,
                            Uri.parse("https://play.google.com/store/apps/details?id=io.trackforge.app")));
                }
                call.resolve();
            } catch (RuntimeException error) { call.reject("Could not open Google Play.", error); }
        });
    }

    @PluginMethod
    public void exit(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            call.resolve();
            getActivity().finish();
        });
    }
}
