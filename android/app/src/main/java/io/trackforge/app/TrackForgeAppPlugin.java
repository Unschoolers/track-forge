package io.trackforge.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Native application information and lifecycle actions. */
@CapacitorPlugin(name = "TrackForgeApp")
public class TrackForgeAppPlugin extends Plugin {
    @PluginMethod
    public void getInstalledRelease(PluginCall call) {
        try {
            call.resolve(releaseInfo(installedReleaseChannel(), BuildConfig.VERSION_CODE, BuildConfig.VERSION_NAME));
        } catch (PackageManager.NameNotFoundException | RuntimeException error) {
            call.reject("Could not read the installed Android release.", error);
        }
    }

    private String installedReleaseChannel() throws PackageManager.NameNotFoundException {
        if (BuildConfig.PLAY_DISTRIBUTION) return "play";
        return TrackForgeUpdatesPlugin.updateChannel(getContext().getPackageManager()
                .getPackageInfo(getContext().getPackageName(), PackageManager.GET_META_DATA));
    }

    static JSObject releaseInfo(String channel, int versionCode, String versionName) {
        JSObject release = new JSObject();
        release.put("channel", channel);
        release.put("versionCode", versionCode);
        release.put("versionName", versionName);
        if ("play".equals(channel)) return release;

        // GitHub APK version codes and names follow scripts/android-build-policy.mjs.
        int encoded = versionCode - TrackForgeUpdatesPlugin.RELEASE_VERSION_OFFSET;
        int run = encoded / TrackForgeUpdatesPlugin.ATTEMPTS_PER_RUN;
        int attempt = encoded % TrackForgeUpdatesPlugin.ATTEMPTS_PER_RUN;
        if (run > 0 && attempt > 0 && ("2.0." + run + "." + attempt).equals(versionName)) {
            release.put("run", run);
            release.put("attempt", attempt);
        }
        return release;
    }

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
