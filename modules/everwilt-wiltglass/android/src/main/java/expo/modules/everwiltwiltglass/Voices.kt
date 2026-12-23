package expo.modules.everwiltwiltglass

import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sin

/**
 * The instrument's sounds, all offline. Heartbeat and Deep 808 are recordings the owner chose; the rest
 * are original synthesis (C16-H). Output is mono float in [-1, 1], peaking at most at its role's gain
 * (accent: the accent intensity, beat 0.8, subdivision 0.5) for everything but the original five, which
 * are unchanged. The engine ends each sound before the next onset starts, so sounds never add up.
 */
object Voices {
  val TONES = listOf("click", "woodblock", "beep", "bell", "chime", "tick", "percussion", "brass", "heartbeat", "thump", "deep808")

  enum class Role { ACCENT, BEAT, SUB }

  /** Sounds whose length depends on the time to the next onset (rendered per gap by the engine). */
  val FITTED = setOf("heartbeat")

  /** From the start of the lub to the start of the dub, as recorded (scripts/wiltglass_samples.py). */
  const val DUB_AT_SECONDS = 13114.0 / 44100.0

  fun gain(role: Role, accentLevel: Double = 1.0): Double = when (role) {
    Role.ACCENT -> accentLevel.coerceIn(0.0, 1.0)
    Role.BEAT -> 0.8
    Role.SUB -> 0.5
  }

  /**
   * [accentLevel] scales the accent role only (1.0 is the level accents always had).
   * [gapSeconds] is the time until the next onset; only fitted sounds use it.
   */
  fun render(tone: String, role: Role, sampleRate: Int, accentLevel: Double = 1.0, gapSeconds: Double = Double.POSITIVE_INFINITY): FloatArray {
    val pitch = when (role) { Role.ACCENT -> 1.5; Role.BEAT -> 1.0; Role.SUB -> 0.8 }
    val gain = gain(role, accentLevel)
    val sr = sampleRate
    return when (tone) {
      "click" -> click(sr, gain, pitch)
      "woodblock" -> partials(sr, 0.045, 0.012, gain, listOf(1200.0 * pitch to 1.0, 2650.0 * pitch to 0.35))
      "beep" -> partials(sr, 0.035, 1.0, gain * 0.7, listOf(1000.0 * pitch to 1.0))
      "bell" -> partials(sr, 0.40, 0.12, gain, listOf(880.0 * pitch to 1.0, 1760.0 * pitch to 0.5, 2640.0 * pitch to 0.25))
      "chime" -> partials(sr, 0.25, 0.08, gain, listOf(1320.0 * pitch to 1.0, 2640.0 * pitch to 0.4))
      // Mechanical tick: a very short bright noise snap over a small metal resonance.
      "tick" -> mix(gain, noise(sr, 0.010, 0.0012, 0.85, 0x1F3A5C7EL) to 0.6, partials(sr, 0.010, 0.0025, 1.0, listOf(3400.0 * pitch to 1.0, 5100.0 * pitch to 0.4)) to 0.4)
      // Soft percussion: dark, breathy noise with a low body; no sharp transient.
      "percussion" -> mix(gain, noise(sr, 0.090, 0.020, (0.10 * pitch).coerceIn(0.05, 0.3), 0x5DEECE66L) to 0.65, partials(sr, 0.090, 0.030, 1.0, listOf(190.0 * pitch to 1.0, 380.0 * pitch to 0.3)) to 0.35)
      // Brass strike: a struck brass plate, inharmonic partials with a bright start and a shorter ring than the bell.
      "brass" -> partials(sr, 0.30, 0.09, gain, listOf(620.0 * pitch to 1.0, 1438.0 * pitch to 0.6, 2635.0 * pitch to 0.35, 4110.0 * pitch to 0.18))
      "heartbeat" -> heartbeat(sr, gain, gapSeconds)
      // Bass thump: a low drum with a falling pitch; the 2nd and 3rd harmonics keep it audible on phone speakers.
      "thump" -> mix(gain, drop(sr, 0.18, 0.055, 95.0 * pitch, 58.0 * pitch, 0.025, listOf(1.0 to 1.0, 2.0 to 0.55, 3.0 to 0.3)) to 0.85, noise(sr, 0.004, 0.001, 0.4, 0x2545F491L) to 0.15)
      // Deep 808 (Freesound 208447): the recording as supplied; role and accent change level only.
      "deep808" -> level(Samples.at("deep808", sr, 1.0), gain)
      else -> throw IllegalArgumentException("unknown tone")
    }
  }

  /**
   * The owner-approved recording (Freesound 670465): one real lub-dub on every onset. Given room it is
   * exactly as recorded. When the next onset is close, the silence between lub and dub shrinks first, so
   * the recorded sound and its pitch are untouched; only below about 260 ms are the two parts themselves
   * shortened (which raises their pitch). It ends by 85% of the gap. Role and accent change level only.
   */
  internal fun heartbeat(sr: Int, gain: Double, gapSeconds: Double): FloatArray {
    var lub = Samples.at("heart-lub", sr, 1.0)
    var dub = Samples.at("heart-dub", sr, 1.0)
    var dubAt = (DUB_AT_SECONDS * sr).toInt()
    if (gapSeconds.isFinite() && gapSeconds > 0) {
      val room = (0.85 * gapSeconds * sr).toInt().coerceAtLeast(2)
      if (dubAt + dub.size > room) {
        if (lub.size + dub.size > room) {
          val k = room.toDouble() / (lub.size + dub.size + 2)
          lub = Samples.at("heart-lub", sr, k); dub = Samples.at("heart-dub", sr, k)
        }
        dubAt = maxOf(lub.size, room - dub.size)
      }
    }
    val out = FloatArray(dubAt + dub.size)
    lub.copyInto(out)
    dub.copyInto(out, dubAt)
    return level(out, gain)
  }

