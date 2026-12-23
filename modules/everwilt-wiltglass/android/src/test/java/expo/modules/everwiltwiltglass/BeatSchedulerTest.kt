package expo.modules.everwiltwiltglass

import expo.modules.everwiltwiltglass.BeatScheduler.Kind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BeatSchedulerTest {
  private val sr = 48_000
  private val third = 1.0 / 3

  private fun take(s: BeatScheduler, n: Int, pred: (BeatScheduler.Event) -> Boolean): List<BeatScheduler.Event> {
    val out = ArrayList<BeatScheduler.Event>()
    var guard = 0
    while (out.size < n) { val e = s.next(); if (pred(e)) out.add(e); require(++guard < 1_000_000) }
    return out
  }
  private fun onsets(s: BeatScheduler, n: Int) = take(s, n) { it.kind == Kind.ONSET }
  private fun marks(s: BeatScheduler, n: Int) = take(s, n) { it.kind == Kind.MARK }
  private fun ms(frame: Long) = frame * 1000.0 / sr

  @Test fun quarterNotesAt120AreExactlyHalfASecondApart() {
    val f = onsets(BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0)), 5).map { it.frame }
    assertEquals(listOf(0L, 24_000L, 48_000L, 72_000L, 96_000L), f)
  }

  @Test fun rangeEndsAreExact() {
    assertEquals(96_000L, onsets(BeatScheduler(sr, 30.0, 4, doubleArrayOf(0.0)), 2)[1].frame)
    assertEquals(11_520L, onsets(BeatScheduler(sr, 250.0, 4, doubleArrayOf(0.0)), 2)[1].frame)
  }

  @Test fun fractionalBeatLengthsDoNotDriftOverAnHour() {
    val s = BeatScheduler(sr, 137.0, 4, doubleArrayOf(0.0))
    val beats = 137 * 60
    val last = onsets(s, beats + 1).last()
    assertEquals(sr * 3600L, last.frame) // exactly one hour later, no accumulated rounding
  }

  // DM06: R3 vs R7 at 120.
  @Test fun eighthTripletAndQuarterTripletDiffer() {
    val r3 = onsets(BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, third, 2 * third)), 3).map { ms(it.frame) }
    val r7 = onsets(BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 2 * third, 4 * third), 2), 3).map { ms(it.frame) }
    assertEquals(listOf(0.0, 166.667, 333.333), r3.map { Math.round(it * 1000) / 1000.0 })
    assertEquals(listOf(0.0, 333.333, 666.667), r7.map { Math.round(it * 1000) / 1000.0 })
  }

  @Test fun quarterTripletCyclesEveryTwoBeatsWithoutDrift() {
    val s = BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 2 * third, 4 * third), 2)
    val o = onsets(s, 6)
    assertEquals(48_000L, o[3].frame) // second cycle starts exactly two beats later
    assertEquals(listOf(true, false, false, true, false, false), o.map { it.primary })
    assertEquals(listOf(0L, 0L, 1L, 2L, 2L, 3L), o.map { it.beat })
    // Beat 2 of a 4-beat bar isn't a group start; beat 4 is (next bar).
    assertEquals(listOf(true, false, false, false, false, false), o.map { it.accent })
    val nextBar = onsets(s, 1)[0]
    assertEquals(96_000L, nextBar.frame)
    assertTrue(nextBar.accent)
  }

  // DM05: offbeat keeps its leading rest; grid and grouping still advance.
  @Test fun offbeatStartsWithARestAndNeverSoundsOnTheBeat() {
    val s = BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.5))
    val events = take(s, 24) { true }
    val o = events.filter { it.kind == Kind.ONSET }
    val m = events.filter { it.kind == Kind.MARK }
    assertEquals(12_000L, o[0].frame)
    assertTrue(o.all { !it.primary && !it.accent }) // no invented accent during a rest
    assertEquals((0L until 12L).toList(), m.map { it.beat })
    assertEquals(m.map { it.beat % 4 == 0L }, m.map { it.accent })
    assertEquals(0L, s.scheduledPrimary)
    assertEquals(12L, s.scheduledSubdivision)
  }

  @Test fun omittedPatternsOnlySoundTheirOnsets() {
    val r4 = onsets(BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 2 * third)), 4).map { it.frame }
    assertEquals(listOf(0L, 16_000L, 24_000L, 40_000L), r4)
    val r6 = onsets(BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 0.75)), 4).map { it.frame }
    assertEquals(listOf(0L, 18_000L, 24_000L, 42_000L), r6)
  }

  @Test fun marksPrecedeOnsetsAtTheSameFrameAndEveryBeatHasAMark() {
    val s = BeatScheduler(sr, 120.0, 3, doubleArrayOf(0.0, 0.5))
    val e = take(s, 6) { true }
    assertEquals(listOf(Kind.MARK, Kind.ONSET, Kind.ONSET, Kind.MARK, Kind.ONSET, Kind.ONSET), e.map { it.kind })
    assertEquals(listOf(true, true, false, false, false, false), e.map { it.accent })
  }

  @Test fun beatZeroMeansNoAccent() {
    assertFalse(take(BeatScheduler(sr, 120.0, 0, doubleArrayOf(0.0)), 20) { true }.any { it.accent })
  }

  @Test fun eventsCarryTheBeatLengthOfTheirOwnCycle() {
    val s = BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 0.5))
    s.next(); s.next() // mark + first onset of beat 0
    s.setTempo(60.0)
    val last = s.next() // second onset of beat 0: still 120 BPM
    assertEquals(24_000.0, last.beatLength, 0.0)
    assertEquals(12_000L, last.frame)
    val nextMark = s.next()
    assertEquals(24_000L, nextMark.frame)
    assertEquals(48_000.0, nextMark.beatLength, 0.0)
    assertEquals(24_000L, s.next().frame)
    assertEquals(48_000L, s.next().frame)
  }

  @Test fun tempoChangeOnATwoBeatRhythmWaitsForTheCycleBoundary() {
    val s = BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 2 * third, 4 * third), 2)
    s.next()
    s.setTempo(60.0)
    val rest = take(s, 4) { true } // cycle order: m0 (taken), o0, o(2/3), m1, o(4/3)
    assertTrue(rest.all { it.beatLength == 24_000.0 })
    val m = marks(s, 1)[0]
    assertEquals(48_000L, m.frame)
    assertEquals(48_000.0, m.beatLength, 0.0)
  }

  @Test fun switchingToQuarterTripletNeedsCompatibleBeats() {
    val s = BeatScheduler(sr, 120.0, 3, doubleArrayOf(0.0))
    var threw = false
    try { s.setPattern(doubleArrayOf(0.0, 2 * third, 4 * third), 2) } catch (_: IllegalArgumentException) { threw = true }
    assertTrue(threw) // 3 beats can't pair with a two-beat rhythm (DM04)
    s.setRhythm(doubleArrayOf(0.0, 2 * third, 4 * third), 2, 4)
    take(s, 2) { true } // rest of beat 0
    val b1 = s.next() // beat 1 is odd: beats change now, rhythm waits one more beat
    assertEquals(1L, b1.beat)
    assertEquals(4, s.beatsPerBar)
    assertEquals(1, s.cycleBeats)
    take(s, 1) { true }
    val b2 = s.next()
    assertEquals(2L, b2.beat)
    assertEquals(48_000L, b2.frame)
    assertEquals(2, s.cycleBeats)
    assertEquals(listOf(48_000L, 64_000L, 80_000L), onsets(s, 3).map { it.frame })
  }

  @Test fun rebaseStartsAFreshCycleAndContinuesBeatNumbers() {
    val s = BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0))
    onsets(s, 3) // beats 0..2 started
    s.rebase(1_000)
    val e = s.next()
    assertEquals(Kind.MARK, e.kind)
    assertEquals(1_000L, e.frame)
    assertEquals(3L, e.beat)
    assertEquals(3L, s.scheduledPrimary)
  }

  @Test fun headClockExtendsAcrossThe32BitWrap() {
    val c = HeadClock()
    assertEquals(0xFFFFFF00L, c.extend(0xFFFFFF00L))
    assertEquals(0x1_0000_0010L, c.extend(0x10L))
    assertEquals(0x1_0000_0020L, c.extend(0x20L))
  }

  @Test fun heardFrameTrailsTheHeadByTheOutputDelay() {
    val ms = 1_000_000L
    assertEquals(48_000L, heardFrame(43_200, 0, 100 * ms, sr, 57_600)) // 100 ms after frame 43 200
    assertEquals(50_000L, heardFrame(48_000, 0, 500 * ms, sr, 50_000)) // never ahead of the head
    assertEquals(52_000L, heardFrame(10, 0, 0, sr, 100_000)) // a stale report is ignored past 1 s
    assertEquals(0L, heardFrame(1, 0, 0, sr, 0))
  }

  // DM04
  @Test fun quarterTripletRejectsOddBeats() {
    for (b in 0..9) {
      val ok = try { BeatScheduler.validate(120.0, b, doubleArrayOf(0.0, 2 * third, 4 * third), 2); true } catch (_: IllegalArgumentException) { false }
      assertEquals("beats=$b", b % 2 == 0, ok)
    }
  }

  @Test(expected = IllegalArgumentException::class) fun rejectsTooSlow() { BeatScheduler(sr, 29.9, 4, doubleArrayOf(0.0)) }
  @Test(expected = IllegalArgumentException::class) fun rejectsTooFast() { BeatScheduler(sr, 250.1, 4, doubleArrayOf(0.0)) }
  @Test(expected = IllegalArgumentException::class) fun rejectsOffsetBeyondCycle() { BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 1.0)) }
  @Test(expected = IllegalArgumentException::class) fun rejectsUnorderedPattern() { BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 0.5, 0.5)) }
  @Test(expected = IllegalArgumentException::class) fun rejectsBeatsPerBarOver9() { BeatScheduler(sr, 120.0, 10, doubleArrayOf(0.0)) }
  @Test(expected = IllegalArgumentException::class) fun rejectsCycleOf3() { BeatScheduler(sr, 120.0, 6, doubleArrayOf(0.0), 3) }

  @Test fun nineBeatsAccentEveryNinth() {
    val s = BeatScheduler(sr, 120.0, 9, doubleArrayOf(0.0))
    assertEquals(listOf(0L, 9L, 18L), marks(s, 19).filter { it.accent }.map { it.beat })
  }

  // The display must follow the bar being heard, not one already scheduled.
  @Test fun eventsCarryTheBeatsPerBarOfTheirOwnCycle() {
    val s = BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0))
    val m0 = s.next()
    s.setBeatsPerBar(3)
    s.next() // beat 0's onset
    val m1 = s.next()
    assertEquals(3, s.beatsPerBar)
    assertEquals(4, m0.beatsPerBar)
    assertEquals(3, m1.beatsPerBar)
  }

  // C16-H: every onset knows the time to the next onset of its rhythm (heartbeat fitting).
  @Test fun onsetGapsMatchTheFollowingOnset() {
    val s = BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 0.5, 0.75))
    val o = onsets(s, 7)
    for (k in 0 until 6) assertEquals("onset $k", (o[k + 1].frame - o[k].frame).toDouble(), o[k].gap, 1.0)
    val r2 = onsets(BeatScheduler(sr, 250.0, 4, doubleArrayOf(0.5)), 3)
    assertEquals(11_520.0, r2[0].gap, 1e-6) // offbeat: one beat to the next offbeat
    val r7 = onsets(BeatScheduler(sr, 120.0, 4, doubleArrayOf(0.0, 2.0 / 3, 4.0 / 3), cycleBeats = 2), 4)
    for (k in 0 until 3) assertEquals((r7[k + 1].frame - r7[k].frame).toDouble(), r7[k].gap, 1.0)
  }
}
