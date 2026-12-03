package expo.modules.adadevice

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import org.json.JSONObject
import java.util.concurrent.Executors

internal class AndroidReminders private constructor(private val context: Context) : ReminderPlatform {
  companion object {
    private const val CHANNEL = "ada_personal_reminders"
    const val FIRE = "expo.modules.adadevice.action.REMIND"
    @Volatile private var instance: AndroidReminders? = null

    fun from(context: Context): AndroidReminders = instance ?: synchronized(this) {
      instance ?: AndroidReminders(context.applicationContext).also { instance = it }
    }
  }

  private val preferences = context.getSharedPreferences("ada_reminders_v1", Context.MODE_PRIVATE)
  private val alarms = context.getSystemService(AlarmManager::class.java)
  private val notifications = context.getSystemService(NotificationManager::class.java)
  val schedule = ReminderSchedule(this)

  private fun decode(raw: String): Reminder {
    val obj = JSONObject(raw)
    return Reminder(obj.getString("id"), obj.getString("title"), obj.getLong("dueAt"),
      obj.getString("sourceChatId"), obj.getString("generation"), obj.getString("status"), obj.getBoolean("exact"))
  }

  override fun all(): List<Reminder> = preferences.all.values.filterIsInstance<String>().map(::decode)
  override fun find(id: String): Reminder? = preferences.getString(id, null)?.let(::decode)

  override fun store(row: Reminder) {
    val obj = JSONObject(row.publicFields()).put("generation", row.generation).put("dueAt", row.dueAt)
    check(preferences.edit().putString(row.id, obj.toString()).commit()) { "无法保存提醒，请检查手机存储空间。" }
  }

  override fun erase(id: String) {
    check(preferences.edit().remove(id).commit()) { "无法移除提醒，请检查手机存储空间。" }
  }

  private fun channelEnabled(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
    val channel = NotificationChannel(CHANNEL, "个人提醒", NotificationManager.IMPORTANCE_HIGH)
    notifications.createNotificationChannel(channel)
    return notifications.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
  }

  override fun notificationsEnabled(): Boolean {
    val permission = Build.VERSION.SDK_INT < 33 ||
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    return permission && notifications.areNotificationsEnabled() && channelEnabled()
  }

  private fun pending(row: Reminder, flags: Int): PendingIntent? {
    val data = Uri.Builder().scheme("ada-alarm").authority("reminders")
      .appendPath(row.id).appendPath(row.generation).build()
    val intent = Intent(context, ReminderReceiver::class.java).setAction(FIRE).setData(data)
    return PendingIntent.getBroadcast(context, 0, intent, flags or PendingIntent.FLAG_IMMUTABLE)
  }

  override fun arm(row: Reminder): Boolean {
    val trigger = requireNotNull(pending(row, PendingIntent.FLAG_UPDATE_CURRENT))
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
      try {
        alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, row.dueAt, trigger)
        return true
      } catch (_: SecurityException) {
        // The user can revoke exact scheduling between checking the access and setting the alarm.
      }
    }
    alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, row.dueAt, trigger)
    return false
  }

  override fun disarm(row: Reminder) {
    pending(row, PendingIntent.FLAG_NO_CREATE)?.let {
      alarms.cancel(it)
      it.cancel()
    }
  }

  override fun dismiss(id: String) = notifications.cancel(id, 1)

  @Suppress("DEPRECATION")
  override fun post(row: Reminder): Boolean {
    if (!notificationsEnabled()) return false
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
      Notification.Builder(context, CHANNEL)
    else Notification.Builder(context).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_SOUND)
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
      action = Intent.ACTION_VIEW
      data = Uri.Builder().scheme("ada").authority("reminders").appendPath(row.sourceChatId).build()
      addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    if (launch != null) builder.setContentIntent(PendingIntent.getActivity(context, 0, launch,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
    val notification = builder.setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle("Ada 提醒").setContentText(row.title).setStyle(Notification.BigTextStyle().bigText(row.title))
      .setCategory(Notification.CATEGORY_REMINDER).setVisibility(Notification.VISIBILITY_PRIVATE)
      .setWhen(row.dueAt).setShowWhen(true).setAutoCancel(true).setOnlyAlertOnce(true).build()
    return try {
      notifications.notify(row.id, 1, notification)
      true
    } catch (_: SecurityException) {
      false
    }
  }
}

class ReminderReceiver : BroadcastReceiver() {
  companion object {
    private val work = Executors.newSingleThreadExecutor()
  }

  override fun onReceive(context: Context, intent: Intent) {
    val alarms = AndroidReminders.from(context).schedule
    val task: () -> Unit = when (intent.action) {
      AndroidReminders.FIRE -> {
        val data = intent.data ?: return
        val parts = data.pathSegments
        if (data.scheme != "ada-alarm" || data.authority != "reminders" || parts.size != 2) return
        ({ alarms.receive(parts[0], parts[1]) })
      }
      Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED, Intent.ACTION_TIME_CHANGED,
      AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> ({ alarms.restore() })
      else -> return
    }
    val result = goAsync()
    work.execute { try { task() } finally { result.finish() } }
  }
}
