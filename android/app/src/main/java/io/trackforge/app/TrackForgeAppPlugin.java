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
            call.resolve(releaseInfo(installedReleaseChannel(), BuildConfig.VERSION_CODE, BuildConfig.VERSION_NAME,
                    BuildConfig.GITHUB_RELEASE_RUN, BuildConfig.GITHUB_RELEASE_ATTEMPT));
        } catch (PackageManager.NameNotFoundException | RuntimeException error) {
            call.reject("Could not read the installed Android release.", error);
        }
    }

    private String installedReleaseChannel() throws PackageManager.NameNotFoundException {
        if (BuildConfig.PLAY_DISTRIBUTION) return "play";
        return TrackForgeUpdatesPlugin.updateChannel(getContext().getPackageManager()
                .getPackageInfo(getContext().getPackageName(), PackageManager.GET_META_DATA));
    }

    static JSObject releaseInfo(String channel, int versionCode, String versionName, int run, int attempt) {
        JSObject release = new JSObject();
        release.put("channel", channel);
        release.put("versionCode", versionCode);
        release.put("versionName", versionName);
        if (!"production".equals(channel) && !"preview".equals(channel)) return release;

        // CI supplies the GitHub identity independently of the marketing version name.
        // Local builds have no identity unless explicitly supplied and consistent with the code.
        long expectedCode = TrackForgeUpdatesPlugin.RELEASE_VERSION_OFFSET
                + (long) run * TrackForgeUpdatesPlugin.ATTEMPTS_PER_RUN + attempt;
        if (run > 0 && attempt > 0 && attempt < TrackForgeUpdatesPlugin.ATTEMPTS_PER_RUN
                && expectedCode == versionCode) {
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
