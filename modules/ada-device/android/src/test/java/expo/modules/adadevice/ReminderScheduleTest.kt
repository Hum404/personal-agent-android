package expo.modules.adadevice

import org.junit.Assert.*
import org.junit.Test

class ReminderScheduleTest {
  private class Phone : ReminderPlatform {
    val database = mutableMapOf<String, Reminder>()
    val alarms = mutableSetOf<String>()
    val delivered = mutableListOf<String>()
    var enabled = true
    var exact = true
    var failStore = false
    override fun all() = database.values.toList()
    override fun find(id: String) = database[id]
    override fun store(row: Reminder) { check(!failStore); database[row.id] = row }
    override fun erase(id: String) { database.remove(id) }
    override fun notificationsEnabled() = enabled
    override fun arm(row: Reminder): Boolean { alarms.add(row.generation); return exact }
    override fun disarm(row: Reminder) { alarms.remove(row.generation) }
    override fun dismiss(id: String) { delivered.remove(id) }
    override fun post(row: Reminder): Boolean {
      if (enabled) delivered.add(row.id)
      return enabled
    }
  }

  private var now = 1_000L
  private val phone = Phone()
  private val schedule = ReminderSchedule(phone) { now }

  @Test fun changedAlarmSurvivesProcessDeathAndOldBroadcastsDoNothing() {
    val first = schedule.save("thing", "拿快递", 2_000L, "chat-A")
    val second = schedule.save("thing", "拿快递", 3_000L, "chat-A")
    assertEquals(setOf(second.generation), phone.alarms)
    val afterRestart = ReminderSchedule(phone) { now }
    now = 2_000L
    afterRestart.receive(first.id, first.generation)
    assertTrue(phone.delivered.isEmpty())
    assertEquals(second, afterRestart.list().single())
    now = 3_000L
    afterRestart.receive(second.id, second.generation)
    afterRestart.receive(second.id, second.generation)
    assertEquals(listOf(second.id), phone.delivered)
    assertEquals("delivered", afterRestart.list().single().status)
  }

  @Test fun identicalRequestsAreIdempotentAndCancellationWinsAQueuedBroadcast() {
    val row = schedule.save("abc", "取书", 4_000L, "chat")
    assertEquals(row, schedule.save("abc", "取书", 4_000L, "chat"))
    assertTrue(schedule.remove(row.id))
    now = 5_000L
    schedule.receive(row.id, row.generation)
    assertFalse(schedule.remove(row.id))
    assertTrue(phone.alarms.isEmpty() && phone.delivered.isEmpty() && schedule.list().isEmpty())
  }

  @Test fun newProcessRestoresFutureAlarmsAndPostsOverdueUndeliveredReminders() {
    schedule.save("overdue", "取件", 2_000L, "a")
    val future = schedule.save("future", "交稿", 5_000L, "b")
    now = 3_000L
    phone.alarms.clear()
    phone.exact = false
    val afterReboot = ReminderSchedule(phone) { now }
    afterReboot.restore()
    afterReboot.restore()
    assertEquals(setOf(future.generation), phone.alarms)
    assertEquals(listOf("overdue"), phone.delivered)
    assertEquals(false, phone.find("future")!!.exact)
    assertEquals("delivered", phone.find("overdue")!!.status)
    assertEquals("b", phone.find("future")!!.sourceChatId)
  }

  @Test fun deniedNotificationsNeverReportDelivery() {
    val row = schedule.save("a", "看展", 2_000L, "source")
    phone.enabled = false
    assertThrows(IllegalStateException::class.java) { schedule.save("b", "看展", 3_000L, "source") }
    assertNull(phone.find("b"))
    now = 2_000L
    schedule.receive(row.id, row.generation)
    assertEquals("missed", phone.find(row.id)!!.status)
    assertTrue(phone.delivered.isEmpty())
  }

  @Test fun failedEditKeepsPreviousAlarmAndSource() {
    val row = schedule.save("abc", "出发", 3_000L, "chat")
    phone.failStore = true
    assertThrows(IllegalStateException::class.java) { schedule.save(row.id, row.title, 4_000L, "chat") }
    assertEquals(row, phone.find(row.id))
    assertEquals(setOf(row.generation), phone.alarms)
  }

  @Test fun staleEditsCannotRecreateOrOverwriteANewerSchedule() {
    val row = schedule.save("abc", "带伞", 2_000L, "source")
    val changed = schedule.reschedule(row.id, row.dueAt, 3_000L)
    assertEquals("source", changed.sourceChatId)
    assertEquals(changed, schedule.reschedule(row.id, row.dueAt, changed.dueAt))
    assertThrows(IllegalStateException::class.java) { schedule.reschedule(row.id, row.dueAt, 4_000L) }
    assertEquals(changed, phone.find(row.id))
    schedule.remove(row.id)
    assertThrows(IllegalStateException::class.java) { schedule.reschedule(row.id, changed.dueAt, 4_000L) }
    assertTrue(phone.alarms.isEmpty())
  }
}
