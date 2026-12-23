package expo.modules.everwiltwiltglass

import kotlin.math.floor
import kotlin.math.roundToLong

/**
 * Sample-accurate rhythm scheduler (no Android dependencies), per ChatGPT C6.
 *
 * Time is audio frames from the start of the current track. A beat lasts
 * 60 * sampleRate / bpm frames (kept fractional, so long sessions don't drift).
 * A rhythm is a cycle of [cycleBeats] beats (1, or 2 for the quarter-note
 * triplet) with onset offsets in beats, in [0, cycleBeats), strictly increasing;
 * the first onset need not be on the beat (offbeat R2 starts with a rest).
 *
 * The beat grid is tracked independently of onsets: every base beat emits a
 * silent [Kind.MARK] (drives the trace and beat grouping), even when no onset
 * sounds on it. An onset is primary only if it falls exactly on a base beat, and
 * accented only if that beat starts a group. Rests never produce sound.
 * Tempo/beats/pattern changes apply at the next cycle boundary; a switch to a
 * two-beat rhythm waits for an even beat.
 */
class BeatScheduler(val sampleRate: Int, bpm: Double, beatsPerBar: Int, pattern: DoubleArray, cycleBeats: Int = 1) {
  enum class Kind { MARK, ONSET }
  data class Event(
    val frame: Long,
    val beat: Long,
    val kind: Kind,
    val primary: Boolean,
    val accent: Boolean,
    /** Beat length (frames) in force for this event's cycle. */
    val beatLength: Double,
    /**
     * Onsets: frames until the next onset of this rhythm at this cycle's tempo (C16-H, so a
     * heartbeat fits before the next sound). A change applied at the next cycle can make the real
     * gap differ; the engine also ends each sound at the next onset. Marks: 0.
     */
    val gap: Double = 0.0,
    /** Beats per bar in force for this event's cycle, so a display can match the accent being heard. */
    val beatsPerBar: Int = 0,
  )

  init { validate(bpm, beatsPerBar, pattern, cycleBeats) }

  var bpm = bpm; private set
  var beatsPerBar = beatsPerBar; private set
  var pattern: DoubleArray = pattern.copyOf(); private set
  var cycleBeats = cycleBeats; private set

  private var pendingBpm: Double? = null
  private var pendingBeatsPerBar: Int? = null
  private var pendingPattern: Pair<DoubleArray, Int>? = null

  /** Exact (fractional) frame at which the current cycle started. */
  var cycleStart = 0.0; private set
  /** Beat number of the first base beat of the current cycle. */
  var cycleBeatBase = 0L; private set
  private var queue: List<Event> = emptyList()
  private var qi = 0

  var scheduledPrimary = 0L; private set
  var scheduledSubdivision = 0L; private set

  val beatLength: Double get() = 60.0 * sampleRate / bpm

  init { buildCycle() }

  fun setTempo(newBpm: Double) {
    validate(newBpm, effBeats(), effPattern().first, effPattern().second); pendingBpm = newBpm
  }
  fun setBeatsPerBar(n: Int) {
    validate(effBpm(), n, effPattern().first, effPattern().second); pendingBeatsPerBar = n
  }
  /** Changes rhythm and cycle length together (they're only valid as a pair). */
  fun setPattern(p: DoubleArray, cycle: Int = 1) {
    validate(effBpm(), effBeats(), p, cycle); pendingPattern = p.copyOf() to cycle
  }
  /** Rhythm and beats together, for switches that are only compatible as a pair (e.g. to R7 with 4 beats). */
  fun setRhythm(p: DoubleArray, cycle: Int, beats: Int) {
    validate(effBpm(), beats, p, cycle); pendingPattern = p.copyOf() to cycle; pendingBeatsPerBar = beats
  }

  private fun effBpm() = pendingBpm ?: bpm
  private fun effBeats() = pendingBeatsPerBar ?: beatsPerBar
  private fun effPattern() = pendingPattern ?: (pattern to cycleBeats)

  /** Starts a fresh cycle at [frame] (new track after resume); beat numbering continues after the last started cycle. */
  fun rebase(frame: Long) {
    if (qi > 0) cycleBeatBase += cycleBeats // the interrupted cycle counts as used
    cycleStart = frame.toDouble()
    applyPending()
    buildCycle()
  }

