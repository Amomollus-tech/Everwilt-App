package expo.modules.everwiltwiltglass

/**
 * Recorded sounds bundled as 44.1 kHz 16-bit mono WAVs (src/main/resources/wiltglass), decoded once.
 * No Android dependencies, so the unit tests use the same files the app ships.
 */
internal object Samples {
  private const val RATE = 44_100
  private val decoded = HashMap<String, FloatArray>()

  /** The recording at [sr] frames per second, its length scaled by [stretch] (1.0 is as recorded). */
  fun at(name: String, sr: Int, stretch: Double): FloatArray {
    val src = load(name)
    if (sr == RATE && stretch == 1.0) return src.copyOf()
    val n = (src.size.toLong() * sr * stretch / RATE).toInt().coerceAtLeast(1)
    val step = src.size.toDouble() / n
    // Linear interpolation: these recordings hold almost nothing above 300 Hz.
    return FloatArray(n) { i ->
      val x = i * step
      val a = x.toInt().coerceAtMost(src.size - 1)
      val b = (a + 1).coerceAtMost(src.size - 1)
      (src[a] + (src[b] - src[a]) * (x - a)).toFloat()
    }
  }

  @Synchronized private fun load(name: String): FloatArray = decoded.getOrPut(name) {
    val bytes = Samples::class.java.getResourceAsStream("/wiltglass/$name.wav")?.use { it.readBytes() }
      ?: throw IllegalStateException("missing sound $name")
    // Written by scripts/wiltglass_samples.py: a plain 44-byte header, then the samples.
    check(bytes.size > 44 && String(bytes, 36, 4, Charsets.US_ASCII) == "data") { "unexpected sound file $name" }
    FloatArray((bytes.size - 44) / 2) { i -> ((bytes[45 + 2 * i].toInt() shl 8) or (bytes[44 + 2 * i].toInt() and 0xFF)) / 32768f }
  }
}
