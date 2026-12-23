package expo.modules.everwiltwiltglass

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VoicesTest {
  @Test fun everyToneAndRoleStaysInRangeAndIsShort() {
    for (tone in Voices.TONES) for (role in Voices.Role.values()) {
      val s = Voices.render(tone, role, 48_000)
      assertTrue("$tone/$role empty", s.isNotEmpty())
      assertTrue("$tone/$role too long", s.size <= if (tone == "deep808") 48_000 * 3 / 2 else 48_000 / 2)
      assertTrue("$tone/$role clips", s.all { it in -1f..1f && !it.isNaN() })
    }
  }

  @Test fun accentIsLouderThanSubdivision() {
    for (tone in Voices.TONES) {
      val a = Voices.render(tone, Voices.Role.ACCENT, 48_000).maxOf { Math.abs(it) }
      val s = Voices.render(tone, Voices.Role.SUB, 48_000).maxOf { Math.abs(it) }
      assertTrue(tone, a > s)
    }
  }

  @Test fun renderingIsDeterministic() {
    assertArrayEquals(Voices.render("click", Voices.Role.BEAT, 48_000), Voices.render("click", Voices.Role.BEAT, 48_000), 0f)
  }

  @Test(expected = IllegalArgumentException::class) fun unknownToneIsRejected() { Voices.render("gong", Voices.Role.BEAT, 48_000) }

  // ---- C16-H ----

  @Test fun theApprovedSoundsExist() {
    assertEquals(listOf("click", "woodblock", "beep", "bell", "chime", "tick", "percussion", "brass", "heartbeat", "thump", "deep808"), Voices.TONES)
  }

  private fun peak(s: FloatArray) = s.maxOf { Math.abs(it) }

  @Test fun newSoundsNeverPeakAboveTheirRoleGain() {
    for (tone in listOf("tick", "percussion", "brass", "heartbeat", "thump", "deep808")) for (role in Voices.Role.values()) for (lvl in listOf(0.1, 0.5, 1.0)) {
      val s = Voices.render(tone, role, 48_000, accentLevel = lvl)
      assertTrue("$tone/$role/$lvl peak", peak(s) <= Voices.gain(role, lvl) + 1e-4f)
    }
  }

  @Test fun accentIntensityScalesOnlyTheAccent() {
    for (tone in Voices.TONES) {
      val full = peak(Voices.render(tone, Voices.Role.ACCENT, 48_000, accentLevel = 1.0))
      val half = peak(Voices.render(tone, Voices.Role.ACCENT, 48_000, accentLevel = 0.5))
      assertEquals(tone, full * 0.5f, half, full * 0.02f)
      assertArrayEquals(Voices.render(tone, Voices.Role.BEAT, 48_000), Voices.render(tone, Voices.Role.BEAT, 48_000, accentLevel = 0.3), 0f)
    }
  }

  @Test fun defaultAccentLevelIsFull() {
    // The default accent level is 100%, the gain accents always had.
    for (tone in listOf("click", "woodblock", "beep", "bell", "chime")) for (role in Voices.Role.values())
      assertArrayEquals(Voices.render(tone, role, 48_000), Voices.render(tone, role, 48_000, accentLevel = 1.0), 0f)
  }

  /** A full lub-dub: two separate bursts of energy, the second starting after a quiet gap. */
  private fun bursts(s: FloatArray, sr: Int): Int {
    val win = (sr * 0.004).toInt()
    val p = peak(s)
    var count = 0
    var inside = false
    var i = 0
    while (i + win <= s.size) {
      var m = 0f
      for (j in i until i + win) m = maxOf(m, Math.abs(s[j]))
      if (!inside && m > 0.2f * p) { count++; inside = true } else if (inside && m < 0.05f * p) inside = false
      i += win
    }
    return count
  }

  @Test fun heartbeatIsTheRecordedLubDubAndFitsTheGap() {
    val sr = 48_000
    val nominal = Voices.render("heartbeat", Voices.Role.BEAT, sr)
    assertEquals("as recorded, about 377 ms", 0.377, nominal.size / 48_000.0, 0.003)
    assertEquals(2, bursts(nominal, sr))
    assertArrayEquals("room to spare changes nothing", nominal, Voices.render("heartbeat", Voices.Role.BEAT, sr, gapSeconds = 1.0), 0f)
    // 250 BPM sixteenths: 60 ms between onsets. The whole figure must end before the next one.
    for (gap in listOf(0.06, 0.1, 0.24, 0.3, 0.4, 0.5, 2.0)) {
      val s = Voices.render("heartbeat", Voices.Role.BEAT, sr, gapSeconds = gap)
      assertTrue("fits $gap", s.size <= (sr * gap * 0.85).toInt() + 1)
      assertTrue("in range $gap", s.all { it in -1f..1f && !it.isNaN() })
      assertEquals("lub and dub at $gap", 2, bursts(s, sr))
    }
  }

  @Test fun aCloserBeatShortensTheSilenceBeforeTheSound() {
    val sr = 48_000
    val nominal = Voices.render("heartbeat", Voices.Role.BEAT, sr)
    val quick = Voices.render("heartbeat", Voices.Role.BEAT, sr, gapSeconds = 0.3) // 200 BPM
    assertArrayEquals("the lub is untouched", nominal.copyOf((sr * 0.13).toInt()), quick.copyOf((sr * 0.13).toInt()), 0f)
  }

  @Test fun deep808IsTheWholeRecording() {
    val s = Voices.render("deep808", Voices.Role.BEAT, 44_100)
    assertEquals(58_024, s.size)
    assertEquals(0.8f, peak(s), 1e-3f)
  }

  @Test fun otherSoundsIgnoreTheGap() {
    for (tone in Voices.TONES.filter { it !in Voices.FITTED })
      assertArrayEquals(tone, Voices.render(tone, Voices.Role.BEAT, 48_000), Voices.render(tone, Voices.Role.BEAT, 48_000, gapSeconds = 0.06), 0f)
  }
}
