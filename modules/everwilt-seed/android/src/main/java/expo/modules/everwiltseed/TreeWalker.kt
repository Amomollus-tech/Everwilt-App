package expo.modules.everwiltseed

/**
 * Bounded breadth-first walk of a document tree (no Android dependencies).
 * C11 §2: bound depth, visited ids, results and time; a provider failure in one
 * folder is reported, never turned into "no files".
 */
class TreeWalker(
  private val maxDepth: Int,
  private val maxItems: Int,
  private val maxFolders: Int,
  private val deadlineMs: Long,
  private val now: () -> Long,
) {
  data class Doc(val id: String, val name: String, val mime: String, val size: Long)
  data class Result(val media: List<Doc>, val foldersVisited: Int, val truncated: Boolean, val failedFolders: Int, val timedOut: Boolean)

  fun interface Lister { fun children(folderId: String): List<Doc> }

  fun walk(rootId: String, lister: Lister): Result {
    val media = ArrayList<Doc>()
    val seen = HashSet<String>()
    var queue = listOf(rootId)
    var depth = 0
    var visited = 0
    var failed = 0
    var truncated = false
    var timedOut = false
    seen.add(rootId)
    outer@ while (queue.isNotEmpty()) {
      val next = ArrayList<String>()
      for (folder in queue) {
        if (now() > deadlineMs) { timedOut = true; truncated = true; break@outer }
        if (visited >= maxFolders) { truncated = true; break@outer }
        visited++
        val kids = try { lister.children(folder) } catch (e: Exception) { failed++; continue }
        for (d in kids) {
          if (d.mime == DIR_MIME) {
            if (depth < maxDepth && seen.add(d.id)) next.add(d.id) else if (depth >= maxDepth) truncated = true
          } else if (isMedia(d.mime) && seen.add(d.id)) {
            if (media.size >= maxItems) { truncated = true; break@outer }
            media.add(d)
          }
        }
      }
      queue = next
      depth++
    }
    return Result(media, visited, truncated, failed, timedOut)
  }

  companion object {
    const val DIR_MIME = "vnd.android.document/directory"
    fun isMedia(mime: String) = mime.startsWith("audio/") || mime.startsWith("video/")
  }
}