  /** Scales a recording to peak at [gain], easing its last 2 ms to zero. */
  private fun level(s: FloatArray, gain: Double): FloatArray {
    val peak = s.maxOf { kotlin.math.abs(it) }.coerceAtLeast(1e-9f)
    val fade = (s.size / 20).coerceIn(1, 96)
    return FloatArray(s.size) { i -> (gain * s[i] / peak * min(1.0, (s.size - 1 - i).toDouble() / fade)).toFloat() }
  }

  /** Weighted sum of unit-peak parts, scaled to [gain]. Parts may differ in length. */
  private fun mix(gain: Double, vararg parts: Pair<FloatArray, Double>): FloatArray {
    val n = parts.maxOf { it.first.size }
    val norm = parts.sumOf { it.second }
    return FloatArray(n) { i ->
      var v = 0.0
      for ((s, w) in parts) if (i < s.size) v += w * s[i]
      (gain * v / norm).toFloat().coerceIn(-1f, 1f)
    }
  }

  /** Sum of sines with exponential decay (tau seconds) and 2 ms fade in/out (no clicks). */
  private fun partials(sr: Int, seconds: Double, tau: Double, gain: Double, parts: List<Pair<Double, Double>>): FloatArray {
    val n = (sr * seconds).toInt().coerceAtLeast(1)
    val fade = (sr * 0.002).toInt().coerceAtLeast(1)
    val norm = parts.sumOf { it.second }
    return FloatArray(n) { i ->
      val t = i.toDouble() / sr
      var v = 0.0
      for ((f, a) in parts) v += a * sin(2 * PI * f * t)
      val env = exp(-t / tau) * min(1.0, i.toDouble() / fade) * min(1.0, (n - 1 - i).toDouble() / fade)
      (gain * env * v / norm).toFloat()
    }
  }

  /**
   * Low tone whose pitch falls from [f0] to [f1] (time constant [dropTau]), with harmonics
   * (multiple to weight), exponential decay [tau] and 2 ms edges. Unit peak at most.
   */
  private fun drop(sr: Int, seconds: Double, tau: Double, f0: Double, f1: Double, dropTau: Double, harmonics: List<Pair<Double, Double>>): FloatArray {
    val n = (sr * seconds).toInt().coerceAtLeast(1)
    val fade = (sr * 0.002).toInt().coerceAtLeast(1)
    val norm = harmonics.sumOf { it.second }
    var phase = 0.0
    return FloatArray(n) { i ->
      val t = i.toDouble() / sr
      val f = f1 + (f0 - f1) * exp(-t / dropTau.coerceAtLeast(1e-4))
      phase += 2 * PI * f / sr
      var v = 0.0
      for ((m, a) in harmonics) v += a * sin(m * phase)
      val env = exp(-t / tau.coerceAtLeast(1e-4)) * min(1.0, i.toDouble() / fade) * min(1.0, (n - 1 - i).toDouble() / fade)
      (env * v / norm).toFloat()
    }
  }

  /** One-pole low-passed noise ([alpha] 0..1: higher is brighter), exponential decay; deterministic seed. Unit peak at most. */
  private fun noise(sr: Int, seconds: Double, tau: Double, alpha: Double, seed0: Long): FloatArray {
    val n = (sr * seconds).toInt().coerceAtLeast(1)
    val fade = (sr * 0.002).toInt().coerceAtLeast(1)
    var seed = seed0
    var prev = 0.0
    val raw = DoubleArray(n) { i ->
      seed = (seed * 6364136223846793005L + 1442695040888963407L)
      val white = ((seed ushr 33).toDouble() / (1L shl 31).toDouble()) * 2 - 1
      prev += alpha * (white - prev)
      prev * exp(-i.toDouble() / (sr * tau)) * min(1.0, (n - 1 - i).toDouble() / fade)
    }
    val peak = raw.maxOf { kotlin.math.abs(it) }.coerceAtLeast(1e-9)
    return FloatArray(n) { (raw[it] / peak).toFloat() }
  }

  /** Short filtered noise burst; deterministic (fixed LCG seed) so it sounds identical every time. */
  private fun click(sr: Int, gain: Double, pitch: Double): FloatArray {
    val n = (sr * 0.012).toInt()
    var seed = 0x2545F491L
    var prev = 0.0
    val alpha = (0.35 * pitch).coerceIn(0.1, 0.9)
    return FloatArray(n) { i ->
      seed = (seed * 6364136223846793005L + 1442695040888963407L)
      val white = ((seed ushr 33).toDouble() / (1L shl 31).toDouble()) * 2 - 1
      prev += alpha * (white - prev)
      val env = exp(-i.toDouble() / (sr * 0.0025))
      (gain * env * prev * 1.6).toFloat().coerceIn(-1f, 1f)
    }
  }
}
