package expo.modules.adadevice

import android.app.Activity
import android.app.KeyguardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.concurrent.Executors

class AdaAdbModule : Module() {
  companion object {
    @Volatile internal var busy = false
      private set
  }
  private class Run {
    @Volatile var id: String? = null
    @Volatile var service: IAdaAdbUi? = null
    @Volatile var leftAda = false
  }
  private val main = Handler(Looper.getMainLooper())
  private val cleanup = Executors.newSingleThreadExecutor()
  private val context: Context get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
  private val connector = lazy { AdbConnection(context) { end(active,"Shizuku 服务已断开。") } }
  private val adb get() = connector.value
  @Volatile private var destroyed = false
  @Volatile private var active: Run? = null
  @Volatile private var terminal: Pair<String,String>? = null
  private val expiry = Runnable { end(active,"到达此次 ADB 操作时限，已停止。") }

  override fun definition() = ModuleDefinition {
    Name("AdaAdb")
    AsyncFunction("getAdbStatus") Coroutine { -> adb.status(busy) }
    AsyncFunction("requestAdbPermission") Coroutine { ->
      withContext(Dispatchers.Main.immediate) { foreground() }
      adb.requestPermission()
      adb.status(busy)
    }
    AsyncFunction("startAdbGoalTask") Coroutine { pkg: String, mode: String, target: String -> start(pkg,mode,target) }
    AsyncFunction("observeAdbGoal") Coroutine { id: String ->
      delay(250)
      withContext(Dispatchers.IO) {
        val run = checkRun(id)
        if (run == null) stopped(id) else {
          try {
            val raw = requireNotNull(run.service).observe(id)
            val page = decodePage(raw)
            if (active !== run) stopped(id) else {
              if (page["state"] == "stopped") end(run,page["message"] as? String ?: "ADB 任务已停止。")
              page
            }
          } catch (_: Exception) {
            end(run,"ADB 无法读取目标应用。")
            stopped(id)
          }
        }
      }
    }
    AsyncFunction("applyAdbGoal") Coroutine { id: String, revision: String, command: Map<String,String> ->
      withContext(Dispatchers.IO) {
        val run = checkRun(id) ?: return@withContext false
        val op = command["op"]
        val keys = if (op == "scroll") setOf("op","id","direction") else setOf("op","id")
        if (op !in setOf("tap","scroll") || command.keys != keys) return@withContext false
        try {
          requireNotNull(run.service).apply(id,revision,op,command["id"],command["direction"].orEmpty()) && active === run
        } catch (_: Exception) {
          end(run,"ADB 未能执行这次操作。")
          false
        }
      }
    }
    AsyncFunction("finishAdbGoal") Coroutine { id: String, _: String ->
      withContext(Dispatchers.IO) {
        val run = checkRun(id) ?: error("此 ADB 任务已结束。")
        val ok = try { requireNotNull(run.service).finish(id) && active === run }
          finally { end(run,"ADB 导航已结束。") }
        check(ok) { "目标应用的页面已变化，无法核实操作结果。" }
      }
    }
    AsyncFunction("stopAdbGoal") Coroutine { id: String ->
      active?.takeIf { it.id == id }?.let { end(it,"已停止此次 ADB 操作。") }
    }
    OnActivityEntersBackground { active?.leftAda = true }
    OnActivityEntersForeground {
      active?.takeIf { it.leftAda }?.let { end(it,"已返回 Ada，此次 ADB 操作已停止。") }
    }
    OnDestroy {
      destroyed = true
      end(active,"Ada 已关闭。")
      if (connector.isInitialized()) adb.dispose()
      cleanup.shutdown()
    }
  }

  private fun foreground(): Activity {
    val activity = appContext.currentActivity
    check(!destroyed && activity is LifecycleOwner && !activity.isFinishing && !activity.isDestroyed &&
      activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) { "请返回 Ada 再开始操作。" }
    return activity
  }

