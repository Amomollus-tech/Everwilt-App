package expo.modules.everwiltseed

import android.app.Activity
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.DocumentsContract
import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/**
 * Blighted Seed spike (ChatGPT C11 slice 1): read-only Storage Access Framework.
 * - Folders are picked by the owner; only a READ grant is taken and persisted.
 * - Nothing is copied, written, moved or deleted. No storage permissions.
 * - Seed grants are the persisted read-only tree grants; write grants (e.g. the
 *   backup folder) belong to other features and are never listed or released here.
 * - Logs carry counts and codes only, never names or URIs.
 */
class QueueEntry : Record {
  @Field val tree: String = ""
  @Field val doc: String = ""
  @Field val id: String = ""
}

class EverwiltSeedModule : Module() {
  private var pending: Promise? = null
  private var player: SeedPlayer? = null
  private fun player(): SeedPlayer = player ?: SeedPlayer(appContext.reactContext ?: throw IllegalStateException("no-context")).also { player = it }

  private val resolver: ContentResolver
    get() = appContext.reactContext?.contentResolver ?: throw IllegalStateException("no-context")

  override fun definition() = ModuleDefinition {
    Name("EverwiltSeed")

    AsyncFunction("pickFolder") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) { promise.reject("no-activity", "No screen to show the picker", null); return@AsyncFunction }
      if (pending != null) { promise.reject("busy", "A picker is already open", null); return@AsyncFunction }
      pending = promise
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
      )
      // Start in Music on internal storage; the owner can browse anywhere the picker allows.
      intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, Uri.parse("content://com.android.externalstorage.documents/document/primary%3AMusic"))
      try {
        activity.startActivityForResult(intent, REQUEST)
      } catch (e: Exception) {
        pending = null
        promise.reject("no-picker", "The folder picker is not available", null)
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != REQUEST) return@OnActivityResult
      val p = pending ?: return@OnActivityResult
      pending = null
      val uri = payload.data?.data
      if (payload.resultCode != Activity.RESULT_OK || uri == null) { p.resolve(null); return@OnActivityResult }
      try {
        resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        // Durable only if Android actually recorded it (C11 §2.1).
        val durable = resolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission }
        if (!durable) { p.reject("not-durable", "This folder can't be kept available", null); return@OnActivityResult }
        Log.i(TAG, "folder grant persisted")
        p.resolve(folderInfo(uri))
      } catch (e: SecurityException) {
        p.reject("not-durable", "This folder can't be kept available", null)
      }
    }

    Function("folders") {
      resolver.persistedUriPermissions
        .filter { it.isReadPermission && !it.isWritePermission && DocumentsContract.isTreeUri(it.uri) }
        .map { folderInfo(it.uri) }
    }

    AsyncFunction("scan") { uriString: String, maxDepth: Int, maxItems: Int ->
      val tree = Uri.parse(uriString)
      requireSeedGrant(tree)
      val rootId = DocumentsContract.getTreeDocumentId(tree)
      val deadline = SystemClock.elapsedRealtime() + SCAN_MS
      val walker = TreeWalker(maxDepth.coerceIn(0, 8), maxItems.coerceIn(1, 5000), MAX_FOLDERS, deadline) { SystemClock.elapsedRealtime() }
      val r = walker.walk(rootId) { folderId -> children(tree, folderId) }
      Log.i(TAG, "scan media=${r.media.size} folders=${r.foldersVisited} failed=${r.failedFolders} truncated=${r.truncated}")
      mapOf(
        "items" to r.media.map { mapOf("id" to it.id, "name" to it.name, "mime" to it.mime, "size" to it.size.toDouble()) },
        "foldersVisited" to r.foldersVisited,
        "failedFolders" to r.failedFolders,
        "truncated" to r.truncated,
        "timedOut" to r.timedOut,
      )
    }

    // Slice 1b: play one scanned document from its tree (read grant required).
    AsyncFunction("play") { treeUri: String, documentId: String ->
      val tree = Uri.parse(treeUri)
      requireSeedGrant(tree)
      player().play(DocumentsContract.buildDocumentUriUsingTree(tree, documentId))
    }.runOnQueue(Queues.MAIN)

    // Playlist queue: every track must come from a persisted read-only Seed folder grant.
    AsyncFunction("playQueue") { entries: List<QueueEntry>, startIndex: Int ->
      require(entries.isNotEmpty() && entries.size <= SeedPlayer.MAX_QUEUE) { "bad-queue" }
      require(entries.all { it.doc.isNotBlank() && it.id.isNotBlank() }) { "bad-queue" }
      val trees = entries.map { Uri.parse(it.tree) }
      trees.distinct().forEach { requireSeedGrant(it) }
      val uris = entries.indices.map { DocumentsContract.buildDocumentUriUsingTree(trees[it], entries[it].doc) }
      player().playQueue(uris, entries.map { it.id }, startIndex)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("next") { -> player?.next(); Unit }.runOnQueue(Queues.MAIN)
    AsyncFunction("previous") { -> player?.previous(); Unit }.runOnQueue(Queues.MAIN)
    AsyncFunction("setShuffle") { on: Boolean -> player().setShuffle(on) }.runOnQueue(Queues.MAIN)
    AsyncFunction("setRepeat") { mode: String -> player().setRepeat(mode) }.runOnQueue(Queues.MAIN)

    AsyncFunction("stopPlayback") { reason: String -> player?.stop(if (reason == "app-background") reason else "stopped"); Unit }.runOnQueue(Queues.MAIN)

    AsyncFunction("setVolume") { v: Double -> player().setVolume(v.toFloat()) }.runOnQueue(Queues.MAIN)

    AsyncFunction("playerState") { -> player?.state() ?: mapOf("playing" to false, "lastStop" to "none") }.runOnQueue(Queues.MAIN)

    OnDestroy { val p = player; player = null; android.os.Handler(android.os.Looper.getMainLooper()).post { p?.release() } }

    Function("release") { uriString: String ->
      val tree = Uri.parse(uriString)
      requireSeedGrant(tree)
      resolver.releasePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      Log.i(TAG, "folder grant released")
    }
  }

  /** Only read-only tree grants this feature took; never another feature's write grant. */
  private fun requireSeedGrant(tree: Uri) {
    val ok = DocumentsContract.isTreeUri(tree) &&
      resolver.persistedUriPermissions.any { it.uri == tree && it.isReadPermission && !it.isWritePermission }
    if (!ok) throw IllegalArgumentException("not-a-seed-folder")
  }

  private fun folderInfo(tree: Uri): Map<String, Any?> {
    var name: String? = null
    var readable = false
    try {
      val doc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
      resolver.query(doc, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) { name = c.getString(0); readable = true }
      }
    } catch (_: Exception) { /* moved, deleted, provider gone or grant revoked */ }
    return mapOf("uri" to tree.toString(), "name" to name, "readable" to readable)
  }

  private fun children(tree: Uri, folderId: String): List<TreeWalker.Doc> {
    val kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, folderId)
    val cols = arrayOf(
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
      DocumentsContract.Document.COLUMN_SIZE,
      DocumentsContract.Document.COLUMN_FLAGS,
    )
    val out = ArrayList<TreeWalker.Doc>()
    resolver.query(kids, cols, null, null, null)?.use { c ->
      while (c.moveToNext()) {
        val flags = if (c.isNull(4)) 0 else c.getInt(4)
        // v1 rejects virtual (non-openable) documents (C11 §2.2).
        if (flags and DocumentsContract.Document.FLAG_VIRTUAL_DOCUMENT != 0) continue
        out.add(TreeWalker.Doc(c.getString(0) ?: continue, c.getString(1) ?: "", c.getString(2) ?: "", if (c.isNull(3)) -1L else c.getLong(3)))
      }
    } ?: throw IllegalStateException("provider-unavailable")
    return out
  }

  companion object {
    const val TAG = "EverwiltSeed"
    const val REQUEST = 0x5EED
    const val MAX_FOLDERS = 2000
    const val SCAN_MS = 20_000L
  }
}
