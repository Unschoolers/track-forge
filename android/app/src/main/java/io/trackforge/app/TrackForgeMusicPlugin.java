package io.trackforge.app;

import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.util.Log;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

/** Streams bundled game music without claiming exclusive Android audio focus. */
@CapacitorPlugin(name = "TrackForgeMusic")
public class TrackForgeMusicPlugin extends Plugin {
    private static final String TAG = "TrackForgeMusic";
    private static final Pattern ASSET = Pattern.compile(
        "assets/(main-menu|grass-race|cityscape-race|desert-race|kids-room-race)(-[A-Za-z0-9_-]+)?\\.mp3"
    );
    private final Map<String, Deck> decks = new HashMap<>();
    private boolean foreground = true;

    private static final class Deck {
        final MediaPlayer player = new MediaPlayer();
        boolean prepared;
        boolean wanted;
        float volume;
        PluginCall pending;
    }

    static boolean isMusicAsset(String path) {
        return path != null && ASSET.matcher(path).matches();
    }

    @PluginMethod
    public void play(PluginCall call) {
        String path = call.getString("path");
        if (!isMusicAsset(path)) {
            call.reject("Invalid bundled music asset");
            return;
        }
        getActivity().runOnUiThread(() -> playDeck(path, call));
    }

    private void playDeck(String path, PluginCall call) {
        if (!foreground) {
            call.reject("Game is in the background");
            return;
        }
        Deck deck = decks.get(path);
        if (deck == null) {
            deck = new Deck();
            decks.put(path, deck);
            deck.pending = call;
            deck.wanted = true;
            deck.volume = volume(call);
            prepare(path, deck);
            return;
        }
        finishPending(deck);
        deck.pending = call;
        deck.wanted = true;
        deck.volume = volume(call);
        if (deck.prepared) start(deck);
    }

    private void prepare(String path, Deck deck) {
        try (AssetFileDescriptor asset = getContext().getAssets().openFd("public/" + path)) {
            deck.player.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_GAME)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build());
            deck.player.setDataSource(asset.getFileDescriptor(), asset.getStartOffset(), asset.getLength());
            deck.player.setOnPreparedListener(player -> {
                if (decks.get(path) != deck) return;
                deck.prepared = true;
                player.setLooping(true);
                if (deck.wanted && foreground) start(deck);
            });
            deck.player.setOnErrorListener((player, what, extra) -> {
                fail(path, deck, "MediaPlayer error " + what + "/" + extra);
                return true;
            });
            deck.player.prepareAsync();
        } catch (IOException | RuntimeException error) {
            fail(path, deck, "Could not prepare music: " + error.getMessage());
        }
    }

    private void start(Deck deck) {
        deck.player.setVolume(deck.volume, deck.volume);
        deck.player.start();
        finishPending(deck);
    }

    private void finishPending(Deck deck) {
        if (deck.pending != null) {
            deck.pending.resolve();
            deck.pending = null;
        }
    }

    private void fail(String path, Deck deck, String message) {
        Log.e(TAG, message);
        if (deck.pending != null) {
            deck.pending.reject(message);
            deck.pending = null;
        }
        if (decks.get(path) == deck) decks.remove(path);
        deck.player.release();
    }

    private static float volume(PluginCall call) {
        Float value = call.getFloat("volume", 0f);
        return value == null || !Float.isFinite(value) ? 0f : Math.max(0f, Math.min(1f, value));
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            Deck deck = decks.get(call.getString("path"));
            if (deck != null) {
                deck.volume = volume(call);
                if (deck.prepared) deck.player.setVolume(deck.volume, deck.volume);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            Deck deck = decks.get(call.getString("path"));
            if (deck != null) pauseDeck(deck);
            call.resolve();
        });
    }

    private void pauseDeck(Deck deck) {
        deck.wanted = false;
        if (deck.prepared && deck.player.isPlaying()) deck.player.pause();
        finishPending(deck);
    }

    @PluginMethod
    public void release(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            Deck deck = decks.remove(call.getString("path"));
            if (deck != null) releaseDeck(deck);
            call.resolve();
        });
    }

    private void releaseDeck(Deck deck) {
        finishPending(deck);
        deck.player.release();
    }

    @Override
    protected void handleOnPause() {
        foreground = false;
        for (Deck deck : decks.values()) pauseDeck(deck);
    }

    @Override
    protected void handleOnResume() {
        foreground = true;
        // The shared music controller decides which song to resume.
    }

    @Override
    protected void handleOnDestroy() {
        for (Deck deck : decks.values()) releaseDeck(deck);
        decks.clear();
    }
}
