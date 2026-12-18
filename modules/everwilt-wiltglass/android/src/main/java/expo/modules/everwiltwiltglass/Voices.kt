package expo.modules.everwiltwiltglass

import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sin

/** Synthesized, offline tones. Pure functions; output is mono float in [-1, 1]. */
object Voices {
  val TONES = listOf("click", "woodblock", "beep", "bell", "chime")

  enum class Role { ACCENT, BEAT, SUB }

  fun render(tone: String, role: Role, sampleRate: Int): FloatArray {
    val pitch = when (role) { Role.ACCENT -> 1.5; Role.BEAT -> 1.0; Role.SUB -> 0.8 }
    val gain = when (role) { Role.ACCENT -> 1.0; Role.BEAT -> 0.8; Role.SUB -> 0.5 }
    return when (tone) {
      "click" -> click(sampleRate, gain, pitch)
      "woodblock" -> partials(sampleRate, 0.045, 0.012, gain, listOf(1200.0 * pitch to 1.0, 2650.0 * pitch to 0.35))
      "beep" -> partials(sampleRate, 0.035, 1.0, gain * 0.7, listOf(1000.0 * pitch to 1.0))
      "bell" -> partials(sampleRate, 0.40, 0.12, gain, listOf(880.0 * pitch to 1.0, 1760.0 * pitch to 0.5, 2640.0 * pitch to 0.25))
      "chime" -> partials(sampleRate, 0.25, 0.08, gain, listOf(1320.0 * pitch to 1.0, 2640.0 * pitch to 0.4))
      else -> throw IllegalArgumentException("unknown tone")
    }
  }

  /** Sum of sines with exponential decay (tau seconds) and 2 ms fade in/out (no clicks). */
  private fun partials(sr: Int, seconds: Double, tau: Double, gain: Double, parts: List<Pair<Double, Double>>): FloatArray {
    val n = (sr * seconds).toInt()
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
