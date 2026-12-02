package expo.modules.adadevice

import android.content.Context
import android.os.Binder
import android.os.Process
import android.os.SystemClock
import androidx.annotation.Keep
import org.json.JSONObject
import java.util.UUID
import kotlin.system.exitProcess

/** Per-application Shizuku v13 UserService. Only Ada receives the binder through the authorized manager. */
@Keep
class AdaAdbUserService @Keep constructor(private val context: Context) : IAdaAdbUi.Stub() {
  private val ownerUid = context.applicationInfo.uid
  private data class Run(val id: String, val screen: AdbGoalScreen, val tools: AdbUiProcess, val deadline: Long)
  @Volatile private var active: Run? = null
  private val serial = Any()

  private fun checkOwner() {
    check(Process.myUid() == 2000 && Binder.getCallingUid() == ownerUid) { "ADB 服务授权无效。" }
  }

  @Synchronized private fun cancel(run: Run?) {
    if (run == null || active !== run) return
    active = null
    run.tools.close()
    run.screen.stop()
  }

  private fun owned(session: String): Run? {
    checkOwner()
    val run = active ?: return null
    if (run.id != session) return null
    if (SystemClock.elapsedRealtime() >= run.deadline) {
      cancel(run)
      return null
    }
    return run
  }

  @Synchronized override fun start(packageName: String, mode: String, target: String): String {
    checkOwner()
    active?.takeIf { SystemClock.elapsedRealtime() >= it.deadline }?.let(::cancel)
    check(active == null) { "另一个 ADB 任务正在运行。" }
    require(packageName != context.packageName && packageName != DeviceNavigationPolicy.SETTINGS &&
      !DeviceNavigationPolicy.blockedPackage(packageName) && !InteractiveGoalPolicy.protectedApp(packageName) &&
      AdbGoalScreen.supports(mode,target)) { "所选应用或操作不支持 ADB 模式。" }
    val resources = context.packageManager.getResourcesForApplication(packageName)
    val tools = AdbUiProcess()
    val screen = AdbGoalScreen(packageName, mode, target, tools, staticLabel = { id, caption ->
      AppControlLabels.isResourceCaption(resources, packageName, id, caption)
    })
    val run = Run(UUID.randomUUID().toString(), screen, tools, SystemClock.elapsedRealtime() + 120_000)
    active = run
    return run.id
  }

  override fun observe(sessionId: String): String = synchronized(serial) {
    val stopped = """{"state":"stopped","items":[],"revision":"","message":"ADB 任务已结束。"}"""
    val run = owned(sessionId) ?: return@synchronized stopped
    val snapshot = try {
      run.screen.observe()
    } catch (_: Exception) {
      mapOf("state" to "stopped", "revision" to "", "items" to emptyList<Any>(),
        "message" to "ADB 无法读取当前应用的界面。")
    }
    if (active !== run) return@synchronized stopped
    if (snapshot["state"] == "stopped") cancel(run)
    JSONObject(snapshot).toString()
  }

  override fun apply(sessionId: String, revision: String, op: String, controlId: String, direction: String): Boolean =
    synchronized(serial) {
      val run = owned(sessionId) ?: return@synchronized false
      if (revision.length !in 1..100 || controlId.length !in 1..100) return@synchronized false
      val command = when {
        op == "tap" && direction.isEmpty() -> mapOf("op" to op,"id" to controlId)
        op == "scroll" && direction in setOf("up","down") -> mapOf("op" to op,"id" to controlId,"direction" to direction)
        else -> return@synchronized false
      }
      run.screen.apply(revision, command) && active === run
    }

  override fun finish(sessionId: String): Boolean = synchronized(serial) {
    val run = owned(sessionId) ?: return@synchronized false
    val verified = try { run.screen.canFinish() && active === run } finally { cancel(run) }
    verified
  }

  override fun stop(sessionId: String) {
    checkOwner()
    active?.takeIf { it.id == sessionId }?.let(::cancel)
  }

  override fun destroy() {
    if (Binder.getCallingUid() !in setOf(ownerUid, Process.myUid(), Process.SYSTEM_UID)) return
    cancel(active)
    exitProcess(0)
  }
}
