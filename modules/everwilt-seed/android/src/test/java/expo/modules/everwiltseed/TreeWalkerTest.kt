package expo.modules.everwiltseed

import expo.modules.everwiltseed.TreeWalker.Doc
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TreeWalkerTest {
  private val dir = TreeWalker.DIR_MIME
  private fun walker(depth: Int = 8, items: Int = 100, folders: Int = 100, clock: () -> Long = { 0L }) = TreeWalker(depth, items, folders, 1000L, clock)

  private val tree = mapOf(
    "root" to listOf(Doc("a", "a.mp3", "audio/mpeg", 10), Doc("sub", "Sub", dir, 0), Doc("txt", "notes.txt", "text/plain", 1)),
    "sub" to listOf(Doc("v", "clip.mp4", "video/mp4", 20), Doc("deep", "Deep", dir, 0)),
    "deep" to listOf(Doc("d", "d.ogg", "audio/ogg", 5)),
  )
  private val lister = TreeWalker.Lister { tree[it] ?: emptyList() }

  @Test fun findsOnlyAudioAndVideoAcrossFolders() {
    val r = walker().walk("root", lister)
    assertEquals(listOf("a", "v", "d"), r.media.map { it.id })
    assertEquals(3, r.foldersVisited)
    assertFalse(r.truncated)
  }

  @Test fun depthLimitIsReportedAsTruncated() {
    val r = walker(depth = 1).walk("root", lister)
    assertEquals(listOf("a", "v"), r.media.map { it.id })
    assertTrue(r.truncated)
  }

  @Test fun itemLimitStopsAndSaysSo() {
    val r = walker(items = 2).walk("root", lister)
    assertEquals(2, r.media.size)
    assertTrue(r.truncated)
  }

  @Test fun cyclesAreVisitedOnce() {
    val cyclic = TreeWalker.Lister { if (it == "root") listOf(Doc("root", "Self", dir, 0), Doc("x", "x.wav", "audio/wav", 1)) else emptyList() }
    val r = walker().walk("root", cyclic)
    assertEquals(1, r.foldersVisited)
    assertEquals(listOf("x"), r.media.map { it.id })
  }

  @Test fun aFailingFolderIsCountedNotHidden() {
    val flaky = TreeWalker.Lister { if (it == "sub") throw IllegalStateException("provider-unavailable") else tree[it] ?: emptyList() }
    val r = walker().walk("root", flaky)
    assertEquals(1, r.failedFolders)
    assertEquals(listOf("a"), r.media.map { it.id })
  }

  @Test fun deadlineStopsTheWalk() {
    var t = 0L
    val r = walker(clock = { t += 600; t }).walk("root", lister)
    assertTrue(r.timedOut)
    assertTrue(r.truncated)
  }

  @Test fun folderLimit() {
    val r = walker(folders = 1).walk("root", lister)
    assertEquals(1, r.foldersVisited)
    assertTrue(r.truncated)
  }
}
