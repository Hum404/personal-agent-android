package expo.modules.adadevice

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.res.Resources
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.text.TextUtils
import android.view.Gravity
import android.view.View.MeasureSpec
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.ScrollView

@Suppress("DEPRECATION")
class AdaDeviceService : AccessibilityService() {
  private data class Task(
    val pkg: String, val label: String, val steps: List<NavigationStep>, val goal: GoalNavigationSession? = null,
    var step: Int = 0, var entered: Boolean = false, var allowManual: Boolean = false,
    var interactiveResources: Resources? = null, var calculator: Boolean = false,
    var hint: String = "", var lastWindow: Int = -1, var windowClass: String = ""
  )

  // Window lists briefly lose a usable root while Android replaces one Activity with another.
  private class LeftTarget(val reason: String = "已离开目标应用或打开其他窗口，导航已停止。") : Exception()

  private var task: Task? = null
  private val main = Handler(Looper.getMainLooper())
  private val absoluteExpiry = Runnable { finish("stopped", "目标导航已达到两分钟时限。") }
  private val expiry = Runnable {
    val current = task
    val message = if (current?.entered == false && current.goal?.resumeVisible == true)
      "等候期间未看到「${current.label}」的原页面。请从最近任务打开该应用，再回到 Ada 继续。"
    else if (current?.entered == false && current.goal?.mode?.let(PhoneBrowsePolicy::isBrowse) == true)
      "应用启动后仍未提供可读取的前台窗口。请在应用内查看加载状态，然后回到 Ada 说「继续」。"
      else "导航已超时，请回到 Ada 重新开始。"
    finish("stopped", message)
  }
  private var recheckPending = false
  private val earlyRecheck = Runnable { updateForeground(settled = false) }
  private val recheck = Runnable {
    recheckPending = false
    updateForeground(settled = true)
  }
  private val wm by lazy { getSystemService(WindowManager::class.java) }
  private var panel: LinearLayout? = null
  private var panelState: List<Any>? = null
  private var top = false
  private var listeningForLock = false
  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action == Intent.ACTION_SCREEN_OFF) finish("stopped", "屏幕已锁定，导航已停止。")
    }
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    singleton = this
    watchWindows(false)
  }

  private fun watchWindows(enabled: Boolean) {
    val info = serviceInfo ?: return
    // Android normally flattens layout-only card containers, detaching item names from their prices.
    // Preserve that visible parent/child structure only for the duration of a browse session.
    val structural = AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS
    info.flags = if (enabled && task?.goal?.mode?.let(PhoneBrowsePolicy::isBrowse) == true)
      info.flags or structural else info.flags and structural.inv()
    info.eventTypes = if (enabled) AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED or AccessibilityEvent.TYPE_WINDOWS_CHANGED else 0
    serviceInfo = info
  }

  private fun arm(pkg: String, label: String, steps: List<NavigationStep>, goal: GoalNavigationSession? = null) {
    check(task == null) { "已有导航任务，请先停止它。" }
    check(unlocked()) { "请先解锁手机。" }
    require(canTarget(this, pkg) && DeviceNavigationPolicy.validText(label, 80)) { "不能在此应用中启动导航。" }
    val launchers = packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg), 0)
    require(launchers.any { it.activityInfo?.packageName == pkg && it.activityInfo.exported && it.activityInfo.enabled }) {
      "未找到应用的可用启动入口。"
    }
    val current = Task(pkg, label.trim(), steps, goal)
    if (goal?.mode == "interactive") {
      current.interactiveResources = packageManager.getResourcesForApplication(pkg)
      val system = packageManager.getApplicationInfo(pkg, 0).flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
      current.calculator = system && pkg in setOf("com.android.calculator2", "com.google.android.calculator")
    }
    task = current
    try {
      val filter = IntentFilter(Intent.ACTION_SCREEN_OFF)
      if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenOff, filter, Context.RECEIVER_NOT_EXPORTED)
      else registerReceiver(screenOff, filter)
      listeningForLock = true
      top = false
      record("waiting", current, "等待目标应用打开。")
      watchWindows(true)
      main.postDelayed(expiry, goal?.startupTimeout() ?: 20_000L)
      if (goal != null) main.postDelayed(absoluteExpiry, 120_000)
    } catch (e: RuntimeException) {
      finish("stopped", "导航未能启动。")
      throw e
    }
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    val current = task ?: return
    if (event == null) return
    if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED && event.packageName?.toString() == current.pkg) {
      val name = event.className?.toString().orEmpty()
      if (DeviceNavigationPolicy.protectedWindow(name)) {
        val browse = current.goal?.mode?.let(PhoneBrowsePolicy::isBrowse) == true
        val reason = if (browse && (name.contains("dialog", true) || name.contains("popup", true))) {
          val root = rootInActiveWindow
          try {
            if (root?.packageName == current.pkg && root.windowId == event.windowId)
              browseDialogMessage(root, current.pkg) else null
          } finally { root?.recycle() }
        } else null
        finish("stopped", reason ?: if (browse) "应用打开了需要你处理的弹窗或受保护页面。请在应用中查看，回到 Ada 说「继续」。"
          else "已进入受保护的窗口，请手动操作。")
        return
      }
      if (name.isNotBlank()) {
        if (current.windowClass != name || current.lastWindow != event.windowId) current.goal?.invalidate()
        current.windowClass = name
        current.lastWindow = event.windowId
      }
    }
    updateForeground(settled = false)
  }

  private fun updateForeground(settled: Boolean) {
    val current = task ?: return
    try {
      if (!unlocked()) {
        finish("stopped", "屏幕已锁定，导航已停止。")
        return
      }
      val root = focusedTarget(current)
      if (root == null) {
        current.goal?.invalidate()
        hidePanel()
        if (current.entered) {
          if (settled) finish("stopped", "未能确认目标应用的前台窗口，导航已停止。")
          else if (!recheckPending) {
            recheckPending = true
            // These two one-shot checks are used only during an unresolved transition.
            // The panel stays hidden; a fresh event can re-establish the target immediately.
            main.postDelayed(earlyRecheck, 350)
            main.postDelayed(recheck, current.goal?.transitionTimeout(SystemClock.elapsedRealtime()) ?: 5_000L)
          }
        }
        return
      }
      root.recycle()
      main.removeCallbacks(earlyRecheck)
      main.removeCallbacks(recheck)
      recheckPending = false
      if (!current.entered) {
        current.entered = true
        renewTimeout()
        record("active", current, if (current.goal == null) "请在目标应用内逐步确认。" else "正在核对目标应用的导航控件。")
      }
      showPanel(current)
    } catch (left: LeftTarget) {
      finish("stopped", left.reason)
    } catch (blocked: DeviceSemanticNavigation.ProtectedScreen) {
      finish("stopped", blocked.message ?: "当前窗口需要手动操作，导航已停止。")
    } catch (_: RuntimeException) {
      finish("stopped", "当前页面无法用于导航，任务已停止。")
    }
  }

  /** Read only fixed blocker signals from a visible dialog owned by the target. This path cannot act. */
  private fun browseDialogMessage(root: AccessibilityNodeInfo, pkg: String): String? {
    val signals = PhoneBrowsePolicy.BlockerSignals()
    var budget = 150
    fun visit(node: AccessibilityNodeInfo, depth: Int) {
      if (--budget < 0 || depth > 20 || !node.isVisibleToUser || node.packageName?.toString() != pkg ||
        node.isEditable || node.isPassword || Build.VERSION.SDK_INT >= 34 && node.isAccessibilityDataSensitive) return
      signals.see(node.text)
      signals.see(node.contentDescription)
      for (i in 0 until node.childCount) {
        if (budget <= 0) break
        val child = node.getChild(i) ?: continue
        try { visit(child, depth + 1) } finally { child.recycle() }
      }
    }
    visit(root, 0)
    return signals.message()
  }

  private fun unlocked(): Boolean = !getSystemService(KeyguardManager::class.java).isKeyguardLocked &&
    getSystemService(PowerManager::class.java).isInteractive

  /** The focused app window is authoritative; a tap on our non-focusable overlay must not change it. */
  private fun focusedTarget(current: Task): AccessibilityNodeInfo? {
    val all = windows
    try {
      if (current.entered && all.any { it.type == AccessibilityWindowInfo.TYPE_SYSTEM && it.isFocused })
        throw LeftTarget("系统界面正在前台，请处理当前提示并返回目标应用后继续。")
      val focused = all.singleOrNull { it.isFocused && it.type == AccessibilityWindowInfo.TYPE_APPLICATION } ?: return null
      val root = focused.root ?: return null
      val owner = root.packageName?.toString()
      if (owner != current.pkg) {
        root.recycle()
        if (owner?.endsWith(".permissioncontroller") == true && current.goal?.mode?.let(PhoneBrowsePolicy::isBrowse) == true)
          throw LeftTarget("系统正在显示权限请求。请在手机上自行选择，然后回到 Ada 说「继续」。")
        if (current.entered && !owner.isNullOrBlank()) throw LeftTarget()
        return null
      }
      val parent = focused.parent
      val hasParent = parent != null
      parent?.recycle()
      if (hasParent && current.goal?.mode?.let(PhoneBrowsePolicy::isBrowse) == true) {
        val reason = try { browseDialogMessage(root, current.pkg) } finally { root.recycle() }
        throw DeviceSemanticNavigation.ProtectedScreen(reason ?: "应用打开了需要你处理的子窗口，请在应用中查看后继续。")
      }
      if (hasParent || (Build.VERSION.SDK_INT >= 26 && focused.isInPictureInPictureMode) ||
        all.any { window ->
          window.id != focused.id &&
            (window.type == AccessibilityWindowInfo.TYPE_APPLICATION && window.layer > focused.layer ||
              window.type == AccessibilityWindowInfo.TYPE_SYSTEM && (window.isActive || window.isFocused))
        }) {
        val reason = try {
          if (current.goal?.mode?.let(PhoneBrowsePolicy::isBrowse) == true && all.none {
              it.type == AccessibilityWindowInfo.TYPE_SYSTEM && (it.isActive || it.isFocused)
            }) {
            val top = all.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }.maxByOrNull { it.layer }
            val visible = top?.takeIf { it.id != focused.id && it.isActive }?.root
            try { if (visible?.packageName?.toString() == current.pkg) browseDialogMessage(visible, current.pkg) else null }
            finally { visible?.recycle() }
          } else null
        } finally { root.recycle() }
        if (reason != null) throw DeviceSemanticNavigation.ProtectedScreen(reason)
        return null
      }
      if (DeviceNavigationPolicy.protectedWindow(focused.title) ||
        (current.lastWindow == focused.id && DeviceNavigationPolicy.protectedWindow(current.windowClass))) {
        val reason = try {
          if (current.goal?.mode?.let(PhoneBrowsePolicy::isBrowse) == true) browseDialogMessage(root, current.pkg) else null
        } finally { root.recycle() }
        throw DeviceSemanticNavigation.ProtectedScreen(reason)
      }
      return root
    } finally {
      all.forEach { it.recycle() }
    }
  }

  private fun sameWindow(current: Task, id: Int): Boolean {
    if (task !== current || !unlocked()) return false
    val root = focusedTarget(current) ?: return false
    return try { root.windowId == id } finally { root.recycle() }
  }

  private fun <T> withGoalScreen(id: String, body: (Task, GoalNavigationSession, DeviceSemanticNavigation, GoalPage, Long) -> T): T? {
    check(Looper.myLooper() == Looper.getMainLooper())
    val current = task ?: return null
    val goal = current.goal ?: return null
    if (goal.id != id) return null
    val now = SystemClock.elapsedRealtime()
    if (goal.expired(now) || !unlocked()) {
      finish("stopped", "屏幕已锁定或导航已超时。")
      return null
    }
    // A cold launch or nested dialog can expose its first readable root without a new window event.
    if (!current.entered) {
      updateForeground(settled = false)
      if (task !== current || !current.entered) return null
    }
    if (goal.settling(now)) return null
    try {
      val root = focusedTarget(current)
      if (root == null || panel?.isShown != true) {
        root?.recycle()
        goal.invalidate()
        updateForeground(settled = false)
        return null
      }
      val window = root.windowId
      return DeviceSemanticNavigation(root, current.pkg) { sameWindow(current, window) }.use { screen ->
        try { screen.inspect() } catch (blocked: DeviceSemanticNavigation.ProtectedScreen) {
          if (PhoneBrowsePolicy.isBrowse(goal.mode)) {
            browseDialogMessage(root, current.pkg)?.let { throw DeviceSemanticNavigation.ProtectedScreen(it) }
          }
          throw blocked
        }
        val page = if (PhoneBrowsePolicy.isBrowse(goal.mode))
          screen.browsePage(current.windowClass, goal)
        else if (goal.mode == "interactive")
          screen.interactivePage(current.windowClass, goal.target, checkNotNull(current.interactiveResources), current.calculator)
        else screen.goalPage(current.windowClass, goal.mode, goal.target)
        if (!sameWindow(current, window) || panel?.isShown != true) {
          goal.invalidate()
          return@use null
        }
        body(current, goal, screen, page, SystemClock.elapsedRealtime())
      }
    } catch (left: LeftTarget) {
      finish("stopped", left.reason)
    } catch (blocked: DeviceSemanticNavigation.ProtectedScreen) {
      finish("stopped", blocked.message ?: "当前窗口包含受保护的表单或确认操作，请在应用中查看后继续。")
    } catch (_: DeviceSemanticNavigation.ManualStep) {
      finish("stopped", "当前页面无法安全识别，请手动导航。")
    } catch (_: RuntimeException) {
      finish("stopped", "当前页面已不可用，目标导航已停止。")
    }
    return null
  }

  private fun confirm(current: Task, stepIndex: Int, manual: Boolean) {
    if (task !== current || current.step != stepIndex || !current.entered || manual && !current.allowManual) return
    try {
      if (!unlocked()) throw DeviceSemanticNavigation.ProtectedScreen()
      val root = focusedTarget(current) ?: throw DeviceSemanticNavigation.ProtectedScreen()
      val id = root.windowId
      val step = current.steps[stepIndex]
      val screen = DeviceSemanticNavigation(root, current.pkg) { sameWindow(current, id) }
      val done = try {
        if (manual) {
          // Acknowledging the user's own action never reads or changes a control.
          sameWindow(current, id)
        } else {
          screen.inspect()
          if (!sameWindow(current, id)) throw DeviceSemanticNavigation.ProtectedScreen()
          if (step.op == "back") performGlobalAction(GLOBAL_ACTION_BACK) else screen.act(step)
        }
      } finally { screen.close() }
      if (done) advance(current) else offerManual(current, "该应用未接受此步操作。")
    } catch (left: LeftTarget) {
      finish("stopped", left.reason)
    } catch (_: DeviceSemanticNavigation.ProtectedScreen) {
      finish("stopped", "当前窗口或控件需要手动操作，导航已停止。")
    } catch (e: DeviceSemanticNavigation.ManualStep) {
      offerManual(current, e.message ?: "请手动完成这一步。")
    } catch (_: RuntimeException) {
      finish("stopped", "页面已变化，导航已停止。")
    }
  }

  private fun offerManual(current: Task, reason: String) {
    current.hint = reason
    current.allowManual = true
    record("active", current, reason)
    showPanel(current)
  }

  private fun advance(current: Task) {
    current.step++
    if (current.step == current.steps.size) {
      finish("completed", "导航步骤已结束。")
      return
    }
    current.hint = ""
    current.allowManual = false
    renewTimeout()
    record("active", current, "请确认下一步。")
    updateForeground(settled = false)
  }

  private fun renewTimeout() {
    main.removeCallbacks(expiry)
    main.postDelayed(expiry, 120_000)
  }

  private fun finish(state: String, message: String) {
    val current = task ?: return
    task = null
    current.goal?.let { goal ->
      lastGoalReceipt = goal.id to message
      goal.invalidate()
    }
    record(state, current, message)
    main.removeCallbacks(absoluteExpiry)
    main.removeCallbacks(expiry)
    main.removeCallbacks(earlyRecheck)
    main.removeCallbacks(recheck)
    recheckPending = false
    hidePanel()
    if (listeningForLock) {
      unregisterReceiver(screenOff)
      listeningForLock = false
    }
    watchWindows(false)
  }

  private fun hidePanel() {
    panelState = null
    val view = panel ?: return
    panel = null
    try { wm.removeViewImmediate(view) } catch (_: IllegalArgumentException) { /* Already detached. */ }
  }

  private fun dp(value: Int) = (resources.displayMetrics.density * value + 0.5f).toInt()

  private fun showPanel(current: Task) {
    val goal = current.goal
    val index = goal?.count ?: current.step
    val key = listOf(current.pkg, index, current.allowManual, current.hint, top, goal != null)
    if (panelState == key) return
    hidePanel()
    val box = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(12), dp(5), dp(12), dp(7))
      background = GradientDrawable().apply { cornerRadius = dp(14).toFloat(); setColor(0xffeef3fb.toInt()) }
      elevation = dp(5).toFloat()
    }
    val header = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
    fun text(value: String, size: Float) = TextView(this).apply {
      this.text = value; textSize = size; setTextColor(0xff13253c.toInt())
    }
    fun button(value: String, click: () -> Unit) = Button(this, null, android.R.attr.borderlessButtonStyle).apply {
      this.text = value; textSize = 14f; isAllCaps = false; minWidth = 0; minimumWidth = 0
      setTextColor(0xff0b57d0.toInt()); setPadding(dp(8), 0, dp(8), 0)
      filterTouchesWhenObscured = true
      setOnClickListener { if (task === current && (goal?.count ?: current.step) == index) click() }
    }
    val title = text(if (goal == null) "Ada · ${current.label} · ${index + 1}/${current.steps.size}" else "Ada · ${current.label} · 目标导航", 14f)
    title.setTypeface(null, Typeface.BOLD)
    title.maxLines = 2
    title.ellipsize = TextUtils.TruncateAt.END
    header.addView(title, LinearLayout.LayoutParams(0, -2, 1f))
    header.addView(button(if (top) "移到底部" else "移到顶部") { top = !top; showPanel(current) })
    box.addView(header)
    // Keep both the full proposed query and the controls accessible with large fonts or in landscape.
    val detail = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      if (goal == null) addView(text(current.steps[index].display(), 17f))
      else if (current.hint.isEmpty()) addView(text("正在查看可用的导航控件", 16f))
      if (current.hint.isNotBlank()) addView(text(current.hint, 14f))
    }
    val scroller = object : ScrollView(this) {
      override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val limit = (resources.displayMetrics.heightPixels * 0.35f).toInt()
        val available = if (MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.UNSPECIFIED) limit
          else minOf(limit, MeasureSpec.getSize(heightMeasureSpec))
        super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(available, MeasureSpec.AT_MOST))
      }
    }
    scroller.addView(detail)
    box.addView(scroller)
    val row = LinearLayout(this).apply { gravity = Gravity.END or Gravity.CENTER_VERTICAL }
    row.addView(button("停止") { finish("stopped", "你已停止导航。") })
    if (goal == null) {
      if (current.allowManual) row.addView(button("我已手动完成") { confirm(current, index, true) })
      row.addView(button(if (current.allowManual) "重试" else "执行此步") { confirm(current, index, false) })
    }
    box.addView(row)
    val params = WindowManager.LayoutParams(-1, -2, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
      PixelFormat.TRANSLUCENT).apply {
      gravity = (if (top) Gravity.TOP else Gravity.BOTTOM) or Gravity.CENTER_HORIZONTAL
      setTitle("Ada 应用内导航")
    }
    panel = box
    panelState = key
    wm.addView(box, params)
  }

  override fun onInterrupt() = finish("stopped", "系统中断了导航。")
  override fun onDestroy() {
    finish("stopped", "辅助功能服务已关闭。")
    if (singleton === this) singleton = null
    super.onDestroy()
  }
  override fun onUnbind(intent: Intent?): Boolean {
    finish("stopped", "辅助功能服务已断开。")
    if (singleton === this) singleton = null
    return super.onUnbind(intent)
  }

  companion object {
    @Volatile private var singleton: AdaDeviceService? = null
    @Volatile private var lastGoalReceipt: Pair<String, String>? = null
    @Volatile private var snapshot: Map<String, Any?> = mapOf(
      "state" to "idle", "packageName" to null, "appName" to null, "stepIndex" to 0, "stepCount" to 0, "message" to ""
    )
    private fun observation(state: String, message: String) = mapOf<String, Any?>(
      "state" to state, "revision" to "", "items" to emptyList<Any>(), "message" to message
    )
    fun endedObservation(sessionId: String): Map<String, Any?> {
      val reason = lastGoalReceipt?.takeIf { it.first == sessionId }?.second ?: "导航会话已结束。"
      return observation("stopped", reason)
    }
    fun connected() = singleton != null
    fun status(): Map<String, Any?> = snapshot
    fun start(targetPackage: String, targetLabel: String, steps: List<Map<String, String>>) {
      check(Looper.myLooper() == Looper.getMainLooper())
      val service = checkNotNull(singleton) { "请先启用 Ada 应用内导航辅助功能。" }
      service.arm(targetPackage, targetLabel, DeviceNavigationPolicy.parse(steps))
    }
    fun startGoal(targetPackage: String, targetLabel: String, mode: String, target: String, resumeVisible: Boolean = false): String {
      check(Looper.myLooper() == Looper.getMainLooper())
      val service = checkNotNull(singleton) { "请启用 Ada 应用内导航辅助服务。" }
      require(PhoneBrowsePolicy.isBrowse(mode) || mode in setOf("navigate", "startStopwatch", "pauseStopwatch", "interactive")) { "不支持此目标操作。" }
      if (PhoneBrowsePolicy.isBrowse(mode)) {
        require(targetPackage != DeviceNavigationPolicy.SETTINGS && !InteractiveGoalPolicy.protectedApp(targetPackage) &&
          PhoneBrowsePolicy.validTarget(mode, target)) { "无法在该应用中执行这项公开浏览任务。" }
      } else if (mode == "interactive") {
        require(targetPackage != DeviceNavigationPolicy.SETTINGS && !InteractiveGoalPolicy.protectedApp(targetPackage) &&
          InteractiveGoalPolicy.allowedGoal(target)) { "这个应用或目标需要你亲自操作。" }
      } else if (mode != "navigate") {
        require(targetPackage in setOf("com.android.deskclock", "com.google.android.deskclock")) { "仅支持系统时钟的秒表。" }
        val flags = service.packageManager.getApplicationInfo(targetPackage, 0).flags
        require(flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0) { "请选择预装的系统时钟。" }
      }
      require(PhoneBrowsePolicy.isBrowse(mode) || mode == "interactive" || GoalNavigationPolicy.publicLabel(target, false) != null || GoalNavigationPolicy.userPage(target)) { "请输入简短、可公开的页面名称。" }
      val goal = GoalNavigationSession(SystemClock.elapsedRealtime(), mode, target, resumeVisible)
      service.arm(targetPackage, targetLabel, emptyList(), goal)
      return goal.id
    }
    fun observeGoal(sessionId: String): Map<String, Any?> {
      val service = singleton
      service?.withGoalScreen(sessionId) { _, goal, _, page, now -> goal.observe(page, now) }?.let { return it }
      val current = service?.task?.goal
      return if (current?.id == sessionId) observation("waiting", "正在等待目标应用页面稳定。")
      else endedObservation(sessionId)
    }
    fun applyGoal(sessionId: String, revision: String, decision: Map<String, String>): Boolean {
      val service = singleton ?: return false
      return service.withGoalScreen(sessionId) { current, goal, screen, page, now ->
        val operation = goal.accept(page, revision, decision, now) ?: return@withGoalScreen false
        val acted = if (operation.op == "back") {
          service.sameWindow(current, page.window) && service.performGlobalAction(GLOBAL_ACTION_BACK)
        } else if (PhoneBrowsePolicy.isBrowse(goal.mode)) {
          screen.applyBrowse(operation, current.windowClass, goal)
        } else if (goal.mode == "interactive") {
          screen.applyInteractive(operation, goal.target, checkNotNull(current.interactiveResources), current.calculator)
        } else screen.applyGoal(operation, goal.mode, goal.target)
        if (acted) goal.recordInteractiveTap(page, operation)
        current.hint = if (!acted) "页面已变化，正在重新查看。" else when (operation.op) {
          "tap" -> "已点击「${operation.item?.label}」，正在核对页面。"
          "scroll" -> "已滚动列表，正在核对页面。"
          "setText" -> "已填写「${operation.item?.label}」，正在核对输入结果。"
          else -> "已返回，正在核对页面。"
        }
        record("active", current, current.hint)
        service.updateForeground(settled = false)
        acted
      } ?: false
    }
    fun finishGoal(sessionId: String, message: String) {
      val service = checkNotNull(singleton) { "导航服务已结束。" }
      val verified = service.withGoalScreen(sessionId) { _, goal, _, page, now ->
        if (!goal.currentEquals(page, now)) return@withGoalScreen false
        // Only a short user-facing summary is retained; no page text or model-supplied commands are used.
        val result = message.trim().takeIf { DeviceNavigationPolicy.validText(it, 180) } ?: "目标导航已结束。"
        service.finish("completed", result)
        true
      }
      check(verified == true) { "当前前台页面已变化，无法确认导航结果。" }
    }
    fun stopGoal(sessionId: String) {
      val service = singleton ?: return
      if (service.task?.goal?.id == sessionId) service.finish("stopped", "目标导航已停止。")
    }
    fun stop() {
      check(Looper.myLooper() == Looper.getMainLooper())
      singleton?.finish("stopped", "你已停止导航。")
    }
    private fun record(state: String, current: Task, message: String) {
      snapshot = mapOf("state" to state, "packageName" to current.pkg, "appName" to current.label,
        "stepIndex" to (current.goal?.count ?: current.step.coerceAtMost(current.steps.lastIndex)),
        "stepCount" to (if (current.goal == null) current.steps.size else 0), "message" to message)
    }
    fun canTarget(context: Context, packageName: String): Boolean {
      if (packageName.isBlank() || packageName == context.packageName || DeviceNavigationPolicy.blockedPackage(packageName)) return false
      if (packageName != DeviceNavigationPolicy.SETTINGS) return true
      return try {
        context.packageManager.getApplicationInfo(packageName, 0).flags and ApplicationInfo.FLAG_SYSTEM != 0
      } catch (_: android.content.pm.PackageManager.NameNotFoundException) { false }
    }
  }
}
