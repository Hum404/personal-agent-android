package expo.modules.adadevice

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class AdaRemindersModule : Module() {
  private val context get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
  private val reminders get() = AndroidReminders.from(context)

  private fun time(value: Double): Long {
    require(value.isFinite() && value > 0 && value <= 8.64e15 && value % 1.0 == 0.0) { "提醒时间无效。" }
    return value.toLong()
  }

  override fun definition() = ModuleDefinition {
    Name("AdaReminders")

    AsyncFunction("list") { reminders.schedule.list().map { it.publicFields() } }

    AsyncFunction("save") { id: String, title: String, dueAt: Double, sourceChatId: String ->
      reminders.schedule.save(id, title, time(dueAt), sourceChatId).publicFields()
    }

    AsyncFunction("reschedule") { id: String, expectedDueAt: Double, dueAt: Double ->
      reminders.schedule.reschedule(id, time(expectedDueAt), time(dueAt)).publicFields()
    }

    AsyncFunction("remove") { id: String -> reminders.schedule.remove(id) }

    AsyncFunction("requestPermission") { promise: Promise ->
      val system = reminders
      if (Build.VERSION.SDK_INT >= 33 &&
        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
        val manager = appContext.permissions
        if (manager == null || appContext.currentActivity == null) promise.resolve(false)
        else manager.askForPermissions({ promise.resolve(system.notificationsEnabled()) }, Manifest.permission.POST_NOTIFICATIONS)
      } else promise.resolve(system.notificationsEnabled())
    }.runOnQueue(Queues.MAIN)
  }
}
