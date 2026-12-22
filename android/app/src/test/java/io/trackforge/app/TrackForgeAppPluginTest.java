package io.trackforge.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import com.getcapacitor.JSObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(manifest = Config.NONE, sdk = 35)
public class TrackForgeAppPluginTest {
    @Test
    public void reportsTheGitHubReleaseAndInstalledApkChannel() {
        JSObject release = TrackForgeAppPlugin.releaseInfo("preview", 1_091_002, "2.0.910.2", 910, 2);

        assertEquals("preview", release.optString("channel"));
        assertEquals(1_091_002, release.optInt("versionCode"));
        assertEquals("2.0.910.2", release.optString("versionName"));
        assertEquals(910, release.optInt("run"));
        assertEquals(2, release.optInt("attempt"));
    }

    @Test
    public void reportsPlayVersionCodeEvenIfItLooksLikeAGitHubRelease() {
        JSObject release = TrackForgeAppPlugin.releaseInfo("play", 1_091_002, "2.0.910.2", 910, 2);

        assertEquals("play", release.optString("channel"));
        assertEquals(1_091_002, release.optInt("versionCode"));
        assertFalse(release.has("run"));
        assertFalse(release.has("attempt"));
    }

    @Test
    public void reportsGitHubIdentityRegardlessOfMarketingVersion() {
        JSObject release = TrackForgeAppPlugin.releaseInfo("production", 1_091_002, "2.1", 910, 2);

        assertEquals("production", release.optString("channel"));
        assertEquals("2.1", release.optString("versionName"));
        assertEquals(910, release.optInt("run"));
        assertEquals(2, release.optInt("attempt"));
    }

    @Test
    public void omitsGitHubIdentityForLocalOrInconsistentPackages() {
        JSObject local = TrackForgeAppPlugin.releaseInfo("production", 3, "2.0.0-local", 0, 0);
        JSObject unmarked = TrackForgeAppPlugin.releaseInfo("production", 1_091_002, "2.0.910.2", 0, 0);
        JSObject inconsistent = TrackForgeAppPlugin.releaseInfo("production", 1_091_002, "2.1", 910, 3);
        JSObject invalidAttempt = TrackForgeAppPlugin.releaseInfo("production", 1_091_100, "2.1", 910, 100);

        assertEquals("2.0.0-local", local.optString("versionName"));
        assertFalse(local.has("run"));
        assertFalse(unmarked.has("run"));
        assertFalse(inconsistent.has("attempt"));
        assertFalse(invalidAttempt.has("run"));
    }
}
