package expo.modules.everwiltwiltglass

import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.Process
import android.os.SystemClock
import android.util.Log
import java.util.Arrays

/**
 * One instrument engine: an AudioTrack stream fed by a dedicated audio thread that
 * mixes synthesized voices at sample-exact positions from [BeatScheduler]. The
 * visual phase is derived from the track's own playback head, not a second timer.
 * Audio focus loss stops (permanent) or pauses (transient); it never auto-resumes.
 */
class WiltglassEngine(private val audioManager: AudioManager?, private val sampleRate: Int = 48_000) {
  data class Config(val bpm: Double, val beatsPerBar: Int, val pattern: DoubleArray, val tone: String, val volume: Float)

  private class Active(val samples: FloatArray, var pos: Int, var delay: Int)

  private val lock = Any()
  private var track: AudioTrack? = null
  private var thread: Thread? = null
  @Volatile private var running = false
  @Volatile private var paused = false
  private var scheduler: BeatScheduler? = null
  private var tone = "click"
  private var voices: Map<Voices.Role, FloatArray> = emptyMap()
  private var framesWritten = 0L

  private val ring = 64
  private val beatFrame = LongArray(ring)
  private val beatNumber = LongArray(ring)
  private val beatLen = DoubleArray(ring)
  private var beatsRecorded = 0L

