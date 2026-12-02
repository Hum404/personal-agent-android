package expo.modules.adadevice

/** Local interpretation of WindowManager's public debug output. Never send the dump or other windows' titles to the planner. */
internal data class AdbGoalWindow(val token: String, val activity: String) {
  companion object {
    private val focus = Regex("""(?m)^\s*mCurrentFocus=Window\{(\w+) u0 ([\w.]+)/([\w.$]+)\}\s*$""")
    private val lock = Regex("""\b(?:mShowingLockscreen|mKeyguardShowing|mDreamingLockscreen|isStatusBarKeyguard)=(true|false)\b""")
    private val delegate = Regex("""(?m)^\s*KeyguardServiceDelegate\s*\n\s*showing=(true|false)\b""")
    private val window = Regex("""(?m)^\s*Window #\d+ Window\{(\w+) [^\n]+\}:\s*$""")
    private val windowFlags = Regex("""(?m)^\s*fl=(?:0x)?([0-9a-fA-F]+)(?:\s|\}|$)""")

    private inline fun checkWindow(ok: Boolean, reason: () -> String) {
      if (!ok) throw AdbScreenFailure(reason())
    }

    /** Returns null during ordinary app launch. Ambiguous or protected displays end the run. */
    fun read(dump: String, pkg: String): AdbGoalWindow? {
      checkWindow(dump.length in 1..4_000_000) { "ADB 未能读取有效的前台窗口状态。" }
      val locks = (lock.findAll(dump)+delegate.findAll(dump)).map { it.groupValues[1] }.toList()
      checkWindow(locks.isNotEmpty() && "true" !in locks && !dump.contains("mScreenOnFully=false") &&
        !dump.contains("mAwake=false") && !Regex("""\bscreenState=SCREEN_STATE_(?:OFF|TURNING_OFF)\b""").containsMatchIn(dump)) {
        "手机已锁定或无法确认解锁状态，ADB 操作已停止。"
      }
      checkWindow(!Regex("""(?:mTopFocusedDisplayId|mFocusedDisplayId)=[1-9]""").containsMatchIn(dump)) { "ADB 当前仅支持手机主屏。" }
      val found = focus.findAll(dump).map { it.groupValues.drop(1) }.distinct().singleOrNull() ?: return null
      val (token, owner, activity) = found
      if (owner != pkg) return null
      checkWindow(!DeviceNavigationPolicy.protectedWindow(activity) && !InteractiveGoalPolicy.protectedApp(activity)) {
        "当前前台窗口需要由你处理。"
      }
      val blocks = window.findAll(dump).toList()
      val targetIndex = blocks.indexOfFirst { it.groupValues[1] == token }
      checkWindow(targetIndex >= 0) { "ADB 无法核对目标应用的窗口层级。" }
      for (i in 0..targetIndex) {
        val end = blocks.getOrNull(i+1)?.range?.first ?: dump.indexOf("\n  mCurrentFocus=", blocks[i].range.last)
          .takeIf { it >= 0 } ?: dump.length
        val block = dump.substring(blocks[i].range.last+1, end)
        if (!Regex("""\bmDisplayId=0\b""").containsMatchIn(block)) {
          checkWindow(i < targetIndex) { "目标应用不在手机主屏。" }
          continue
        }
        if (i == targetIndex) {
          checkWindow(block.contains("package=$pkg ")) { "ADB 无法核对目标应用的窗口层级。" }
          val flags = windowFlags.find(block)?.groupValues?.get(1)?.toLongOrNull(16) ?: 0L
          checkWindow(!Regex("""\b(?:FLAG_)?SECURE\b""").containsMatchIn(block) && flags and 0x2000L == 0L) {
            "目标应用正在显示受保护的窗口。"
          }
          if (!block.contains("mHasSurface=true") ||
            !(block.contains("isVisible=true") || block.contains("isOnScreen=true") || block.contains("Surface: shown=true")))
            throw AdbWindowNotReady("ADB 无法确认这个页面可见。")
        } else {
          val visible = block.contains("mHasSurface=true") &&
            !(block.contains("isVisible=false") || block.contains("isOnScreen=false"))
          val bar = block.contains("package=com.android.systemui ") &&
            Regex("""\bty=(?:STATUS_BAR|NAVIGATION_BAR)\b""").containsMatchIn(block)
          if (visible && !bar) throw AdbWindowNotReady("目标应用上方还有其他窗口，请收起后继续。")
        }
      }
      return AdbGoalWindow(token, activity)
    }
  }
}
