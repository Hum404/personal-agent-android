package expo.modules.adadevice

import android.os.SystemClock

/** Implemented inside the locally authorized Shizuku user service. No shell source or remote coordinates enter the interface. */
internal interface AdbUiCommands {
  fun window(): String
  fun hierarchy(): String
  fun tap(x: Int, y: Int): Boolean
  fun swipe(x1: Int, y1: Int, x2: Int, y2: Int): Boolean
}

internal class AdbGoalScreen(
  private val packageName: String, private val mode: String, private val target: String,
  private val commands: AdbUiCommands,
  private val staticLabel: (String, String) -> Boolean = { _, _ -> false },
  private val now: () -> Long = SystemClock::elapsedRealtime
) {
  private val session = GoalNavigationSession(now(), mode, target)
  private val launchDeadline = now() + 15_000L
  private var blockedLaunchReads = 0
  private var missingReads = 0
  private var retryStarted = 0L
  @Volatile private var ended: String? = null
  private var observed: GoalPage? = null
  private var entered = false

  init {
    require(supports(mode, target) && packageName.matches(Regex("""[a-zA-Z]\w*(?:\.[\w]+)+""")) &&
      packageName != DeviceNavigationPolicy.SETTINGS && packageName != "dev.orbit.personalagent" &&
      !DeviceNavigationPolicy.blockedPackage(packageName) && !InteractiveGoalPolicy.protectedApp(packageName)) {
      "当前应用或目标不支持 ADB 操作。"
    }
  }
  companion object {
    private const val MAX_MISSING_READS = 5
    fun supports(mode: String, target: String): Boolean = when (mode) {
      "interactive" -> InteractiveGoalPolicy.allowedGoal(target)
      "navigate" -> GoalNavigationPolicy.publicLabel(target, false) != null || GoalNavigationPolicy.userPage(target)
      else -> false
    }
  }

  private fun active(): Boolean {
    if (session.expired(now())) ended = "ADB 任务已达到两分钟时限。"
    return ended == null
  }
  fun stop() { ended = "ADB 任务已停止。" }

  private fun readWindow(): AdbGoalWindow? {
    if (!active()) return null
    val w = try {
      AdbGoalWindow.read(commands.window(), packageName)
    } catch (e: AdbWindowNotReady) {
      // During a cold launch Android can focus the Activity while its starting window still covers it.
      // Poll WindowManager only. Never read the hierarchy or dispatch input through the covering window.
      if (entered || now() >= launchDeadline || ++blockedLaunchReads >= 16) throw e
      return null
    }
    if (w == null && entered) ended = "目标应用已离开前台，请返回原应用后继续。"
    return w
  }

  private fun frame(): AdbGoalFrame? {
    if (!active() || session.settling(now())) return null
    val before = readWindow() ?: return null
    val view = try {
      AdbGoalFrame.parse(commands.hierarchy(), before, packageName, mode, target, staticLabel)
    } catch (e: AdbHierarchyNotReady) {
      // Even an intermittent missing root invalidates every previously issued handle.
      observed = null
      session.invalidate()
      if (missingReads++ == 0) retryStarted = now()
      if (readWindow() != before) return null
      if (missingReads >= MAX_MISSING_READS || now() - retryStarted >= 15_000) throw e
      return null
    }
    // Bracket the actual hierarchy read *and* parsing. apply() performs no other shell read before dispatch.
    if (readWindow() != before) return null
    entered = true
    missingReads = 0
    return view
  }

  private fun state() = mapOf("state" to (if (ended == null) "waiting" else "stopped"),
    "message" to ended.orEmpty(), "revision" to "", "items" to emptyList<Any>())

  @Synchronized fun observe(): Map<String, Any?> {
    try {
      val view = frame()
      if (view != null && active()) {
        observed = view.page
        return session.observe(view.page, now())
      }
      observed = null
      session.invalidate()
    } catch (e: AdbScreenFailure) {
      ended = e.reason
    } catch (_: Exception) {
      ended = "ADB 未能核实可操作的前台窗口或控件，请检查当前页面和调试连接。"
    }
    return state()
  }

  @Synchronized fun apply(revision: String, command: Map<String,String>): Boolean {
    try {
      if (observed == null || command["op"] !in setOf("tap", "scroll")) return false
      val fresh = frame() ?: return false
      val op = session.accept(fresh.page, revision, command, now()) ?: return false
      observed = null
      val item = op.item ?: return false
      val bounds = fresh.hitAreas[item.controlIndex] ?: return false
      if (!active()) return false
      return when (op.op) {
        "tap" -> commands.tap(bounds.centerX, bounds.centerY)
        "scroll" -> {
          val top = bounds.top + bounds.height / 4
          val bottom = bounds.bottom - bounds.height / 4
          if (bounds.height < 64) false else if (op.direction == "up")
            commands.swipe(bounds.centerX, top, bounds.centerX, bottom)
          else commands.swipe(bounds.centerX, bottom, bounds.centerX, top)
        }
        else -> false
      }
    } catch (e: AdbScreenFailure) { ended = e.reason }
    catch (_: Exception) { ended = "ADB 重新核对页面时中断，已停止操作。" }
    return false
  }

  @Synchronized fun canFinish(): Boolean {
    val page = observed?.takeIf { it.controls.isNotEmpty() } ?: return false
    // finish() closes the Binder session, so complete any short read-only recovery within this call.
    try {
      repeat(MAX_MISSING_READS) {
        val fresh = frame()
        if (fresh != null) return fresh.page == page && active()
        if (missingReads == 0 || !active()) return false
      }
    } catch (_: Exception) { return false }
    return false
  }
}

internal open class AdbScreenFailure(val reason: String): RuntimeException(reason)
internal class AdbWindowNotReady(reason: String): AdbScreenFailure(reason)
internal class AdbHierarchyNotReady(reason: String = "ADB 未读到完整的可见界面，请检查前台页面。"): AdbScreenFailure(reason)