  private var activeMs = 0L
  private var segmentStart = 0L
  private var focusRequest: AudioFocusRequest? = null
  private var lastEndReason = "none"

  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    when (change) {
      AudioManager.AUDIOFOCUS_LOSS -> stop("audio-focus-lost")
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> pause()
    }
  }

  fun start(c: Config) {
    Log.i(TAG, "start requested bpm=${c.bpm} beats=${c.beatsPerBar} subs=${c.pattern.size} tone=${c.tone}")
    stop("restarted")
    BeatScheduler.validate(c.bpm, c.beatsPerBar, c.pattern)
    require(c.tone in Voices.TONES) { "unknown tone" }
    requestFocus()
    Log.i(TAG, "audio focus requested")
    synchronized(lock) {
      scheduler = BeatScheduler(sampleRate, c.bpm, c.beatsPerBar, c.pattern)
      setToneLocked(c.tone)
      framesWritten = 0L
      lastStatsAt = 0L
      beatsRecorded = 0L
      activeMs = 0L
      segmentStart = SystemClock.elapsedRealtime()
      paused = false
    }
    val minBuf = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT)
    val builder = AudioTrack.Builder()
      .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
      .setAudioFormat(AudioFormat.Builder().setSampleRate(sampleRate).setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
      .setTransferMode(AudioTrack.MODE_STREAM)
      .setBufferSizeInBytes(maxOf(minBuf, BUFFER * 4 * 4))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) builder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
    val t = builder.build()
    Log.i(TAG, "track built state=${t.state} minBuf=$minBuf rate=${t.sampleRate}")
    t.setVolume(c.volume.coerceIn(0f, 1f))
    t.play()
    Log.i(TAG, "track playing playState=${t.playState}")
    track = t
    running = true
    lastEndReason = "running"
    thread = Thread({ loop(t) }, "wiltglass-audio").also { it.start() }
    Log.i(TAG, "audio thread started")
  }

  private val maxAhead = sampleRate / 10L
  private var lastStatsAt = 0L

  private fun headFrames(t: AudioTrack): Long = try { t.playbackHeadPosition.toLong() and 0xFFFFFFFFL } catch (_: IllegalStateException) { 0L }

  private fun setToneLocked(name: String) {
    tone = name
    voices = Voices.Role.values().associateWith { Voices.render(name, it, sampleRate) }
  }

  private fun loop(t: AudioTrack) {
    try { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO) } catch (e: Exception) { Log.w(TAG, "could not raise audio thread priority: $e") }
    Log.i(TAG, "audio loop running")
    val buf = FloatArray(BUFFER)
    val active = ArrayList<Active>()
    var next: BeatScheduler.Event? = null
    try {
      while (running) {
        if (paused) { Thread.sleep(5); next = null; active.clear(); continue }
        Arrays.fill(buf, 0f)
        synchronized(lock) {
          val s = scheduler ?: return
          if (next == null) next = s.next()
          val end = framesWritten + BUFFER
          while (next!!.frame < end) {
            val e = next!!
            val role = if (e.accent) Voices.Role.ACCENT else if (e.primary) Voices.Role.BEAT else Voices.Role.SUB
            active.add(Active(voices.getValue(role), 0, (e.frame - framesWritten).toInt().coerceAtLeast(0)))
            if (e.primary) {
              val i = (beatsRecorded % ring).toInt()
              beatFrame[i] = e.frame; beatNumber[i] = e.beat; beatLen[i] = s.beatLength
              beatsRecorded++
            }
            next = s.next()
          }
        }
        val it = active.iterator()
        while (it.hasNext()) {
          val v = it.next()
          var i = v.delay
          while (i < BUFFER && v.pos < v.samples.size) { buf[i] += v.samples[v.pos++]; i++ }
          v.delay = 0
          if (v.pos >= v.samples.size) it.remove()
        }
        for (i in 0 until BUFFER) buf[i] = buf[i].coerceIn(-1f, 1f)
        val written = t.write(buf, 0, BUFFER, AudioTrack.WRITE_BLOCKING)
        if (written < 0) { stop("audio-error"); return }
        synchronized(lock) { framesWritten += written }
        // Some outputs (e.g. emulator null sinks) accept data faster than real
        // time; never run more than MAX_AHEAD frames ahead of actual playback.
        var head = headFrames(t)
        while (running && !paused && framesWritten - head > maxAhead) { Thread.sleep(2); head = headFrames(t) }
        if (framesWritten - lastStatsAt >= sampleRate * 5L) {
          lastStatsAt = framesWritten
          Log.i(TAG, "stats written=$framesWritten head=$head ahead=${framesWritten - head} underruns=${t.underrunCount}")
        }
      }
    } catch (_: InterruptedException) {
    } catch (e: Throwable) {
      Log.e(TAG, "audio loop failed", e)
      stop("audio-error")
    }
  }

  fun pause() {
    synchronized(lock) {
      if (!running || paused) return
      paused = true
      activeMs += SystemClock.elapsedRealtime() - segmentStart
    }
    track?.pause()
  }

  /** Resumes with a fresh beat on the next buffer; counts and settings are kept. */
  fun resume() {
    synchronized(lock) {
      if (!running || !paused) return
      scheduler?.rebase(framesWritten)
      segmentStart = SystemClock.elapsedRealtime()
      requestFocus()
      paused = false
    }
    track?.play()
  }

  fun stop(reason: String = "stopped") {
    val th: Thread?
    val t: AudioTrack?
    synchronized(lock) {
      if (!running) return
      running = false
      if (!paused) activeMs += SystemClock.elapsedRealtime() - segmentStart
      paused = false
      th = thread; t = track
      thread = null; track = null
      lastEndReason = reason
    }
    th?.interrupt()
    if (th != null && th !== Thread.currentThread()) th.join(500)
    try { t?.pause(); t?.flush() } catch (_: IllegalStateException) {}
    t?.release()
    abandonFocus()
  }

  fun setTempo(bpm: Double) = synchronized(lock) { scheduler?.setTempo(bpm) ?: Unit }
  fun setBeatsPerBar(n: Int) = synchronized(lock) { scheduler?.setBeatsPerBar(n) ?: Unit }
  fun setPattern(p: DoubleArray) = synchronized(lock) { scheduler?.setPattern(p) ?: Unit }
  fun setTone(name: String) { require(name in Voices.TONES) { "unknown tone" }; synchronized(lock) { setToneLocked(name) } }
  fun setVolume(v: Float) { track?.setVolume(v.coerceIn(0f, 1f)) }

  fun state(): Map<String, Any?> {
    val t = track
    synchronized(lock) {
      val s = scheduler
      val head = try { t?.playbackHeadPosition?.toLong()?.and(0xFFFFFFFFL) ?: 0L } catch (_: IllegalStateException) { 0L }
      var beat = -1L
      var phase = 0.0
      val n = minOf(beatsRecorded, ring.toLong()).toInt()
      for (k in 0 until n) {
        val i = ((beatsRecorded - 1 - k) % ring).toInt()
        if (beatFrame[i] <= head) {
          beat = beatNumber[i]
          phase = ((head - beatFrame[i]) / beatLen[i]).coerceIn(0.0, 0.999)
          break
        }
      }
      val elapsed = activeMs + if (running && !paused) SystemClock.elapsedRealtime() - segmentStart else 0L
      return mapOf(
        "running" to running,
        "paused" to paused,
        "bpm" to s?.bpm,
        "beatsPerBar" to s?.beatsPerBar,
        "tone" to tone,
        "beat" to beat,
        "phase" to phase,
        "primaryCount" to (s?.primaryCount ?: 0L),
        "subdivisionCount" to (s?.subdivisionCount ?: 0L),
        "activeMs" to elapsed,
        "sampleRate" to sampleRate,
        "underruns" to (try { t?.underrunCount ?: 0 } catch (_: IllegalStateException) { 0 }),
        "endReason" to lastEndReason,
      )
    }
  }

  private fun requestFocus() {
    val am = audioManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        .setOnAudioFocusChangeListener(focusListener)
        .build()
      focusRequest = req
      am.requestAudioFocus(req)
    } else {
      @Suppress("DEPRECATION")
      am.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
    }
  }

  private fun abandonFocus() {
    val am = audioManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) focusRequest?.let { am.abandonAudioFocusRequest(it) }
    else {
      @Suppress("DEPRECATION")
      am.abandonAudioFocus(focusListener)
    }
    focusRequest = null
  }

  companion object {
    const val BUFFER = 256
    const val TAG = "EverwiltWiltglass"
  }
}
