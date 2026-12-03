package expo.modules.adadevice

import java.util.UUID

internal data class Reminder(
  val id: String, val title: String, val dueAt: Long, val sourceChatId: String,
  val generation: String, val status: String = "scheduled", val exact: Boolean = false
) {
  fun publicFields(): Map<String, Any> = mapOf(
    "id" to id, "title" to title, "dueAt" to dueAt.toDouble(), "sourceChatId" to sourceChatId,
    "status" to status, "exact" to exact
  )
}

internal interface ReminderPlatform {
  fun all(): List<Reminder>
  fun find(id: String): Reminder?
  fun store(row: Reminder)
  fun erase(id: String)
  fun notificationsEnabled(): Boolean
  fun arm(row: Reminder): Boolean
  fun disarm(row: Reminder)
  fun post(row: Reminder): Boolean
  fun dismiss(id: String)
}

/** One coordinator per application process, shared by RN and the manifest receiver. */
internal class ReminderSchedule(
  private val platform: ReminderPlatform,
  private val now: () -> Long = System::currentTimeMillis
) {
  private var restored = false

  @Synchronized fun list(): List<Reminder> {
    if (!restored) restore()
    return platform.all().sortedBy { it.dueAt }
  }

  @Synchronized fun save(id: String, title: String, dueAt: Long, chat: String): Reminder {
    require(id.isNotBlank() && id.length <= 160 && chat.isNotBlank() && chat.length <= 160) { "提醒或会话标识无效。" }
    val label = title.trim()
    require(label.isNotEmpty() && label.length <= 500) { "提醒内容应为 1 至 500 个字符。" }
    val previous = platform.find(id)
    if (previous != null && previous.title == label && previous.dueAt == dueAt && previous.sourceChatId == chat)
      return previous
    require(dueAt > now()) { "提醒时间已经过去，请换一个时间。" }
    check(platform.notificationsEnabled()) { "提醒通知已关闭，请在系统设置中允许 Ada 发送提醒。" }
    // A distinct alarm identity keeps the previous schedule live until the replacement is durable.
    val draft = Reminder(id, label, dueAt, chat, UUID.randomUUID().toString())
    val saved = draft.copy(exact = platform.arm(draft))
    try {
      platform.store(saved)
    } catch (e: Exception) {
      platform.disarm(saved)
      throw e
    }
    if (previous != null) {
      platform.disarm(previous)
      platform.dismiss(id)
    }
    return saved
  }

  @Synchronized fun remove(id: String): Boolean {
    val previous = platform.find(id) ?: return false
    platform.erase(id)
    platform.disarm(previous)
    platform.dismiss(id)
    return true
  }

  @Synchronized fun reschedule(id: String, expectedDueAt: Long, dueAt: Long): Reminder {
    val row = platform.find(id) ?: throw IllegalStateException("这条提醒已经移除。")
    if (row.dueAt == dueAt && row.status == "scheduled") return row
    check(row.status == "scheduled" && row.dueAt == expectedDueAt) { "这条提醒的状态或时间已变化，请查看当前提醒。" }
    return save(id, row.title, dueAt, row.sourceChatId)
  }

  @Synchronized fun receive(id: String, generation: String) {
    val row = platform.find(id) ?: return
    if (row.generation == generation && row.status == "scheduled") reconcile(row)
  }

  /** Android discards alarms after reboot or a force stop. Re-arm persisted work on the next launch. */
  @Synchronized fun restore() {
    for (row in platform.all()) {
      if (row.status == "scheduled") reconcile(row)
    }
    restored = true
  }

  private fun reconcile(row: Reminder) {
    if (row.dueAt > now()) {
      val exact = platform.arm(row)
      if (exact != row.exact) platform.store(row.copy(exact = exact))
      return
    }
    // If Android kills the process between notify and commit, the same notification tag replaces itself.
    val delivered = platform.post(row)
    platform.store(row.copy(status = if (delivered) "delivered" else "missed"))
  }
}
