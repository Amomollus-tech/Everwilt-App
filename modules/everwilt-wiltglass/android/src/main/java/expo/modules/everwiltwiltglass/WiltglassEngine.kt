package expo.modules.everwiltwiltglass

import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.os.Build
import android.os.Process
import android.os.SystemClock
import android.util.Log
import java.util.ArrayDeque
import java.util.Arrays

/** Thrown to JS as a rejected start/resume; the message is a stable code. */
class WiltglassStartException(code: String) : IllegalStateException(code)

/**
 * One instrument engine (review R5 #4/#5/#6).
 *
 * Lifecycle: every start or resume creates a [Session] that owns its AudioTrack,
 * writer thread, focus request and playback clock. Control operations
 * (start/pause/resume/stop/focus callbacks) are serialized on [control]. Shared
 * state (scheduler, counts, trace ring) is mutated only under [lock] and only by
 * the session that is [current]; an old writer that hasn't exited yet can't touch
 * the next session. Pause ends the session (track released, focus abandoned) and
 * keeps settings and counts; resume starts a new one on a fresh beat. Focus must
 * be granted before anything plays; loss stops (permanent) or pauses (transient)
 * and never auto-resumes.
 */
class WiltglassEngine(private val audioManager: AudioManager?, private val sampleRate: Int = 48_000) {
  data class Config(
    val bpm: Double, val beatsPerBar: Int, val pattern: DoubleArray, val cycleBeats: Int,
    val tone: String, val volume: Float,
    /** Practice mode (owner, 2026-12-21): play along with music instead of taking the audio. */
    val mix: Boolean = false,
    /** C16-H: the accent's own sound and intensity (defaults: the accent the beat sound always had). */
    val accentTone: String = tone, val accentLevel: Double = 1.0,
  )

  /**
   * A sound being played. [end] is where it stops: its length, or earlier when the next onset
   * starts (C16-H: sounds never overlap, so they can't add up and clip). The last [CHOKE] samples
   * before an early end fade out.
   */
  private class Active(val samples: FloatArray, var pos: Int, var delay: Int) {
    var end = samples.size
    var fadeFrom = samples.size
  }

  private inner class Session(val gen: Long) {
    var track: AudioTrack? = null
    var thread: Thread? = null
    var focus: AudioFocusRequest? = null
    var focusListener: AudioManager.OnAudioFocusChangeListener? = null
    @Volatile var cancelled = false
    /** Mix sessions hold no audio focus; a call or ring stops them instead (checked by the writer). */
    var mix = false
    @Volatile var callGuardFired = false
    var lastCallCheck = 0L
    /** Frames fully accepted by this session's track. */
    var framesWritten = 0L
    val head = HeadClock()
    /** Last presentation time from the audio system, refreshed twice a second (display only). */
    val stamp = AudioTimestamp()
    var stampOk = false
    var stampAt = 0L
    val startedAt = SystemClock.elapsedRealtime()
    /** Scheduled onsets not yet played: frame, and 1 for primary / 0 for subdivision. */
    val pendingOnsets = ArrayDeque<LongArray>()
  }

  private val control = Any()
  private val lock = Any()
  private var gens = 0L
  private var current: Session? = null
  private var paused = false
  private var scheduler: BeatScheduler? = null
  private var tone = "click"
  private var accentTone = "click"
  private var accentLevel = 1.0
  private var volume = 0.8f
  private var mix = false
  private var voices: Map<Voices.Role, FloatArray> = emptyMap()
  /** Fitted sounds (heartbeat) rendered per gap, keyed by role and gap in whole milliseconds. */
  private val fitted = HashMap<Long, FloatArray>()

  private val ring = 64
  private val beatFrame = LongArray(ring)
  private val beatNumber = LongArray(ring)
  private val beatLen = DoubleArray(ring)
  private val beatBars = IntArray(ring)
  private var beatsRecorded = 0L

  private var audiblePrimary = 0L
  private var audibleSubdivision = 0L
  private var activeMsBefore = 0L
  /** Session timer: playing time after which the instrument stops itself; 0 is off. Kept until changed. */
  private var limitMs = 0L
  /** Output delay last seen, in ms; -1 until the audio system reports one. Display only. */
  @Volatile private var outputDelayMs = -1L
  private var lastEndReason = "none"

  // ---- control -------------------------------------------------------------

