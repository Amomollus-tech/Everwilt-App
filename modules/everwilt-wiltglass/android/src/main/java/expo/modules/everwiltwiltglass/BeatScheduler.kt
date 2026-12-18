package expo.modules.everwiltwiltglass

import kotlin.math.roundToLong

/**
 * Sample-accurate beat/subdivision scheduler (no Android dependencies).
 *
 * Time is measured in audio frames from the start of the session. Each beat has a
 * length of 60 * sampleRate / bpm frames (kept fractional, so long sessions don't
 * drift). A rhythm pattern lists event offsets within a beat as fractions in [0, 1);
 * offset 0 is the primary beat. Tempo, beats-per-bar and pattern changes take
 * effect at the next beat boundary, never mid-beat.
 */
class BeatScheduler(val sampleRate: Int, bpm: Double, beatsPerBar: Int, pattern: DoubleArray) {
  data class Event(val frame: Long, val beat: Long, val sub: Int, val primary: Boolean, val accent: Boolean)

  init { validate(bpm, beatsPerBar, pattern) }

  var bpm = bpm; private set
  var beatsPerBar = beatsPerBar; private set
  var pattern: DoubleArray = pattern.copyOf(); private set

  private var pendingBpm: Double? = null
  private var pendingBeatsPerBar: Int? = null
  private var pendingPattern: DoubleArray? = null

  /** Exact (fractional) frame at which the current beat started. */
  var beatStart = 0.0; private set
  var beatIndex = 0L; private set
  private var sub = 0

  var primaryCount = 0L; private set
  var subdivisionCount = 0L; private set

  val beatLength: Double get() = 60.0 * sampleRate / bpm

  fun setTempo(newBpm: Double) { validate(newBpm, beatsPerBar, pattern); pendingBpm = newBpm }
  fun setBeatsPerBar(n: Int) { validate(bpm, n, pattern); pendingBeatsPerBar = n }
  fun setPattern(p: DoubleArray) { validate(bpm, beatsPerBar, p); pendingPattern = p.copyOf() }

  /** Restart the beat grid at [frame] (used on resume), keeping the beat count. */
  fun rebase(frame: Long) {
    beatStart = frame.toDouble()
    sub = 0
    applyPending()
  }

  fun next(): Event {
    val frame = (beatStart + pattern[sub] * beatLength).roundToLong()
    val primary = sub == 0
    val accent = primary && beatsPerBar > 0 && beatIndex % beatsPerBar == 0L
    val e = Event(frame, beatIndex, sub, primary, accent)
    if (primary) primaryCount++ else subdivisionCount++
    sub++
    if (sub >= pattern.size) {
      sub = 0
      beatStart += beatLength
      beatIndex++
      applyPending()
    }
    return e
  }

  private fun applyPending() {
    pendingBpm?.let { bpm = it }
    pendingBeatsPerBar?.let { beatsPerBar = it }
    pendingPattern?.let { pattern = it }
    pendingBpm = null; pendingBeatsPerBar = null; pendingPattern = null
  }

  companion object {
    const val MIN_BPM = 30.0
    const val MAX_BPM = 250.0

    fun validate(bpm: Double, beatsPerBar: Int, pattern: DoubleArray) {
      require(bpm.isFinite() && bpm in MIN_BPM..MAX_BPM) { "bpm out of range" }
      require(beatsPerBar in 0..8) { "beatsPerBar out of range" }
      require(pattern.isNotEmpty() && pattern.size <= 12) { "pattern size" }
      require(pattern[0] == 0.0) { "pattern must start on the beat" }
      for (i in pattern.indices) {
        require(pattern[i] >= 0.0 && pattern[i] < 1.0) { "offset out of range" }
        if (i > 0) require(pattern[i] > pattern[i - 1]) { "offsets must increase" }
      }
    }
  }
}
