package expo.modules.everwiltwiltglass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BeatSchedulerTest {
  private val sr = 48_000

  private fun primaryFrames(s: BeatScheduler, n: Int): List<Long> {
    val out = ArrayList<Long>()
    while (out.size < n) { val e = s.next(); if (e.primary) out.add(e.frame) }
    return out
  }

  @Test fun quarterNotesAt120AreExactlyHalfASecondApart() {
    val f = primaryFrames(BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0)), 5)
    assertEquals(listOf(0L, 24_000L, 48_000L, 72_000L, 96_000L), f)
  }

  @Test fun rangeEndsAreExact() {
    assertEquals(listOf(0L, 96_000L, 192_000L), primaryFrames(BeatScheduler(sr, 30.0, 0, doubleArrayOf(0.0)), 3))
    assertEquals(listOf(0L, 11_520L, 23_040L), primaryFrames(BeatScheduler(sr, 250.0, 0, doubleArrayOf(0.0)), 3))
  }

  @Test fun fractionalBeatLengthsDoNotDriftOverAnHour() {
    // 7 bpm-steps that don't divide 48 kHz evenly; after N beats the error stays < 1 frame.
    for (bpm in listOf(31.0, 67.0, 97.0, 113.0, 143.0, 199.0, 211.0)) {
      val s = BeatScheduler(sr, bpm, 4, doubleArrayOf(0.0))
      val beats = (bpm * 60).toInt()
      var last = 0L
      repeat(beats + 1) { last = s.next().frame }
      val ideal = beats * 60.0 * sr / bpm
      assertTrue("drift at $bpm", Math.abs(last - ideal) <= 0.5)
    }
  }

  @Test fun subdivisionsAndAccentsAreCountedSeparately() {
    val s = BeatScheduler(sr, 120.0, 3, doubleArrayOf(0.0, 1.0 / 3, 2.0 / 3))
    val ev = List(9) { s.next() }
    assertEquals(listOf(0L, 8_000L, 16_000L, 24_000L, 32_000L, 40_000L, 48_000L, 56_000L, 64_000L), ev.map { it.frame })
    assertEquals(listOf(true, false, false, false, false, false, false, false, false), ev.map { it.accent })
    assertEquals(3L, s.primaryCount)
    assertEquals(6L, s.subdivisionCount)
    assertTrue(List(9) { s.next() }.first().accent) // beat 3 starts the next bar
  }

  @Test fun beatZeroMeansNoAccent() {
    val s = BeatScheduler(sr, 100.0, 0, doubleArrayOf(0.0))
    assertFalse(List(16) { s.next() }.any { it.accent })
  }

  @Test fun tempoChangeTakesEffectAtTheNextBeat() {
    val s = BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 0.5))
    assertEquals(0L, s.next().frame)
    s.setTempo(60.0)                       // mid-beat request
    assertEquals(12_000L, s.next().frame)  // rest of current beat still at 120
    assertEquals(24_000L, s.next().frame)  // next beat starts on the old grid
    assertEquals(48_000L, s.next().frame)  // now at 60 bpm: half-beat = 24 000 frames
    assertEquals(72_000L, s.next().frame)
  }

  @Test fun rebaseRestartsTheGridAndKeepsCounts() {
    val s = BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0))
    repeat(3) { s.next() }
    s.rebase(500_000)
    val e = s.next()
    assertEquals(500_000L, e.frame)
    assertEquals(3L, e.beat)
    assertEquals(4L, s.primaryCount)
  }

  @Test(expected = IllegalArgumentException::class) fun rejectsTooSlow() { BeatScheduler(sr, 29.9, 4, doubleArrayOf(0.0)) }
  @Test(expected = IllegalArgumentException::class) fun rejectsTooFast() { BeatScheduler(sr, 250.1, 4, doubleArrayOf(0.0)) }
  @Test(expected = IllegalArgumentException::class) fun rejectsPatternOffTheBeat() { BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.25)) }
  @Test(expected = IllegalArgumentException::class) fun rejectsUnorderedPattern() { BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 0.5, 0.5)) }
  @Test(expected = IllegalArgumentException::class) fun rejectsBeatsPerBarOver8() { BeatScheduler(sr, 120.0, 9, doubleArrayOf(0.0)) }
}
