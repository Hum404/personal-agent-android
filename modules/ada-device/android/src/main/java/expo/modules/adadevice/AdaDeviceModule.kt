package expo.modules.adadevice

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.content.res.Resources
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.text.Collator
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

private data class LauncherApp(val label: String, val component: ComponentName)

class AdaDeviceModule : Module() {
  // All session ownership changes run on the main thread, alongside service calls.
  private var ownedGoal: String? = null
  @Volatile private var destroyed = false
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("AdaDevice")

    AsyncFunction("getApps") Coroutine { ->
      withContext(Dispatchers.IO) {
        val collator = Collator.getInstance()
        launcherApps(context).sortedWith { left, right ->
          val byLabel = collator.compare(left.label, right.label)
          if (byLabel != 0) byLabel else left.component.packageName.compareTo(right.component.packageName)
        }.map { app -> mapOf("label" to app.label, "packageName" to app.component.packageName) }
      }
    }

    AsyncFunction("isAccessibilityEnabled") Coroutine { ->
      withContext(Dispatchers.IO) { isServiceEnabled(context) }
    }

    AsyncFunction("openAccessibilitySettings") Coroutine { ->
      withContext(Dispatchers.Main.immediate) {
        val activity = foregroundActivity()
        try {
          activity.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        } catch (_: ActivityNotFoundException) {
          throw IllegalStateException("设备没有可打开的无障碍设置页面。")
        }
      }
    }

    AsyncFunction("startTask") Coroutine { packageName: String, steps: List<Map<String, String>> ->
      val app = selectedApp(packageName)
      withContext(Dispatchers.Main.immediate) {
        val activity = foregroundActivity()
        check(!AdaAdbModule.busy) { "手机上已有 ADB 操作正在进行。" }
        if (steps.isEmpty()) {
          val state = AdaDeviceService.status()["state"]
          check(state != "waiting" && state != "active") { "已有操作正在进行，请先停止当前操作。" }
        } else {
          check(AdaDeviceService.connected()) { "请先在系统无障碍设置中开启 Ada 服务。" }
          // The service validates the entire sequence before the app leaves the foreground.
          AdaDeviceService.start(app.component.packageName, app.label, steps)
        }
        try {
          launch(activity, app)
        } catch (failure: RuntimeException) {
          if (steps.isNotEmpty()) AdaDeviceService.stop()
          throw failure
        }
      }
    }

    AsyncFunction("startGoalTask") Coroutine { packageName: String, mode: String, target: String ->
      startGoalTask(packageName, mode, target, resumeVisible = false)
    }

    AsyncFunction("resumeVisibleGoalTask") Coroutine { packageName: String, mode: String, target: String ->
      require(PhoneBrowsePolicy.isBrowse(mode)) { "只有已确认的公开浏览任务可以接续当前页面。" }
      startGoalTask(packageName, mode, target, resumeVisible = true)
    }

    AsyncFunction("observeGoal") Coroutine { sessionId: String ->
      // RN timers may pause when the selected app is in front. Wait natively for its UI to settle.
      delay(350)
      withContext(Dispatchers.Main.immediate) {
        if (destroyed || ownedGoal != sessionId) {
          AdaDeviceService.endedObservation(sessionId)
        } else {
          val result = AdaDeviceService.observeGoal(sessionId)
          if (result["state"] == "stopped") ownedGoal = null
          result
        }
      }
    }

    AsyncFunction("applyGoal") Coroutine { sessionId: String, revision: String, decision: Map<String, String> ->
      withContext(Dispatchers.Main.immediate) {
        !destroyed && ownedGoal == sessionId && AdaDeviceService.applyGoal(sessionId, revision, decision)
      }
    }

    AsyncFunction("finishGoal") Coroutine { sessionId: String, message: String ->
      withContext(Dispatchers.Main.immediate) {
        check(!destroyed && ownedGoal == sessionId) { "导航会话已结束。" }
        AdaDeviceService.finishGoal(sessionId, message)
        ownedGoal = null
      }
    }

    AsyncFunction("stopGoal") Coroutine { sessionId: String ->
      withContext(Dispatchers.Main.immediate) {
        if (ownedGoal == sessionId) {
          AdaDeviceService.stopGoal(sessionId)
          ownedGoal = null
        }
      }
    }

