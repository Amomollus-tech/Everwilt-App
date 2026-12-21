package expo.modules.everwiltseed

import android.content.Context
import android.net.Uri
import android.os.Looper
import android.util.Log
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer

/**
 * Slice 1b: one ExoPlayer for local content URIs. Main thread only.
 * Audio focus is handled by Media3 (handleAudioFocus = true), so the system
 * focus stack decides between this player and the Wiltglass engine: whichever
 * starts takes focus and the other is told it lost it. No network sources.
 * Practice mode (2026-12-21): Wiltglass in mix mode requests no focus, so this player keeps
 * playing under it; [setVolume] is the music side of the practice balance.
 */
class SeedPlayer(private val context: Context) {
  private var player: ExoPlayer? = null
  var lastStop: String = "none"; private set
  var lastError: String? = null; private set
  private var volume = 1f

  private fun ensure(): ExoPlayer {
    check(Looper.myLooper() == Looper.getMainLooper()) { "main-thread-only" }
    player?.let { return it }
    val p = ExoPlayer.Builder(context).build()
    p.setAudioAttributes(
      AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
      /* handleAudioFocus = */ true,
    )
    p.setHandleAudioBecomingNoisy(true)
    p.volume = volume
    p.addListener(object : Player.Listener {
      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS) lastStop = "audio-focus-lost"
        if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY) lastStop = "headphones-removed"
      }
      override fun onPlaybackStateChanged(state: Int) { if (state == Player.STATE_ENDED) lastStop = "ended" }
      override fun onPlayerError(error: PlaybackException) {
        lastError = error.errorCodeName // a code, never the URI or file name
        lastStop = "error"
        Log.w(TAG, "playback error ${error.errorCodeName}")
      }
    })
    player = p
    return p
  }

  /** Playlist queue (owner, 2026-12-21): [ids] are library entry ids, reported back as the current track. */
  fun playQueue(uris: List<Uri>, ids: List<String>, startIndex: Int) {
    require(uris.isNotEmpty() && uris.size == ids.size && uris.size <= MAX_QUEUE) { "bad-queue" }
    require(uris.all { it.scheme == "content" }) { "content-uri-only" }
    require(startIndex in uris.indices) { "bad-start" }
    val p = ensure()
    lastError = null
    lastStop = "playing"
    p.setMediaItems(uris.indices.map { MediaItem.Builder().setUri(uris[it]).setMediaId(ids[it]).build() }, startIndex, 0L)
    p.prepare()
    p.playWhenReady = true
  }

  fun next() { player?.let { if (it.hasNextMediaItem()) { it.seekToNextMediaItem(); recover(it) } } }

  /** Restarts the track if it has played a few seconds, otherwise goes to the previous one (Media3 default). */
  fun previous() { player?.let { it.seekToPrevious(); recover(it) } }

  /** G22 #3: after a track failed the player sits idle; skipping must prepare and play again. */
  private fun recover(p: ExoPlayer) {
    if (p.playbackState == Player.STATE_IDLE || lastStop == "error") {
      lastError = null
      lastStop = "playing"
      p.prepare()
      p.playWhenReady = true
    }
  }

  fun setShuffle(on: Boolean) { ensure().shuffleModeEnabled = on }

  fun setRepeat(mode: String) {
    ensure().repeatMode = when (mode) { "one" -> Player.REPEAT_MODE_ONE; "all" -> Player.REPEAT_MODE_ALL; else -> Player.REPEAT_MODE_OFF }
  }

  fun play(uri: Uri) {
    require(uri.scheme == "content") { "content-uri-only" }
    val p = ensure()
    lastError = null
    lastStop = "playing"
    // G22 #2: a single track never inherits a playlist's repeat or shuffle.
    p.repeatMode = Player.REPEAT_MODE_OFF
    p.shuffleModeEnabled = false
    p.setMediaItem(MediaItem.fromUri(uri))
    p.prepare()
    p.playWhenReady = true
  }

  /** [reason]: "stopped" (owner), or "app-background" (no background playback until the owner enables it, G16 #6). */
  fun stop(reason: String = "stopped") {
    val p = player ?: return
    val wasActive = p.playWhenReady || p.isPlaying
    p.stop(); p.clearMediaItems()
    if (wasActive || reason == "stopped") lastStop = reason
  }

  fun setVolume(v: Float) {
    check(Looper.myLooper() == Looper.getMainLooper()) { "main-thread-only" }
    volume = v.coerceIn(0f, 1f)
    player?.volume = volume
  }

  fun release() {
    player?.release()
    player = null
  }

  fun state(): Map<String, Any?> {
    val p = player
    return mapOf(
      "playing" to (p?.isPlaying ?: false),
      // Wants to play but can't, e.g. another app holds the audio focus (G16 #5).
      "suppressed" to (p != null && p.playWhenReady && !p.isPlaying && p.playbackState == Player.STATE_READY),
      "positionMs" to (p?.currentPosition ?: 0L).toDouble(),
      "durationMs" to (p?.duration?.takeIf { it != C.TIME_UNSET } ?: -1L).toDouble(),
      "lastStop" to lastStop,
      "error" to lastError,
      "volume" to volume.toDouble(),
      "currentId" to p?.currentMediaItem?.mediaId?.takeIf { it.isNotEmpty() },
      "index" to (p?.currentMediaItemIndex ?: 0),
      "count" to (p?.mediaItemCount ?: 0),
      "shuffle" to (p?.shuffleModeEnabled ?: false),
      "repeat" to when (p?.repeatMode) { Player.REPEAT_MODE_ONE -> "one"; Player.REPEAT_MODE_ALL -> "all"; else -> "off" },
      "hasNext" to (p?.hasNextMediaItem() ?: false),
    )
  }

  companion object { const val TAG = "EverwiltSeed"; const val MAX_QUEUE = 1000 }
}
