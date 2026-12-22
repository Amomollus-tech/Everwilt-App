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
      assertTrue("$tone/$role too long", s.size <= 48_000 / 2)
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

  @Test fun theTenApprovedSoundsExist() {
    assertEquals(listOf("click", "woodblock", "beep", "bell", "chime", "tick", "percussion", "brass", "heartbeat", "thump"), Voices.TONES)
  }

  private fun peak(s: FloatArray) = s.maxOf { Math.abs(it) }

  @Test fun newSoundsNeverPeakAboveTheirRoleGain() {
    for (tone in listOf("tick", "percussion", "brass", "heartbeat", "thump")) for (role in Voices.Role.values()) for (lvl in listOf(0.1, 0.5, 1.0)) {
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
      if (!inside && m > 0.25f * p) { count++; inside = true } else if (inside && m < 0.05f * p) inside = false
      i += win
    }
    return count
  }

  @Test fun heartbeatIsALubDubThatFitsTheGap() {
    val sr = 48_000
    val nominal = Voices.render("heartbeat", Voices.Role.BEAT, sr)
    assertEquals((sr * Voices.HEART_SECONDS).toInt(), nominal.size)
    assertEquals("lub-dub at nominal length", 2, bursts(nominal, sr))
    // 250 BPM sixteenths: 60 ms between onsets. The whole figure must end before the next one.
    for (gap in listOf(0.06, 0.1, 0.24, 0.5, 2.0)) {
      val s = Voices.render("heartbeat", Voices.Role.BEAT, sr, gapSeconds = gap)
      assertTrue("fits $gap", s.size <= (sr * gap).toInt())
      assertTrue("in range $gap", s.all { it in -1f..1f && !it.isNaN() })
    }
    assertEquals("still a lub-dub when squeezed", 2, bursts(Voices.render("heartbeat", Voices.Role.BEAT, sr, gapSeconds = 0.12), sr))
  }

  @Test fun otherSoundsIgnoreTheGap() {
    for (tone in Voices.TONES.filter { it !in Voices.FITTED })
      assertArrayEquals(tone, Voices.render(tone, Voices.Role.BEAT, 48_000), Voices.render(tone, Voices.Role.BEAT, 48_000, gapSeconds = 0.06), 0f)
  }
}