  fun next(): Event {
    if (qi >= queue.size) {
      cycleStart += cycleBeats * beatLength
      cycleBeatBase += cycleBeats
      applyPending()
      buildCycle()
    }
    val e = queue[qi++]
    if (e.kind == Kind.ONSET) { if (e.primary) scheduledPrimary++ else scheduledSubdivision++ }
    return e
  }

  private fun buildCycle() {
    val len = beatLength
    val out = ArrayList<Event>(cycleBeats + pattern.size)
    for (k in 0 until cycleBeats) {
      val beat = cycleBeatBase + k
      out.add(Event((cycleStart + k * len).roundToLong(), beat, Kind.MARK, primary = true, accent = isGroupStart(beat), beatLength = len, beatsPerBar = beatsPerBar))
    }
    for ((i, o) in pattern.withIndex()) {
      val whole = floor(o)
      val onBeat = o == whole
      val beat = cycleBeatBase + whole.toLong()
      val nextOffset = if (i + 1 < pattern.size) pattern[i + 1] else cycleBeats + pattern[0]
      out.add(Event((cycleStart + o * len).roundToLong(), beat, Kind.ONSET, primary = onBeat, accent = onBeat && isGroupStart(beat), beatLength = len, gap = (nextOffset - o) * len, beatsPerBar = beatsPerBar))
    }
    // Frame order; at equal frames the silent mark comes before the onset.
    out.sortWith(compareBy<Event>({ it.frame }, { it.kind.ordinal }))
    queue = out
    qi = 0
  }

  private fun isGroupStart(beat: Long) = beatsPerBar > 0 && beat % beatsPerBar == 0L

  private fun applyPending() {
    pendingBpm?.let { bpm = it }
    pendingBeatsPerBar?.let { beatsPerBar = it }
    pendingBpm = null; pendingBeatsPerBar = null
    // A two-beat rhythm starts only on an even beat, so its cycles line up with
    // beat pairs (and with groups, which are even-sized for such rhythms).
    // Otherwise the current one-beat rhythm plays one more cycle first.
    pendingPattern?.let {
      if (it.second == 1 || cycleBeatBase % it.second == 0L) { pattern = it.first; cycleBeats = it.second; pendingPattern = null }
    }
  }

  companion object {
    const val MIN_BPM = 30.0
    const val MAX_BPM = 250.0
    const val MAX_BEATS = 9

    fun validate(bpm: Double, beatsPerBar: Int, pattern: DoubleArray, cycleBeats: Int = 1) {
      require(bpm.isFinite() && bpm in MIN_BPM..MAX_BPM) { "bpm out of range" }
      require(beatsPerBar in 0..MAX_BEATS) { "beatsPerBar out of range" }
      require(cycleBeats == 1 || cycleBeats == 2) { "cycle length" }
      require(beatsPerBar % cycleBeats == 0) { "beats incompatible with a ${cycleBeats}-beat rhythm" }
      require(pattern.isNotEmpty() && pattern.size <= 12) { "pattern size" }
      for (i in pattern.indices) {
        require(pattern[i].isFinite() && pattern[i] >= 0.0 && pattern[i] < cycleBeats) { "offset out of range" }
        if (i > 0) require(pattern[i] > pattern[i - 1]) { "offsets must increase" }
      }
    }
  }
}

/**
 * The frame reaching the speaker now. The playback head runs ahead of that by the output delay (small on
 * the phone's speaker, large on Bluetooth), so a display that follows the head is early. [frame] was
 * presented at [atNanos], as the audio system reports it. Never ahead of the head, nor over 1 s behind.
 */
fun heardFrame(frame: Long, atNanos: Long, nowNanos: Long, sampleRate: Int, head: Long): Long =
  (frame + (nowNanos - atNanos) * sampleRate / 1_000_000_000L).coerceIn(maxOf(0L, head - sampleRate), maxOf(0L, head))

/** Extends AudioTrack's unsigned 32-bit playback head to 64 bits across wraps (~24.9 h at 48 kHz). */
class HeadClock {
  private var lastRaw = -1L
  private var wraps = 0L
  @Synchronized fun extend(raw32: Long): Long {
    val raw = raw32 and 0xFFFFFFFFL
    if (lastRaw >= 0 && raw < lastRaw && lastRaw - raw > 0x80000000L) wraps++
    lastRaw = raw
    return (wraps shl 32) + raw
  }
}