  fun start(c: Config) = synchronized(control) {
    Log.i(TAG, "start requested bpm=${c.bpm} beats=${c.beatsPerBar} onsets=${c.pattern.size} cycle=${c.cycleBeats} tone=${c.tone} accent=${c.accentTone}@${c.accentLevel}")
    // Validate before touching the running session (G7 #1): a bad request changes nothing.
    BeatScheduler.validate(c.bpm, c.beatsPerBar, c.pattern, c.cycleBeats)
    require(c.tone in Voices.TONES && c.accentTone in Voices.TONES) { "unknown tone" }
    require(c.accentLevel.isFinite() && c.accentLevel in ACCENT_MIN..1.0) { "accent level out of range" }
    stopPreview()
    endCurrent("restarted", keepPaused = false)
    synchronized(lock) {
      scheduler = BeatScheduler(sampleRate, c.bpm, c.beatsPerBar, c.pattern, c.cycleBeats)
      setVoicesLocked(c.tone, c.accentTone, c.accentLevel)
      volume = c.volume.coerceIn(0f, 1f)
      mix = c.mix
      audiblePrimary = 0L; audibleSubdivision = 0L; activeMsBefore = 0L
      paused = false
    }
    begin()
  }

  fun pause() = synchronized(control) {
    if (current == null || paused) return@synchronized
    endCurrent("paused", keepPaused = true)
  }

  /** Resumes on a fresh beat with the same settings and counts. Throws if focus is denied. */
  fun resume() = synchronized(control) {
    if (current != null || !paused) return@synchronized
    stopPreview()
    synchronized(lock) { scheduler?.rebase(0) }
    begin() // stays paused if this throws
    synchronized(lock) { paused = false }
  }

  /** Switches practice mode. A running session restarts on a fresh beat so its focus matches. */
  fun setMix(v: Boolean) = synchronized(control) {
    val running = synchronized(lock) { current }
    // G22 #5: refuse before touching the running session.
    if (running != null && running.mix != v && v && callActive()) throw WiltglassStartException("call-active")
    synchronized(lock) { mix = v }
    if (running == null || running.mix == v) return@synchronized
    endCurrent("mix-changed", keepPaused = true)
    synchronized(lock) { scheduler?.rebase(0) }
    begin()
    synchronized(lock) { paused = false }
  }

  /** Practice mode: the music lost the audio to another app, so the click pauses too (G22 #1). */
  fun pauseFor(reason: String) = synchronized(control) {
    require(reason == "music-focus-lost") { "unknown reason" }
    val s = synchronized(lock) { current } ?: return@synchronized
    if (!s.mix) return@synchronized
    endCurrent(reason, keepPaused = true)
  }

  fun stop(reason: String = "stopped") = synchronized(control) {
    if (current == null && !paused) return@synchronized
    endCurrent(reason, keepPaused = false)
  }

  private fun onFocusChange(gen: Long, change: Int) = synchronized(control) {
    if (current?.gen != gen) return@synchronized // a retired session's callback
    when (change) {
      AudioManager.AUDIOFOCUS_LOSS -> endCurrent("audio-focus-lost", keepPaused = false)
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> endCurrent("audio-focus-paused", keepPaused = true)
      else -> Unit // gains never auto-resume
    }
  }

  /** Creates and starts a session. On any failure everything it acquired is released. Caller holds [control]. */
  private fun begin() {
    val s = Session(++gens)
    try {
      s.track = buildTrack()
      // Publish before asking for focus, so a loss delivered synchronously during
      // the request (Grok G11 #4) finds this session and retires it.
      synchronized(lock) {
        beatsRecorded = 0L
        current = s
        lastEndReason = "running"
      }
      s.mix = synchronized(lock) { mix }
      if (s.mix) {
        if (callActive()) throw WiltglassStartException("call-active")
        Log.i(TAG, "session ${s.gen} mixing: no audio focus requested")
      } else if (!requestFocus(s)) throw WiltglassStartException("audio-focus-denied")
      if (s.cancelled) throw WiltglassStartException("audio-focus-lost")
      s.track!!.play()
      s.thread = Thread({ loop(s) }, "wiltglass-audio-${s.gen}").also { it.start() }
      Log.i(TAG, "session ${s.gen} playing")
    } catch (e: Throwable) {
      synchronized(lock) {
        if (current === s) current = null
        lastEndReason = (e as? WiltglassStartException)?.message ?: "start-failed"
      }
      s.cancelled = true
      s.thread?.interrupt()
      if (s.thread == null) releaseTrack(s) // otherwise the writer releases it on exit
      abandonFocus(s)
      Log.w(TAG, "session ${s.gen} failed to start: $e")
      throw e
    }
  }