    OnDestroy {
      destroyed = true
      val cleanup = Runnable {
        ownedGoal?.let { AdaDeviceService.stopGoal(it) }
        ownedGoal = null
      }
      if (Looper.myLooper() == Looper.getMainLooper()) cleanup.run() else Handler(Looper.getMainLooper()).post(cleanup)
    }

    AsyncFunction("getTaskStatus") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { AdaDeviceService.status() }
    }

    AsyncFunction("stopTask") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { AdaDeviceService.stop() }
    }
  }

  private suspend fun startGoalTask(packageName: String, mode: String, target: String, resumeVisible: Boolean): String {
    val app = selectedApp(packageName)
    return withContext(Dispatchers.Main.immediate) {
      val activity = foregroundActivity()
      check(!AdaAdbModule.busy) { "手机上已有 ADB 操作正在进行。" }
      val session = AdaDeviceService.startGoal(app.component.packageName, app.label, mode, target, resumeVisible)
      ownedGoal = session
      try {
        if (resumeVisible) {
          // Restore the task underneath Ada without launching the target's entry activity again.
          check(activity.moveTaskToBack(true)) {
            "系统没有将 Ada 移到后台，任务已停止。请通过最近任务打开「${app.label}」，再回到 Ada 继续。"
          }
        } else launch(activity, app)
        session
      } catch (failure: RuntimeException) {
        AdaDeviceService.stopGoal(session)
        ownedGoal = null
        throw failure
      }
    }
  }

  private suspend fun selectedApp(packageName: String): LauncherApp {
    require(packageName.isNotBlank()) { "请先选择目标应用。" }
    // Resolve again on confirmation in case the user's app list has changed.
    return withContext(Dispatchers.IO) { launcherApps(context, packageName).firstOrNull() }
      ?: throw IllegalArgumentException("该应用已不可用。请重新选择目标应用。")
  }

  private fun launch(activity: Activity, app: LauncherApp) {
    try {
      activity.startActivity(Intent.makeMainActivity(app.component).addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
      ))
    } catch (_: ActivityNotFoundException) {
      throw IllegalStateException("找不到应用的启动页面，请重新选择。")
    } catch (_: SecurityException) {
      throw IllegalStateException("系统不允许打开该应用。")
    }
  }

  private fun foregroundActivity(): Activity {
    val activity = appContext.currentActivity
    check(!destroyed && activity is LifecycleOwner && !activity.isFinishing && !activity.isDestroyed &&
      activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
      "请返回 Ada 后再操作。"
    }
    return activity
  }

  private fun isServiceEnabled(context: Context): Boolean {
    val manager = context.getSystemService(AccessibilityManager::class.java) ?: return false
    val ownService = ComponentName(context, AdaDeviceService::class.java)
    return manager.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK).any {
      val service = it.resolveInfo?.serviceInfo
      service != null && ComponentName(service.packageName, service.name) == ownService
    }
  }

  @Suppress("DEPRECATION") // This overload also supports Android 7–12.
  private fun launcherApps(context: Context, onlyPackage: String? = null): List<LauncherApp> {
    val pm = context.packageManager
    val query = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    if (onlyPackage != null) query.setPackage(onlyPackage)
    val matches = pm.queryIntentActivities(query, 0)
    val apps = LinkedHashMap<String, LauncherApp>()
    for (match in matches) {
      val info = match.activityInfo ?: continue
      val pkg = info.packageName ?: continue
      if (onlyPackage != null && onlyPackage != pkg) continue
      if (pkg == context.packageName || apps.containsKey(pkg)) continue
      if (!info.exported || info.applicationInfo.flags and ApplicationInfo.FLAG_SUSPENDED != 0) continue
      val requiredPermission = info.permission
      if (requiredPermission != null &&
        pm.checkPermission(requiredPermission, context.packageName) != PackageManager.PERMISSION_GRANTED) continue
      if (!AdaDeviceService.canTarget(context, pkg)) continue
      apps[pkg] = LauncherApp(visibleLabel(match, pm, pkg), ComponentName(pkg, info.name))
    }
    return apps.values.toList()
  }

  private fun visibleLabel(match: ResolveInfo, pm: PackageManager, fallback: String): String {
    val label = try { match.loadLabel(pm)?.toString().orEmpty() } catch (_: Resources.NotFoundException) { "" }
    return label.lineSequence().firstOrNull().orEmpty()
      .filterNot { Character.isISOControl(it) || Character.getType(it) == Character.FORMAT.toInt() }
      .trim().ifEmpty { fallback }.take(80)
  }
}
