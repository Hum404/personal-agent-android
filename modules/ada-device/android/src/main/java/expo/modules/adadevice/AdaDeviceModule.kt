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
import kotlinx.coroutines.withContext

private data class LauncherApp(val label: String, val component: ComponentName)

class AdaDeviceModule : Module() {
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
      require(packageName.isNotBlank()) { "请先选择目标应用。" }
      // Resolve again on confirmation: the list may be old, or the app may have been removed.
      val app = withContext(Dispatchers.IO) { launcherApps(context, packageName).firstOrNull() }
        ?: throw IllegalArgumentException("该应用已不可用。请重新选择目标应用。")
      withContext(Dispatchers.Main.immediate) {
        val activity = foregroundActivity()
        if (steps.isEmpty()) {
          val state = AdaDeviceService.status()["state"]
          check(state != "waiting" && state != "active") { "已有操作正在进行，请先停止当前操作。" }
        } else {
          check(AdaDeviceService.connected()) { "请先在系统无障碍设置中开启 Ada 服务。" }
          // The service validates the entire sequence before the app leaves the foreground.
          AdaDeviceService.start(app.component.packageName, app.label, steps)
        }
        try {
          val intent = Intent.makeMainActivity(app.component).addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
          )
          activity.startActivity(intent)
        } catch (failure: RuntimeException) {
          if (steps.isNotEmpty()) AdaDeviceService.stop()
          when (failure) {
            is ActivityNotFoundException -> throw IllegalStateException("找不到应用的启动页面，请重新选择。")
            is SecurityException -> throw IllegalStateException("系统不允许打开该应用。")
            else -> throw failure
          }
        }
      }
    }

    AsyncFunction("getTaskStatus") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { AdaDeviceService.status() }
    }

    AsyncFunction("stopTask") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { AdaDeviceService.stop() }
    }
  }

  private fun foregroundActivity(): Activity {
    val activity = appContext.currentActivity
    check(activity is LifecycleOwner && !activity.isFinishing && !activity.isDestroyed &&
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
