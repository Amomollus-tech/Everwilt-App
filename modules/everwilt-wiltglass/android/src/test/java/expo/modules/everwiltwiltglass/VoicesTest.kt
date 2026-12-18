package expo.modules.everwiltwiltglass

import org.junit.Assert.assertArrayEquals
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
}