  private fun unlocked() = context.getSystemService(KeyguardManager::class.java)?.isDeviceLocked == false &&
    context.getSystemService(PowerManager::class.java)?.isInteractive == true

  private fun launcher(pkg: String): Intent {
    require(pkg != DeviceNavigationPolicy.SETTINGS && !InteractiveGoalPolicy.protectedApp(pkg) &&
      AdaDeviceService.canTarget(context,pkg)) { "这个应用不能使用 ADB 操作。" }
    val pm = context.packageManager
    val query = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg)
    val info = pm.queryIntentActivities(query,0).mapNotNull { it.activityInfo }.firstOrNull {
      it.packageName == pkg && it.exported && it.enabled && it.applicationInfo.enabled &&
        (it.permission == null || pm.checkPermission(it.permission,context.packageName) == PackageManager.PERMISSION_GRANTED)
    } ?: error("未找到这个应用的桌面入口。")
    return Intent.makeMainActivity(ComponentName(pkg,info.name)).addFlags(
      Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
  }

  private suspend fun start(pkg: String, mode: String, target: String): String {
    val run = Run()
    val intent = withContext(Dispatchers.Main.immediate) {
      foreground()
      check(unlocked()) { "请先解锁手机。" }
      check(!busy && AdaDeviceService.status()["state"] !in setOf("active","waiting")) { "已有手机操作正在进行。" }
      require(AdbGoalScreen.supports(mode,target)) { "ADB 模式暂不支持这个操作。" }
      launcher(pkg).also { active = run; busy = true }
    }
    try {
      val service = adb.connect()
      run.service = service
      val id = withContext(Dispatchers.IO) {
        check(active === run && adb.status()["state"] == "ready") { "ADB 操作已停止或授权有变化。" }
        service.start(pkg,mode,target)
      }
      run.id = id
      if (active !== run) {
        withContext(Dispatchers.IO) { service.stop(id) }
        error("ADB 操作已停止。")
      }
      withContext(Dispatchers.Main.immediate) {
        val activity = foreground()
        check(active === run && unlocked() && adb.status()["state"] == "ready") { "ADB 操作已停止或授权有变化。" }
        main.postDelayed(expiry,120_000)
        activity.startActivity(intent)
      }
      return id
    } catch (error: Exception) {
      end(run,"ADB 未能开始这次操作。")
      throw error
    }
  }

  private fun checkRun(id: String): Run? {
    val run = active?.takeIf { it.id == id } ?: return null
    val reason = when {
      destroyed -> "Ada 已关闭。"
      !unlocked() -> "设备已锁定或屏幕已关闭。"
      else -> when (adb.status()["state"]) {
        "ready" -> null
        "unauthorized" -> "ADB 授权已撤销。"
        "unsupported" -> "Shizuku 已切换身份或版本，ADB 操作已停止。"
        else -> "Shizuku 服务已断开。"
      }
    }
    if (reason == null) return run
    end(run,reason)
    return null
  }

  @Synchronized private fun end(run: Run?, reason: String) {
    if (run == null || active !== run) return
    active = null
    busy = false
    main.removeCallbacks(expiry)
    val id = run.id ?: return
    terminal = id to reason
    val service = run.service ?: return
    cleanup.execute { runCatching { service.stop(id) } }
  }

  private fun stopped(id: String): Map<String,Any> = mapOf("state" to "stopped","revision" to "",
    "items" to emptyList<Any>(), "message" to (terminal?.takeIf { it.first == id }?.second ?: "ADB 任务已结束。"))

  private fun decodePage(raw: String): Map<String,Any> {
    require(raw.length <= 180_000)
    val page = JSONObject(raw)
    val array = page.getJSONArray("items")
    require(array.length() <= 200)
    val items = (0 until array.length()).map { index ->
      val item = array.getJSONObject(index)
      item.keys().asSequence().associateWith { key -> item.get(key) }
    }
    return buildMap {
      put("state",page.getString("state"))
      put("revision",page.getString("revision"))
      put("items",items)
      if (page.has("message")) put("message",page.getString("message"))
    }
  }
}
