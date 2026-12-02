package expo.modules.adadevice

import java.util.UUID

/** Contains only public navigation labels and local node metadata, never nodes or page text. */
internal data class GoalControl(
  val label: String, val clickable: Boolean, val selected: Boolean,
  val up: Boolean, val down: Boolean, val controlIndex: Int, val anchorIndex: Int,
  val identity: Int, val anchorIdentity: Int, val bounds: String, val role: String? = null, val checked: Boolean? = null, val priceFen: Int? = null
) {
  fun describe(id: String): Map<String, Any> = mapOf("id" to id, "label" to label, "clickable" to clickable,
    "scrollable" to (up || down), "selected" to selected) + listOfNotNull(role?.let { "role" to it }, checked?.let { "checked" to it }, priceFen?.let { "priceFen" to it }).toMap()
}

internal data class GoalPage(val window: Int, val activity: String, val controls: List<GoalControl>)
internal data class GoalOperation(val op: String, val item: GoalControl?, val direction: String?)

/** Short-lived, one-use observations. Deadlines and action budgets are enforced even if JS stalls. */
internal class GoalNavigationSession(val started: Long, val mode: String = "navigate", val target: String = "",
  val resumeVisible: Boolean = false) {
  val id = UUID.randomUUID().toString()
  val browse = BrowseState()
  var count = 0
    private set
  var hasBrowseContent = false
    private set
  private var issued = 0L
  private var lastAction: Long? = null
  private var page: GoalPage? = null
  private var revision = ""
  private var ids = emptyList<String>()
  private var awaitingObservation = false
  private data class Location(val window: Int, val activity: String, val heading: String?)
  private var previousLocation: Location? = null

  private fun location(page: GoalPage) = Location(page.window,page.activity,
    page.controls.singleOrNull { it.role == "heading" && !it.clickable }?.label)

  fun recordInteractiveTap(page: GoalPage, operation: GoalOperation) {
    if (mode == "interactive" && operation.op == "tap" && operation.item?.role in setOf("button","tab")) {
      previousLocation = location(page)
    }
  }

  private fun canReturn(page: GoalPage): Boolean {
    if (mode == "navigate") return count > 0
    val previous = previousLocation ?: return false
    if (mode != "interactive" || !Regex("""返回|退回|上一(?:页|级|层)|\bback\b""",RegexOption.IGNORE_CASE).containsMatchIn(target)) return false
    val current = location(page)
    return current.window != previous.window || current.activity != previous.activity ||
      previous.heading != null && current.heading != null && current.heading != previous.heading
  }
  fun expired(now: Long) = now - started >= 120_000
  fun startupTimeout() = if (PhoneBrowsePolicy.isBrowse(mode)) BROWSE_START_MS else 20_000L
  fun transitionTimeout(now: Long): Long {
    if (!PhoneBrowsePolicy.isBrowse(mode)) return 5_000L
    return if (hasBrowseContent) 25_000L else (started + BROWSE_START_MS - now).coerceIn(0, BROWSE_START_MS)
  }
  fun settling(now: Long) = lastAction?.let { now - it < 400 } == true

  fun invalidate() {
    page = null
    revision = ""
    ids = emptyList()
  }

  fun observe(current: GoalPage, now: Long): Map<String, Any?> {
    require(!expired(now) && !settling(now))
    if (PhoneBrowsePolicy.isBrowse(mode) && current.controls.any { it.role != "browseLoading" }) hasBrowseContent = true
    if (page != current || now - issued >= 40_000) {
      page = current
      issued = now
      revision = UUID.randomUUID().toString()
      ids = current.controls.map { UUID.randomUUID().toString() }
    }
    awaitingObservation = false
    return mapOf("state" to "ready", "revision" to revision,
      "items" to current.controls.mapIndexed { index, item -> item.describe(ids[index]) })
  }

  fun currentEquals(current: GoalPage, now: Long) =
    !awaitingObservation && !expired(now) && !settling(now) && now - issued < 40_000 && page == current

  fun accept(current: GoalPage, suppliedRevision: String, raw: Map<String, String>, now: Long): GoalOperation? {
    if (revision.isBlank() || suppliedRevision != revision || !currentEquals(current, now) || count >= (if (PhoneBrowsePolicy.isBrowse(mode)) 16 else MAX_ACTIONS)) return null
    val op = raw["op"] ?: return null
    val item = current.controls.getOrNull(ids.indexOf(raw["id"]))
    val direction = raw["direction"]
    when (op) {
      "tap" -> if (raw.keys != setOf("op", "id") || item?.clickable != true || item.selected || item.role == "input") return null
      "setText" -> {
        if (mode != "interactive" || raw.keys != setOf("op","id") || item?.role != "input" || item.selected) return null
        val input = InteractiveGoalPolicy.literalInput(target) ?: return null
        if (!input.matchesField(item.label) || current.controls.count { it.role == "input" && input.matchesField(it.label) } != 1) return null
      }
      "scroll" -> if (!PhoneBrowsePolicy.isBrowse(mode) && mode !in setOf("navigate", "interactive") || raw.keys != setOf("op", "id", "direction") || item == null ||
        !(direction == "up" && item.up || direction == "down" && item.down)) return null
      "back" -> {
        if (raw.keys != setOf("op") || current.controls.isEmpty() || !canReturn(current)) return null
        previousLocation = null
      }
      else -> return null
    }
    count++
    lastAction = now
    awaitingObservation = true
    invalidate()
    return GoalOperation(op, item, direction)
  }

  companion object {
    const val MAX_ACTIONS = 8
    private const val BROWSE_START_MS = 50_000L
  }
}