  /** Retires the current session. The writer thread releases its own track when it exits. Caller holds [control]. */
  private fun endCurrent(reason: String, keepPaused: Boolean) {
    val s: Session?
    synchronized(lock) {
      s = current
      current = null
      if (s != null) activeMsBefore += SystemClock.elapsedRealtime() - s.startedAt
      paused = keepPaused && (s != null || paused)
      if (s != null || !keepPaused) lastEndReason = reason // a late pause (call guard vs fail) never masks a failure
    }
    if (s == null) return
    s.cancelled = true
    try { s.track?.pause(); s.track?.flush() } catch (_: IllegalStateException) {} // unblocks a blocking write
    s.thread?.interrupt()
    if (s.thread !== Thread.currentThread()) s.thread?.join(500)
    if (s.thread?.isAlive == true) Log.w(TAG, "session ${s.gen} writer still exiting; it can no longer change shared state")
    abandonFocus(s)
  }

  // ---- writer --------------------------------------------------------------

  private fun buildTrack(): AudioTrack {
    val minBuf = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT)
    if (minBuf <= 0) throw WiltglassStartException("audio-unavailable")
    val builder = AudioTrack.Builder()
      .setAudioAttributes(attributes())
      .setAudioFormat(AudioFormat.Builder().setSampleRate(sampleRate).setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
      .setTransferMode(AudioTrack.MODE_STREAM)
      .setBufferSizeInBytes(maxOf(minBuf, BUFFER * 4 * 4))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) builder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
    val t = builder.build()
    if (t.state != AudioTrack.STATE_INITIALIZED) { t.release(); throw WiltglassStartException("audio-unavailable") }
    t.setVolume(volume)
    return t
  }

  private fun releaseTrack(s: Session) {
    val t = s.track ?: return
    s.track = null
    try { t.pause(); t.flush() } catch (_: IllegalStateException) {}
    t.release()
  }

  private fun headOf(s: Session, t: AudioTrack): Long =
    try { s.head.extend(t.playbackHeadPosition.toLong()) } catch (_: IllegalStateException) { s.head.extend(0L) }

  /** What is being heard now, for the display. Falls back to [head] until the audio system reports times. */
  private fun heardOf(s: Session, head: Long): Long = synchronized(s.stamp) {
    val now = System.nanoTime()
    if (s.stampAt == 0L || now - s.stampAt > 500_000_000L) {
      s.stampOk = try { s.track?.getTimestamp(s.stamp) == true && s.stamp.framePosition > 0 } catch (_: IllegalStateException) { false }
      s.stampAt = now
    }
    if (s.stampOk) heardFrame(s.stamp.framePosition, s.stamp.nanoTime, now, sampleRate, head).also { outputDelayMs = (head - it) * 1000 / sampleRate } else head
  }

  private fun loop(s: Session) {
    val t = s.track ?: return
    try { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO) } catch (e: Exception) { Log.w(TAG, "could not raise audio thread priority: $e") }
    val buf = FloatArray(BUFFER)
    val active = ArrayList<Active>()
    var next: BeatScheduler.Event? = null
    var lastStatsAt = 0L
    try {
      outer@ while (!s.cancelled) {
        Arrays.fill(buf, 0f)
        val live = synchronized(lock) {
          val sch = scheduler
          if (current !== s || sch == null) return@synchronized false
          if (next == null) next = sch.next()
          val end = s.framesWritten + BUFFER
          while (next!!.frame < end) {
            val e = next!!
            if (e.kind == BeatScheduler.Kind.MARK) {
              val i = (beatsRecorded % ring).toInt()
              beatFrame[i] = e.frame; beatNumber[i] = e.beat; beatLen[i] = e.beatLength; beatBars[i] = e.beatsPerBar
              beatsRecorded++
            } else {
              val role = if (e.accent) Voices.Role.ACCENT else if (e.primary) Voices.Role.BEAT else Voices.Role.SUB
              val at = (e.frame - s.framesWritten).toInt().coerceAtLeast(0)
              // The previous sounds end where this one starts (they were all scheduled at or before it).
              for (v in active) {
                val stopAt = v.pos + (at - v.delay).coerceAtLeast(0)
                if (stopAt < v.end) { v.end = stopAt; v.fadeFrom = maxOf(v.pos, stopAt - CHOKE) }
              }
              active.add(Active(samplesFor(role, e.gap), 0, at))
              s.pendingOnsets.addLast(longArrayOf(e.frame, if (e.primary) 1L else 0L))
            }
            next = sch.next()
          }
          true
        }
        if (!live) break@outer
        val it = active.iterator()
        while (it.hasNext()) {
          val v = it.next()
          var i = v.delay
          while (i < BUFFER && v.pos < v.end) {
            val g = if (v.pos >= v.fadeFrom) (v.end - v.pos).toFloat() / (v.end - v.fadeFrom + 1) else 1f
            buf[i] += g * v.samples[v.pos++]; i++
          }
          v.delay = 0
          if (v.pos >= v.end) it.remove()
        }
        for (i in 0 until BUFFER) buf[i] = buf[i].coerceIn(-1f, 1f)
        // Write the whole buffer: a short write keeps the remainder instead of dropping it.
        var off = 0
        var stalledSince = 0L
        while (off < BUFFER) {
          if (s.cancelled) break@outer
          val w = t.write(buf, off, BUFFER - off, AudioTrack.WRITE_BLOCKING)
          if (w < 0) { fail(s, "audio-error"); break@outer }
          if (w == 0) {
            val now = SystemClock.elapsedRealtime()
            if (stalledSince == 0L) stalledSince = now else if (now - stalledSince > 1000) { fail(s, "audio-stalled"); break@outer }
            Thread.sleep(2)
          } else { off += w; stalledSince = 0L }
        }
        val stillCurrent = synchronized(lock) {
          if (current === s) s.framesWritten += BUFFER
          current === s
        }
        if (!stillCurrent) break@outer
        // Checked here, not in JS, so the timer also works with the screen off.
        val timeUp = synchronized(lock) { limitMs > 0 && activeMsBefore + SystemClock.elapsedRealtime() - s.startedAt >= limitMs }
        if (timeUp) { Log.i(TAG, "session ${s.gen} timer done"); fail(s, "timer-done"); break@outer }
        // Some outputs (e.g. emulator null sinks) accept data faster than real
        // time; never run more than maxAhead frames ahead of actual playback.
        var head = headOf(s, t)
        drainAudible(s, head)
        while (!s.cancelled && s.framesWritten - head > maxAhead) { Thread.sleep(2); head = headOf(s, t) }
        if (s.mix && guardCall(s)) break@outer // stop writing at once; the guard thread retires the session
        if (s.framesWritten - lastStatsAt >= sampleRate * 5L) {
          lastStatsAt = s.framesWritten
          Log.i(TAG, "stats gen=${s.gen} written=${s.framesWritten} head=$head underruns=${t.underrunCount}")
        }
      }
    } catch (_: InterruptedException) {
    } catch (e: Throwable) {
      Log.e(TAG, "audio loop failed", e)
      fail(s, "audio-error")
    } finally {
      releaseTrack(s)
    }
  }

  /** Writer-side failure: ends only its own session, never a newer one. Doesn't take [control]. */
  private fun fail(s: Session, reason: String) {
    val mine: Boolean
    synchronized(lock) {
      mine = current === s
      if (mine) {
        current = null
        paused = false
        activeMsBefore += SystemClock.elapsedRealtime() - s.startedAt
        lastEndReason = reason
      }
    }
    s.cancelled = true
    if (mine) abandonFocus(s)
  }

  /** Counts onsets once the playback head has actually passed them. */
  private fun drainAudible(s: Session, head: Long) = synchronized(lock) {
    if (current !== s) return@synchronized
    while (true) {
      val o = s.pendingOnsets.peekFirst() ?: break
      if (o[0] > head) break
      s.pendingOnsets.removeFirst()
      if (o[1] == 1L) audiblePrimary++ else audibleSubdivision++
    }
  }

  private val maxAhead = sampleRate / 10L

  // ---- settings ------------------------------------------------------------

  private fun toneFor(role: Voices.Role) = if (role == Voices.Role.ACCENT) accentTone else tone

  /** Caller holds [lock]. Validates before changing anything. */
  private fun setVoicesLocked(beatTone: String, accent: String, level: Double) {
    require(beatTone in Voices.TONES && accent in Voices.TONES) { "unknown tone" }
    require(level.isFinite() && level in ACCENT_MIN..1.0) { "accent level out of range" }
    tone = beatTone; accentTone = accent; accentLevel = level
    fitted.clear()
    // Fitted sounds are rendered per gap in samplesFor; this nominal copy is only a fallback.
    voices = Voices.Role.values().associateWith { Voices.render(toneFor(it), it, sampleRate, level) }
  }

  /** Caller holds [lock]. A fitted sound (heartbeat) is shaped to the time until the next onset. */
  private fun samplesFor(role: Voices.Role, gapFrames: Double): FloatArray {
    val t = toneFor(role)
    if (t !in Voices.FITTED || gapFrames <= 0.0) return voices.getValue(role)
    val ms = (gapFrames * 1000.0 / sampleRate).toLong().coerceIn(1L, 10_000L)
    val key = role.ordinal * 100_000L + ms
    fitted[key]?.let { return it }
    if (fitted.size >= 64) fitted.clear() // tempo sweeps: keep the cache small
    return Voices.render(t, role, sampleRate, accentLevel, ms / 1000.0).also { fitted[key] = it }
  }

  fun setTempo(bpm: Double) = synchronized(lock) { scheduler?.setTempo(bpm) ?: Unit }
  fun setBeatsPerBar(n: Int) = synchronized(lock) { scheduler?.setBeatsPerBar(n) ?: Unit }
  fun setRhythm(p: DoubleArray, cycleBeats: Int, beatsPerBar: Int) = synchronized(lock) { scheduler?.setRhythm(p, cycleBeats, beatsPerBar) ?: Unit }
  fun setTone(name: String) = synchronized(lock) { setVoicesLocked(name, accentTone, accentLevel) }
  /** C16-H: the accent's sound and intensity; heard from the next accent. */
  fun setAccent(name: String, level: Double) = synchronized(lock) { setVoicesLocked(tone, name, level) }

  // ---- preview (C16-H) -----------------------------------------------------

  private val previewLock = Any()
  private var previewTrack: AudioTrack? = null

  /**
   * Plays one sound once, at [vol], for choosing a sound while the instrument is stopped. Returns
   * false (and plays nothing) while a session is running or paused: then changes are heard live.
   * A preview takes no audio focus (it is shorter than half a second); a newer preview or a start
   * stops it.
   */
  fun preview(name: String, accent: Boolean, level: Double, vol: Float): Boolean {
    require(name in Voices.TONES) { "unknown tone" }
    require(level.isFinite() && level in ACCENT_MIN..1.0) { "accent level out of range" }
    if (synchronized(lock) { current != null || paused }) return false
    val role = if (accent) Voices.Role.ACCENT else Voices.Role.BEAT
    val samples = Voices.render(name, role, sampleRate, level)
    synchronized(previewLock) {
      stopPreviewLocked()
      val t = AudioTrack.Builder()
        .setAudioAttributes(attributes())
        .setAudioFormat(AudioFormat.Builder().setSampleRate(sampleRate).setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
        .setTransferMode(AudioTrack.MODE_STATIC)
        .setBufferSizeInBytes(samples.size * 4)
        .build()
      try {
        if (t.state != AudioTrack.STATE_NO_STATIC_DATA && t.state != AudioTrack.STATE_INITIALIZED) throw WiltglassStartException("audio-unavailable")
        if (t.write(samples, 0, samples.size, AudioTrack.WRITE_BLOCKING) != samples.size) throw WiltglassStartException("audio-unavailable")
        t.setVolume(vol.coerceIn(0f, 1f))
        t.play()
      } catch (e: Throwable) {
        t.release()
        throw if (e is WiltglassStartException) e else WiltglassStartException("audio-unavailable")
      }
      previewTrack = t
      Log.i(TAG, "preview tone=$name accent=$accent frames=${samples.size}")
      val ms = samples.size * 1000L / sampleRate + 150
      Thread({
        try { Thread.sleep(ms) } catch (_: InterruptedException) {}
        synchronized(previewLock) { if (previewTrack === t) stopPreviewLocked() }
      }, "wiltglass-preview").start()
    }
    return true
  }

  fun stopPreview() = synchronized(previewLock) { stopPreviewLocked() }

  private fun stopPreviewLocked() {
    val t = previewTrack ?: return
    previewTrack = null
    try { t.stop() } catch (_: IllegalStateException) {}
    t.release()
  }

  /** Session timer in milliseconds of playing time (pauses don't count); 0 turns it off. */
  fun setLimit(ms: Long) = synchronized(lock) {
    require(ms in 0..MAX_LIMIT_MS) { "timer out of range" }
    limitMs = ms
  }

  fun setVolume(v: Float) {
    val t = synchronized(lock) { volume = v.coerceIn(0f, 1f); current?.track }
    try { t?.setVolume(volume) } catch (_: IllegalStateException) {}
  }

  fun state(): Map<String, Any?> {
    val s = synchronized(lock) { current }
    val head = s?.track?.let { t -> headOf(s, t) } ?: 0L
    if (s != null) drainAudible(s, head)
    val heard = if (s != null) heardOf(s, head) else 0L
    synchronized(lock) {
      val sch = scheduler
      val live = current === s && s != null
      var beat = -1L
      var phase = 0.0
      var heardBars = sch?.beatsPerBar ?: 0
      if (live) {
        val n = minOf(beatsRecorded, ring.toLong()).toInt()
        for (k in 0 until n) {
          val i = ((beatsRecorded - 1 - k) % ring).toInt()
          if (beatFrame[i] <= heard) {
            beat = beatNumber[i]
            heardBars = beatBars[i]
            phase = ((heard - beatFrame[i]) / beatLen[i]).coerceIn(0.0, 0.999)
            break
          }
        }
      }
      val elapsed = activeMsBefore + if (live) SystemClock.elapsedRealtime() - s!!.startedAt else 0L
      return mapOf(
        "running" to (live || paused),
        "paused" to paused,
        "bpm" to sch?.bpm,
        "beatsPerBar" to sch?.beatsPerBar,
        "heardBeatsPerBar" to heardBars,
        "limitMs" to limitMs,
        "outputDelayMs" to outputDelayMs,
        "tone" to tone,
        "accentTone" to accentTone,
        "accentLevel" to accentLevel,
        "beat" to beat,
        "phase" to phase,
        "primaryCount" to audiblePrimary,
        "subdivisionCount" to audibleSubdivision,
        "scheduledPrimary" to (sch?.scheduledPrimary ?: 0L),
        "scheduledSubdivision" to (sch?.scheduledSubdivision ?: 0L),
        "activeMs" to elapsed,
        "sampleRate" to sampleRate,
        "underruns" to (try { s?.track?.underrunCount ?: 0 } catch (_: IllegalStateException) { 0 }),
        "endReason" to lastEndReason,
        "mix" to mix,
        "session" to (s?.gen ?: 0L),
      )
    }
  }

  // ---- focus ---------------------------------------------------------------

  private fun callActive(): Boolean {
    val m = audioManager?.mode ?: return false
    // RINGTONE 1, IN_CALL 2, IN_COMMUNICATION 3, CALL_SCREENING 4 (API 30), CALL_REDIRECT 5 and COMMUNICATION_REDIRECT 6 (API 33).
    return m in 1..6
  }

  /**
   * A mix session has no focus to lose, so it watches for calls itself (about every 200 ms) and
   * pauses like a transient focus loss. Runs on the writer, so the stop happens on another thread
   * (endCurrent joins the writer).
   */
  private fun guardCall(s: Session): Boolean {
    val now = SystemClock.elapsedRealtime()
    if (s.callGuardFired || now - s.lastCallCheck < 200) return false
    s.lastCallCheck = now
    if (!callActive()) return false
    try {
      Thread({
        synchronized(control) { if (synchronized(lock) { current } === s) endCurrent("call", keepPaused = true) }
      }, "wiltglass-call-guard").start()
    } catch (e: Throwable) {
      Log.w(TAG, "call guard could not start: $e")
      return false // try again on the next check
    }
    s.callGuardFired = true
    return true
  }

  private fun attributes() = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()

  /** One focus request per session; returns true only when granted. */
  private fun requestFocus(s: Session): Boolean {
    val am = audioManager ?: return true // no audio service (tests): nothing to share with
    val gen = s.gen
    val listener = AudioManager.OnAudioFocusChangeListener { change -> onFocusChange(gen, change) }
    s.focusListener = listener
    val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(attributes())
        .setOnAudioFocusChangeListener(listener)
        .build()
      s.focus = req
      am.requestAudioFocus(req)
    } else {
      @Suppress("DEPRECATION")
      am.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
    }
    Log.i(TAG, "session ${s.gen} focus result=$result")
    return result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
  }

  private fun abandonFocus(s: Session) {
    val am = audioManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) s.focus?.let { am.abandonAudioFocusRequest(it) }
    else s.focusListener?.let {
      @Suppress("DEPRECATION")
      am.abandonAudioFocus(it)
    }
    s.focus = null
    s.focusListener = null
  }

  companion object {
    const val BUFFER = 256
    /** Fade (samples, 2 ms at 48 kHz) when a sound is cut short by the next onset. */
    const val CHOKE = 96
    const val ACCENT_MIN = 0.1
    const val MAX_LIMIT_MS = 180 * 60_000L
    const val TAG = "EverwiltWiltglass"
  }
}
