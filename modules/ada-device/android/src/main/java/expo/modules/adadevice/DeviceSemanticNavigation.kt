package expo.modules.adadevice

import android.content.res.Resources
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.accessibility.AccessibilityNodeInfo as Node

/** A short-lived view of one foreground window. No node or page text is retained across clicks. */
internal class DeviceSemanticNavigation(
  private val root: Node,
  private val pkg: String,
  private val stillInWindow: () -> Boolean
) : AutoCloseable {
  class ProtectedScreen(reason: String? = null) : Exception(reason)
  class ManualStep(message: String) : Exception(message)
  private data class Entry(val node: Node, val parent: Entry?, val depth: Int)
  private data class Target(val control: Entry, val label: Entry)
  private val entries = arrayListOf(Entry(root, null, 0))
  private val frame = Rect().also { root.getBoundsInScreen(it) }

  fun inspect() {
    var i = 0
    while (i < entries.size) {
      val entry = entries[i++]
      val node = entry.node
      if (!node.isVisibleToUser) continue
      if (node.packageName?.toString() != pkg) throw ProtectedScreen()
      val id = localId(node)
      if (node.isPassword || isPasswordType(node.inputType) ||
        (Build.VERSION.SDK_INT >= 34 && node.isAccessibilityDataSensitive) ||
        DeviceNavigationPolicy.sensitiveField(id) || (entry.depth == 0 && DeviceNavigationPolicy.protectedWindow(node.className))) {
        throw ProtectedScreen()
      }
      // Only page titles indicate a protected surface. An ordinary menu can contain a login row.
      val isTitle = id in titleIds || isToolbarTitle(entry) ||
        (Build.VERSION.SDK_INT >= 28 && node.isHeading && !node.isClickable && !insideClickableRow(entry))
      val settings = pkg == DeviceNavigationPolicy.SETTINGS
      if ((isTitle && (DeviceNavigationPolicy.protectedTitle(node.text, settings) ||
          DeviceNavigationPolicy.protectedTitle(node.contentDescription, settings))) ||
        (Build.VERSION.SDK_INT >= 28 && DeviceNavigationPolicy.protectedTitle(node.paneTitle, settings)) ||
        (node.isEditable && (DeviceNavigationPolicy.restrictedLabel(node.contentDescription) ||
          (Build.VERSION.SDK_INT >= 26 && DeviceNavigationPolicy.restrictedLabel(node.hintText))))) {
        throw ProtectedScreen()
      }
      if (entry.depth >= 48 || entries.size + node.childCount > 800) {
        throw ManualStep("此页面结构较复杂。请手动完成这一步，再点「我已手动完成」。")
      }
      for (index in 0 until node.childCount) {
        val child = node.getChild(index) ?: continue
        entries.add(Entry(child, entry, entry.depth + 1))
      }
    }
  }

  fun act(step: NavigationStep): Boolean {
    val match = when (step.op) {
      "tap" -> tapTarget(step.value)
      "searchText" -> {
        val fields = entries.filter { !inWebContent(it) && isSearch(it.node) }
        val field = unique(fields, "未找到明确可编辑的搜索框。", "页面有多个搜索框。")
        Target(field, field)
      }
      "scroll" -> {
        val lists = entries.filter { entry ->
          eligible(entry.node) && !inWebContent(entry) && scrollAction(entry.node, step) != null
        }
        val list = unique(lists, "此页面无法按该方向滚动。", "页面有多个可滚动区域。")
        Target(list, list)
      }
      else -> error("此步骤不属于控件操作。")
    }

    val node = match.control.node
    if (!stillInWindow() || !node.refresh() || !eligible(node)) throw ManualStep("页面已变化，请查看当前页面后重试。")
    return when (step.op) {
      "tap" -> {
        if (!match.label.node.refresh() || !eligible(match.label.node) || !labelMatches(match.label.node, step.value) ||
          !freshAncestor(match.label.node, node) || !node.isClickable || !has(node, Node.ACTION_CLICK) ||
          !safeClick(match.control) || !stillInWindow()) throw ManualStep("目标已变化，请查看当前页面后重试。")
        node.performAction(Node.ACTION_CLICK)
      }
      "searchText" -> {
        if (inWebContent(match.control) || !isSearch(node) || !stillInWindow()) throw ManualStep("搜索框已变化，请重新确认。")
        val args = Bundle().apply { putCharSequence(Node.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, step.value) }
        node.performAction(Node.ACTION_SET_TEXT, args)
      }
      else -> {
        val action = scrollAction(node, step) ?: throw ManualStep("滚动区域已变化，请重试。")
        if (!stillInWindow()) throw ManualStep("页面已变化，请重试。")
        node.performAction(action)
      }
    }
  }

  /** Inspecting controls in goal mode never reads an editable value or exposes arbitrary app text. */
  fun goalPage(activity: String, mode: String, target: String): GoalPage {
    val settings = pkg == DeviceNavigationPolicy.SETTINGS
    val requested = target.takeIf { mode == "navigate" && !settings && GoalNavigationPolicy.userPage(it) &&
      !GoalNavigationPolicy.privateScreen(pkg) && !GoalNavigationPolicy.privateScreen(activity) &&
      entries.none { entry -> eligible(entry.node) && goalHeading(entry) &&
        (GoalNavigationPolicy.privateScreen(entry.node.text) || GoalNavigationPolicy.privateScreen(entry.node.contentDescription)) } }
    val items = mutableListOf<GoalControl>()
    val lists = mutableListOf<GoalControl>()
    val duplicate = mutableSetOf<String>()
    for ((index, entry) in entries.withIndex()) {
      val node = entry.node
      if (!eligible(node)) continue
      if (inWebContent(entry)) throw ProtectedScreen()
      if (node.isEditable) {
        if (!isSearch(node)) throw ProtectedScreen()
        items.add(publicControl("Search", index, index, false, false))
        continue
      }
      if (riskyPath(entry)) continue
      val up = scrollAction(node, NavigationStep("scroll", "up")) != null
      val down = scrollAction(node, NavigationStep("scroll", "down")) != null
      if (up || down) {
        lists.add(publicControl("列表", index, index, false, false, up, down))
        continue
      }
      val heading = goalHeading(entry)
      val structural = heading || navigationItem(entry)
      val name = goalLabel(node, settings, requested.takeIf { structural }) ?: continue
      val custom = goalLabel(node, settings) == null
      val control = goalClickable(entry, if (custom) requested else null)
      if (control == null) {
        if (heading && !node.isClickable) items.add(publicControl(name, index, index, false, false))
        continue
      }
      if (custom && !navigationItem(control)) continue
      if (settings && !DeviceNavigationPolicy.permittedSettingsLabel(name)) continue
      val controlIndex = entries.indexOfFirst { it === control }
      val selected = node.isSelected || control.node.isSelected || control.node.collectionItemInfo?.isSelected == true ||
        control.node.isCheckable && control.node.isChecked
      if (items.any { it.clickable && it.label == name && it.controlIndex != controlIndex }) duplicate.add(name)
      if (items.none { it.clickable && it.controlIndex == controlIndex }) {
        items.add(publicControl(name, controlIndex, index, true, selected))
      }
    }
    val safe = items.filter { !it.clickable || it.label !in duplicate }.distinctBy { it.label to it.clickable }
    val controls = if (mode == "navigate") {
      if (safe.isEmpty()) emptyList() else safe.take(30) + listOfNotNull(lists.singleOrNull())
    } else {
      val stopwatch = safe.filter { it.label in stopwatchTabs && it.clickable }
      val button = if (stopwatch.singleOrNull()?.selected == true) stopwatchButton(mode) else null
      stopwatch + listOfNotNull(button)
    }
    return GoalPage(root.windowId, activity, controls)
  }

  fun browsePage(activity: String, goal: GoalNavigationSession): GoalPage {
    val indexes = java.util.IdentityHashMap<Entry, Int>()
    val nodes = entries.mapIndexedNotNull { index, entry ->
      val n = entry.node
      if (!eligible(n)) return@mapIndexedNotNull null
      indexes[entry] = index
      val bounds = Rect().also { n.getBoundsInScreen(it) }
      val field = isSearch(n, browse = true)
      val ime = if (field && Build.VERSION.SDK_INT >= 30) n.actionList.firstOrNull {
        it.id == Node.AccessibilityAction.ACTION_IME_ENTER.id
      } else null
      BrowseNode(index, entry.parent?.let(indexes::get) ?: -1, localId(n), n.className?.toString()?.substringAfterLast('.').orEmpty(),
        if (n.isEditable) (if (field && n.text?.toString()?.trim() == goal.target) goal.target else "") else n.text?.toString().orEmpty().take(400),
        if (n.isEditable) "" else n.contentDescription?.toString().orEmpty().take(400), bounds.top, bounds.left,
        n.isClickable && !n.isCheckable && n.rangeInfo == null && has(n, Node.ACTION_CLICK), n.isSelected || n.collectionItemInfo?.isSelected == true || n.isCheckable && n.isChecked,
        n.isEditable, field, ime != null && DeviceNavigationPolicy.searchHint(ime.label), DeviceNavigationPolicy.contentList(n.className,n.collectionInfo != null),
        browseScroll(n) != null, goalHeading(entry), navigationItem(entry),
        n.isScrollable && (has(n, Node.AccessibilityAction.ACTION_SCROLL_UP.id) || has(n, Node.ACTION_SCROLL_BACKWARD) &&
          !has(n, Node.AccessibilityAction.ACTION_SCROLL_LEFT.id)), ime != null && ime.label.isNullOrBlank(), n.collectionItemInfo?.rowIndex == 0)
    }
    val items = PhoneBrowsePolicy.project(goal.mode, goal.target, activity, nodes, goal.browse).map {
      publicControl(it.label,it.node,it.anchor,it.click,it.selected,down=it.down).copy(role=it.role,priceFen=it.priceFen)
    }
    return GoalPage(root.windowId, activity, items)
  }

  private fun browseScroll(n: Node): Int? {
    if (!n.isScrollable || n.isEditable || n.isCheckable || n.rangeInfo != null) return null
    val down = Node.AccessibilityAction.ACTION_SCROLL_DOWN.id
    if (has(n, down)) return down
    return Node.ACTION_SCROLL_FORWARD.takeIf { has(n,it) && !has(n,Node.AccessibilityAction.ACTION_SCROLL_RIGHT.id) &&
      !has(n,Node.AccessibilityAction.ACTION_SCROLL_LEFT.id) &&
      (DeviceNavigationPolicy.contentList(n.className,n.collectionInfo != null) || n.className?.toString()?.endsWith("WebView") == true) }
  }

  fun applyBrowse(operation: GoalOperation, activity: String, goal: GoalNavigationSession): Boolean {
    val item = operation.item ?: return false
    val node = entries.getOrNull(item.controlIndex)?.node ?: return false
    val anchor = entries.getOrNull(item.anchorIndex)?.node ?: return false
    if (!stillInWindow() || !node.refresh() || !eligible(node) || !anchor.refresh() || !eligible(anchor) ||
      item !in browsePage(activity,goal).controls || !stillInWindow()) return false
    val acted = when (item.role) {
      "queryField" -> operation.op == "tap" && isSearch(node, browse = true) && node.performAction(Node.ACTION_SET_TEXT,
        Bundle().apply { putCharSequence(Node.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,goal.target) })
      "submitSearch" -> operation.op == "tap" && if (node.isEditable) {
        Build.VERSION.SDK_INT >= 30 && isSearch(node, browse = true) && node.text?.toString()?.trim() == goal.target &&
          node.performAction(Node.AccessibilityAction.ACTION_IME_ENTER.id)
      } else freshAncestor(anchor, node) && node.isClickable && node.performAction(Node.ACTION_CLICK)
      "searchEntry", "videoResult", "comboCategory", "menuEntry" ->
        operation.op == "tap" && node.isClickable && !node.isEditable && !node.isCheckable && !node.isPassword && freshAncestor(anchor, node) &&
          node.performAction(Node.ACTION_CLICK)
      "menuList" -> operation.op == "scroll" && operation.direction == "down" &&
        browseScroll(node)?.let(node::performAction) == true
      else -> false
    }
    if (acted) goal.browse.acted(item)
    return acted
  }

  fun interactivePage(activity: String, task: String, resources: Resources, calculator: Boolean): GoalPage {
    if (InteractiveGoalPolicy.protectedApp(activity) || pkg == DeviceNavigationPolicy.SETTINGS) throw ProtectedScreen()
    val visible = entries.filter { eligible(it.node) }
    val input = InteractiveGoalPolicy.literalInput(task)
    if (visible.any { entry ->
        val n = entry.node
        val nativeDisplay = calculator && localId(n) in calculatorDisplays
        (n.isEditable && !nativeDisplay && publicFieldLabel(entry) == null) || inWebContent(entry) ||
          goalHeading(entry) && (InteractiveGoalPolicy.protectedText(n.text) || InteractiveGoalPolicy.protectedText(n.contentDescription)) ||
          n.isEditable && !nativeDisplay && InteractiveGoalPolicy.protectedText(n.contentDescription)
      }) throw ProtectedScreen()

    if (calculator && visible.count { InteractiveGoalPolicy.calculatorNumberId(localId(it.node)) } >= 5) {
      val keys = mutableListOf<GoalControl>()
      val results = mutableListOf<GoalControl>()
      var formulaValue: GoalControl? = null
      for ((index, entry) in entries.withIndex()) {
        val n = entry.node
        if (!eligible(n)) continue
        val id = localId(n)
        if (n.viewIdResourceName?.startsWith("$pkg:id/") != true) continue
        if (id in calculatorDisplays) {
          val value = InteractiveGoalPolicy.numericValue(n.text, true)
          if (value != null) {
            val item = publicControl(value, index, index, false, false).copy(role = "value")
            if (id.contains("formula") || id == "display") formulaValue = item else results.add(item)
          } else if (id.contains("formula") || id == "display") {
            val expression = n.text?.toString()?.trim().orEmpty()
            if (expression.length in 1..22 && expression.all { it in "0123456789.+-−×÷*/=,() " } &&
              !Regex("""\d{10,}""").containsMatchIn(expression)) {
              results.add(publicControl(expression, index, index, false, false).copy(role = "item"))
            }
          }
        } else {
          val key = calculatorKey(entry) ?: continue
          keys.add(publicControl(key, index, index, true, false).copy(role = "button"))
        }
      }
      val ordered = keys.groupBy { it.label }.values.filter { it.size == 1 }.map { it.first() } +
        results.distinctBy { it.label } + listOfNotNull(formulaValue.takeIf { results.none { r -> r.role == "value" } })
      return GoalPage(root.windowId, activity, ordered)
    }
    val items = mutableListOf<GoalControl>()
    for ((index, entry) in entries.withIndex()) {
      val n = entry.node
      if (!eligible(n)) continue
      if (n.isEditable) {
        val label = publicFieldLabel(entry)
        if (input != null && label != null && input.matchesField(label)) {
          val equal = !(Build.VERSION.SDK_INT >= 26 && n.isShowingHintText) && n.text?.toString() == input.text
          items.add(publicControl(input.field, index, index, false, equal).copy(role = "input"))
        }
        continue
      }
      if (!interactivePath(entry)) continue
      val up = scrollAction(n, NavigationStep("scroll", "up")) != null
      val down = scrollAction(n, NavigationStep("scroll", "down")) != null
      if (up || down) {
        items.add(publicControl("列表", index, index, false, false, up, down).copy(role = "scroll"))
        continue
      }
      if (n.isClickable && has(n, Node.ACTION_CLICK)) {
        val item = ordinaryButton(entry, index, task, resources) ?: continue
        items.add(item)
      } else if (!insideClickableRow(entry)) {
        val id = localId(n)
        val output = InteractiveGoalPolicy.valueId(id)
        val literalReadback = input != null && n.className?.toString()?.endsWith("TextView") == true &&
          n.text?.toString() == input.text && !n.isCheckable
        if (!output && !literalReadback && !goalHeading(entry)) continue
        val label = when {
          literalReadback -> input?.text
          output -> InteractiveGoalPolicy.numericValue(n.text, false) ?: staticCaption(n, task, resources)
          else -> staticCaption(n, task, resources)
        } ?: continue
        items.add(publicControl(label, index, index, false, false).copy(role = if (output || literalReadback) "value" else "heading"))
      }
    }
    val groups = items.groupBy { it.label to it.role }
    return GoalPage(root.windowId, activity, groups.values.filter { it.size == 1 }.map { it.first() }.take(38))
  }

  // Hints, explicit accessibility labels and labelFor describe the field. Current
  // editable content is never used as the field name or returned to the planner.
  private fun publicFieldLabel(entry: Entry): String? {
    val n = entry.node
    if (!n.isEditable || n.isPassword || n.isCheckable || n.rangeInfo != null ||
      !has(n, Node.ACTION_SET_TEXT) || inWebContent(entry) || !InteractiveGoalPolicy.safeInputId(localId(n)) ||
      entry.parent?.let { !interactivePath(it) } == true) return null
    val kind = n.inputType and InputType.TYPE_MASK_CLASS
    val variation = n.inputType and InputType.TYPE_MASK_VARIATION
    if (kind !in setOf(InputType.TYPE_NULL, InputType.TYPE_CLASS_TEXT) ||
      variation !in setOf(InputType.TYPE_TEXT_VARIATION_NORMAL, InputType.TYPE_TEXT_VARIATION_FILTER)) return null
    val hint = if (Build.VERSION.SDK_INT >= 26) n.hintText?.toString()?.trim() else null
    val description = n.contentDescription?.toString()?.trim()
    val related = n.labeledBy?.let { label ->
      try { if (eligible(label) && !label.isEditable) label.text?.toString()?.trim() else null }
      finally { label.recycle() }
    }
    val labels = listOfNotNull(hint, description, related).filter { it.isNotBlank() }
    val primary = labels.firstOrNull() ?: return null
    if (labels.any { !InteractiveGoalPolicy.safeInputLabel(it) || !InteractiveGoalPolicy.sameInputLabel(primary,it) }) return null
    return primary
  }

  private fun interactivePath(entry: Entry): Boolean {
    var current: Entry? = entry
    while (current != null) {
      val n = current.node
      if (n.isEditable || n.isPassword || n.rangeInfo != null || inWebContent(current) ||
        !InteractiveGoalPolicy.safeId(localId(n))) return false
      current = current.parent
    }
    return true
  }

  private fun staticCaption(n: Node, task: String, resources: Resources): String? {
    val original = n.text?.toString()?.takeIf { it.isNotBlank() } ?: n.contentDescription?.toString() ?: return null
    val switch = n.isCheckable && n.className?.toString() == "android.widget.Switch"
    val raw = if (switch) InteractiveGoalPolicy.switchText(original, n.isChecked,
      systemString(resources, "capital_on"),
      systemString(resources, "capital_off")) else original
    val name = InteractiveGoalPolicy.caption(raw) ?: return null
    val desc = n.contentDescription?.toString()
    if (!desc.isNullOrBlank() && !desc.equals(raw, true) && !desc.equals(original, true)) return null
    if (GoalNavigationPolicy.publicLabel(name, false) != null) return name
    val wanted = DeviceNavigationPolicy.normalized(name)
    val goal = DeviceNavigationPolicy.normalized(task)
    if (wanted.length >= 2 && goal.contains(wanted)) return name // only echo a label already supplied by the user.
    return if (AppControlLabels.isResourceCaption(resources, pkg, localId(n), name)) name else null
  }

  private fun systemString(resources: Resources, name: String): String? {
    val id = resources.getIdentifier(name, "string", "android")
    return if (id == 0) null else resources.getString(id)
  }

  private fun ordinaryButton(entry: Entry, index: Int, task: String, resources: Resources): GoalControl? {
    val n = entry.node
    if (!interactivePath(entry) || !n.isClickable || n.isScrollable || !has(n, Node.ACTION_CLICK)) return null
    val id = localId(n)
    if (!entries.none { other -> other !== entry && isWithin(other, entry) && other.node.isVisibleToUser &&
      (other.node.isCheckable || other.node.isClickable || other.node.isEditable || !InteractiveGoalPolicy.safeId(localId(other.node)) ||
        InteractiveGoalPolicy.protectedText(other.node.contentDescription) || InteractiveGoalPolicy.protectedText(other.node.text)) }) return null
    val tab = navigationItem(entry)
    val toggle = n.isCheckable && !tab
    val widget = n.className?.toString()?.substringAfterLast('.')
    val wrapper = widget in wrapperClasses && !toggle
    if (!tab && !toggle && widget !in buttonClasses && !wrapper) return null
    // Layout-only rows often own ACTION_CLICK while a child TextView owns the label.
    // Certify the one visible caption and retain its identity in the page revision.
    var anchor = index
    val children = if (wrapper) entries.withIndex().filter { (_,child) -> child !== entry &&
      child.depth - entry.depth <= 5 && isWithin(child,entry) && eligible(child.node) &&
      (!child.node.text.isNullOrBlank() || !child.node.contentDescription.isNullOrBlank()) } else emptyList()
    val direct = staticCaption(n,task,resources)
    val caption = if (direct != null) {
      if (children.any { staticCaption(it.value.node,task,resources) != direct }) return null
      direct
    } else {
      if (!wrapper || !n.text.isNullOrBlank() || !n.contentDescription.isNullOrBlank()) return null
      val child = children.singleOrNull() ?: return null
      anchor = child.index
      staticCaption(child.value.node,task,resources) ?: return null
    }
    if (toggle && !InteractiveGoalPolicy.presentationToggle(id, caption)) return null
    return publicControl(caption, index, anchor, true, tab && (n.isSelected || n.isChecked)).copy(
      role = if (tab) "tab" else if (toggle) "toggle" else "button", checked = if (toggle) n.isChecked else null)
  }

  private fun calculatorKey(entry: Entry): String? {
    val n = entry.node
    if (!n.isClickable || !n.isEnabled || n.isCheckable || n.isEditable || !has(n, Node.ACTION_CLICK) ||
      n.viewIdResourceName?.startsWith("$pkg:id/") != true) return null
    val id = localId(n)
    val visible = InteractiveGoalPolicy.mathKey(n.text) ?: InteractiveGoalPolicy.mathKey(n.contentDescription) ?: return null
    val expected = if (InteractiveGoalPolicy.calculatorNumberId(id)) id.last().toString() else calculatorSymbols[id] ?: return null
    return visible.takeIf { it == expected }
  }

  fun applyInteractive(operation: GoalOperation, task: String, resources: Resources, calculator: Boolean): Boolean {
    val item = operation.item ?: return false
    val entry = entries.getOrNull(item.controlIndex) ?: return false
    val n = entry.node
    if (!n.refresh() || !eligible(n) || !stillInWindow()) return false
    if (operation.op == "setText") {
      val input = InteractiveGoalPolicy.literalInput(task) ?: return false
      val label = publicFieldLabel(entry) ?: return false
      if (item.role != "input" || item.selected || !input.matchesField(label) || input.field != item.label) return false
      val args = Bundle().apply { putCharSequence(Node.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, input.text) }
      return stillInWindow() && n.performAction(Node.ACTION_SET_TEXT, args)
    }
    if (!interactivePath(entry)) return false
    if (operation.op == "scroll") {
      val action = operation.direction?.let { scrollAction(n, NavigationStep("scroll", it)) } ?: return false
      return stillInWindow() && n.performAction(action)
    }
    if (operation.op != "tap") return false
    val current = if (calculator) calculatorKey(entry)?.let { publicControl(it, item.controlIndex, item.controlIndex, true, false).copy(role = "button") }
      else ordinaryButton(entry, item.controlIndex, task, resources)
    return current == item && stillInWindow() && n.performAction(Node.ACTION_CLICK)
  }

  private fun stopwatchButton(mode: String): GoalControl? {
    // A validated system DeskClock uses a shared FAB across tabs. Require the actual stopwatch
    // layout in addition to its selected tab, so a stopwatch label alone cannot authorize a tap.
    if (entries.none { eligible(it.node) && localId(it.node) in stopwatchLayoutIds &&
        it.node.viewIdResourceName?.startsWith("$pkg:id/") == true }) return null
    val buttons = entries.withIndex().mapNotNull { (index, entry) ->
      val node = entry.node
      if (node.viewIdResourceName != "$pkg:id/fab" || !eligible(node) || node.isEditable || node.isCheckable ||
        !node.isClickable || !has(node, Node.ACTION_CLICK) || !node.text.isNullOrBlank() ||
        node.childCount != 0 || riskyPath(entry)) return@mapNotNull null
      val label = when (DeviceNavigationPolicy.normalized(node.contentDescription)) {
        "start", "start stopwatch", "开始", "开始秒表" -> "Start"
        "pause", "pause stopwatch", "暂停", "暂停秒表" -> "Pause"
        "resume", "resume stopwatch", "继续", "继续秒表", "恢复" -> "Resume"
        else -> return@mapNotNull null
      }
      publicControl(label, index, index, mode == "startStopwatch" && label in setOf("Start", "Resume") ||
        mode == "pauseStopwatch" && label == "Pause", false)
    }
    return buttons.singleOrNull()
  }

  private fun goalHeading(entry: Entry): Boolean = !entry.node.isEditable && (localId(entry.node) in titleIds ||
    isToolbarTitle(entry) || (Build.VERSION.SDK_INT >= 28 && entry.node.isHeading && !insideClickableRow(entry)))

  private fun navigationItem(entry: Entry): Boolean {
    var current: Entry? = entry
    while (current != null && entry.depth - current.depth <= 4) {
      val n = current.node
      if (n.isEditable || n.isScrollable || n.rangeInfo != null) return false
      if (DeviceNavigationPolicy.navigationTab(n.className, n.extras.getCharSequence("AccessibilityNodeInfo.roleDescription"))) return true
      val type = n.className?.toString()?.substringAfterLast('.')
      if (type in navContainers && current !== entry) return true
      current = current.parent
    }
    return false
  }

  private fun goalLabel(node: Node, settings: Boolean, requested: String? = null): String? {
    val text = node.text
    val description = node.contentDescription
    val fromText = GoalNavigationPolicy.publicLabel(text, settings) ?: GoalNavigationPolicy.customLabel(text, requested, requested != null)
    val fromDescription = GoalNavigationPolicy.publicLabel(description, settings) ?: GoalNavigationPolicy.customLabel(description, requested, requested != null)
    // Conflicting descriptions may identify a commit or a different operation.
    if (!description.isNullOrBlank() && fromDescription == null ||
      !text.isNullOrBlank() && fromText == null || fromText != null && fromDescription != null && fromText != fromDescription) return null
    return fromDescription ?: fromText
  }

  private fun publicControl(name: String, control: Int, anchor: Int, click: Boolean, selected: Boolean,
                            up: Boolean = false, down: Boolean = false): GoalControl {
    val n = entries[control].node
    return GoalControl(name, click, selected, up, down, control, anchor, n.hashCode(), entries[anchor].node.hashCode(),
      Rect().also { n.getBoundsInScreen(it) }.flattenToString())
  }

  private fun riskyPath(entry: Entry): Boolean {
    var current: Entry? = entry
    while (current != null) {
      val n = current.node
      if (n.isEditable || n.isPassword || n.rangeInfo != null || GoalNavigationPolicy.riskyId(localId(n))) return true
      current = current.parent
    }
    return false
  }

  private fun goalClickable(label: Entry, requested: String? = null): Entry? {
    var current: Entry? = label
    while (current != null && label.depth - current.depth <= 5) {
      val node = current.node
      if (!eligible(node) || node.isEditable || node.isScrollable || node.rangeInfo != null) return null
      if (node.isClickable) {
        val wrapped = current
        if (!has(node, Node.ACTION_CLICK) || !safeClick(current)) return null
        if ((!node.text.isNullOrBlank() || !node.contentDescription.isNullOrBlank()) &&
          goalLabel(node, pkg == DeviceNavigationPolicy.SETTINGS, requested) != goalLabel(label.node, pkg == DeviceNavigationPolicy.SETTINGS, requested)) return null
        if (entries.any { other -> other.node.isVisibleToUser && isWithin(other, wrapped) &&
            (GoalNavigationPolicy.riskyId(localId(other.node)) || other.node.rangeInfo != null ||
              other !== wrapped && other.node.isClickable) }) return null
        return current
      }
      current = current.parent
    }
    return null
  }

  fun applyGoal(operation: GoalOperation, mode: String, target: String): Boolean {
    val item = operation.item ?: return false
    val control = entries.getOrNull(item.controlIndex) ?: return false
    val label = entries.getOrNull(item.anchorIndex) ?: return false
    val node = control.node
    if (!node.refresh() || !eligible(node) || !stillInWindow() || riskyPath(control)) return false
    if (operation.op == "scroll") {
      val direction = operation.direction ?: return false
      val action = scrollAction(node, NavigationStep("scroll", direction)) ?: return false
      return stillInWindow() && node.performAction(action)
    }
    if (mode != "navigate" && operation.op == "tap" && item.label in stopwatchPrimaryLabels) {
      // The item was just obtained again via the selected tab, layout identity and descriptive state.
      return stopwatchButton(mode) == item && item.clickable && stillInWindow() && node.performAction(Node.ACTION_CLICK)
    }
    val requested = target.takeIf { mode == "navigate" && pkg != DeviceNavigationPolicy.SETTINGS && navigationItem(control) && item.label == target }
    return operation.op == "tap" && label.node.refresh() && eligible(label.node) &&
      goalLabel(label.node, pkg == DeviceNavigationPolicy.SETTINGS, requested) == item.label &&
      goalClickable(label, requested) === control && freshAncestor(label.node, node) && stillInWindow() && node.performAction(Node.ACTION_CLICK)
  }

  private fun tapTarget(label: String): Target {
    if (DeviceNavigationPolicy.genericCommit(label) || (pkg == DeviceNavigationPolicy.SETTINGS &&
      !DeviceNavigationPolicy.permittedSettingsLabel(label))) throw ProtectedScreen()
    val matches = mutableListOf<Target>()
    for (entry in entries) {
      if (!eligible(entry.node) || entry.node.isEditable || inWebContent(entry) || !labelMatches(entry.node, label)) continue
      var candidate: Entry? = entry
      while (candidate != null && entry.depth - candidate.depth <= 5) {
        val control = candidate.node
        if (!eligible(control) || control.isScrollable || control.isEditable) break
        if (control.isClickable && has(control, Node.ACTION_CLICK)) {
          if (!safeClick(candidate)) throw ProtectedScreen()
          if (matches.none { it.control.node == control }) matches.add(Target(candidate, entry))
          break
        }
        candidate = candidate.parent
      }
    }
    return unique(matches, "没有找到唯一可点击的「$label」。", "页面有多个「$label」。")
  }

  private fun safeClick(entry: Entry): Boolean {
    val node = entry.node
    val isTab = pkg != DeviceNavigationPolicy.SETTINGS && DeviceNavigationPolicy.navigationTab(
      node.className, node.extras.getCharSequence("AccessibilityNodeInfo.roleDescription")
    )
    if ((node.isCheckable && !isTab) || node.isEditable || inWebContent(entry)) return false
    // Refuse rows which toggle a child switch or wrap a sensitive control.
    return entries.none { other ->
      val n = other.node
      n.isVisibleToUser && isWithin(other, entry) &&
        ((n.isCheckable && (other !== entry || !isTab)) || n.isEditable || DeviceNavigationPolicy.restrictedLabel(n.text) ||
          DeviceNavigationPolicy.restrictedLabel(n.contentDescription) ||
          DeviceNavigationPolicy.genericCommit(n.text?.toString().orEmpty()) ||
          DeviceNavigationPolicy.genericCommit(n.contentDescription?.toString().orEmpty()))
    }
  }

  @Suppress("DEPRECATION")
  private fun freshAncestor(label: Node, target: Node): Boolean {
    if (label == target) return true
    var current = label.parent
    var depth = 0
    try {
      while (current != null && depth++ < 5) {
        val ancestor = current
        if (!eligible(ancestor) || ancestor.isScrollable || ancestor.isEditable) return false
        if (ancestor == target) return true
        if (ancestor.isClickable) return false
        current = ancestor.parent
        ancestor.recycle()
      }
      return false
    } finally { current?.recycle() }
  }

  private fun isToolbarTitle(entry: Entry): Boolean {
    if (entry.node.isClickable || entry.node.isEditable) return false
    var current = entry.parent
    while (current != null && entry.depth - current.depth <= 3) {
      if (current.node.isClickable || current.node.isScrollable) return false
      val id = localId(current.node)
      if (id in toolbarIds || current.node.className?.toString()?.endsWith("Toolbar") == true) return true
      current = current.parent
    }
    return false
  }

  private fun insideClickableRow(entry: Entry): Boolean {
    var current = entry.parent
    while (current != null && !current.node.isScrollable) {
      if (current.node.isClickable) return true
      current = current.parent
    }
    return false
  }

  private fun isWithin(child: Entry, ancestor: Entry): Boolean {
    var current: Entry? = child
    while (current != null && current.depth >= ancestor.depth) {
      if (current === ancestor) return true
      current = current.parent
    }
    return false
  }

  private fun inWebContent(entry: Entry): Boolean {
    var current: Entry? = entry
    while (current != null) {
      if (current.node.className?.toString()?.endsWith("WebView") == true) return true
      current = current.parent
    }
    return false
  }

  private fun labelMatches(node: Node, label: String): Boolean {
    val name = DeviceNavigationPolicy.normalized(label)
    return name == DeviceNavigationPolicy.normalized(node.text) ||
      name == DeviceNavigationPolicy.normalized(node.contentDescription)
  }

  private fun isSearch(node: Node, browse: Boolean = false): Boolean {
    if (!eligible(node) || !node.isEditable || node.isPassword || !has(node, Node.ACTION_SET_TEXT)) return false
    val inputClass = node.inputType and InputType.TYPE_MASK_CLASS
    if (inputClass != InputType.TYPE_NULL && inputClass != InputType.TYPE_CLASS_TEXT) return false
    val variation = node.inputType and InputType.TYPE_MASK_VARIATION
    if (variation !in setOf(InputType.TYPE_TEXT_VARIATION_NORMAL, InputType.TYPE_TEXT_VARIATION_FILTER) &&
      !(browse && variation == InputType.TYPE_TEXT_VARIATION_WEB_EDIT_TEXT)) return false
    val id = localId(node)
    val hint = if (Build.VERSION.SDK_INT >= 26) node.hintText else null
    return !DeviceNavigationPolicy.restrictedLabel(hint) &&
      !DeviceNavigationPolicy.restrictedLabel(node.contentDescription) &&
      (DeviceNavigationPolicy.searchResource(id) || browse && id in setOf("search_bar_input", "searchEditText") || DeviceNavigationPolicy.searchHint(hint) ||
        DeviceNavigationPolicy.searchHint(node.contentDescription))
  }

  private fun eligible(node: Node): Boolean {
    if (node.packageName?.toString() != pkg || node.windowId != root.windowId || !node.isEnabled || !node.isVisibleToUser) return false
    val bounds = Rect().also { node.getBoundsInScreen(it) }
    return !bounds.isEmpty && Rect.intersects(bounds, frame)
  }

  private fun localId(node: Node) = node.viewIdResourceName.orEmpty().substringAfterLast('/')
  private fun has(node: Node, action: Int) = node.actionList.any { it.id == action }
  private fun scrollAction(node: Node, step: NavigationStep): Int? {
    if (!node.isScrollable || node.isEditable || node.rangeInfo != null || node.isCheckable ||
      !DeviceNavigationPolicy.contentList(node.className, node.collectionInfo != null)) return null
    val up = step.value == "up"
    val direction = if (up) Node.AccessibilityAction.ACTION_SCROLL_UP.id else Node.AccessibilityAction.ACTION_SCROLL_DOWN.id
    if (has(node, direction)) return direction
    if (!DeviceNavigationPolicy.knownVerticalList(node.className) ||
      has(node, Node.AccessibilityAction.ACTION_SCROLL_LEFT.id) || has(node, Node.AccessibilityAction.ACTION_SCROLL_RIGHT.id)) return null
    val legacy = if (up) Node.ACTION_SCROLL_BACKWARD else Node.ACTION_SCROLL_FORWARD
    return legacy.takeIf { has(node, it) }
  }

  private fun <T> unique(items: List<T>, missing: String, ambiguous: String): T {
    if (items.size != 1) throw ManualStep(if (items.isEmpty()) missing else ambiguous)
    return items[0]
  }

  @Suppress("DEPRECATION")
  override fun close() {
    entries.forEach { it.node.recycle() }
    entries.clear()
  }

  companion object {
    private val wrapperClasses = setOf("View","TextView","FrameLayout","LinearLayout","RelativeLayout","ConstraintLayout")
    private val buttonClasses = setOf("Button", "ImageButton", "MaterialButton", "FloatingActionButton")
    private val calculatorDisplays = setOf("formula", "result", "result_final", "result_preview", "display", "display_result", "display_formula")
    private val calculatorSymbols = mapOf("op_add" to "+", "op_sub" to "−", "op_mul" to "×", "op_div" to "÷",
      "eq" to "=", "op_eq" to "=", "dec_point" to ".", "dec" to ".", "del" to "退格", "clr" to "清除",
      "clear" to "清除", "op_multiply" to "×", "op_divide" to "÷", "op_subtract" to "−")
    private val navContainers = setOf("TabLayout", "TabWidget", "BottomNavigationView", "NavigationBarMenuView", "BottomNavigationMenuView", "NavigationRailView")
    private val stopwatchTabs = setOf("Stopwatch", "秒表")
    private val stopwatchLayoutIds = setOf("stopwatch_time_text", "stopwatch_time_wrapper", "stopwatch_circle")
    private val stopwatchPrimaryLabels = setOf("Start", "Pause", "Resume")
    private val toolbarIds = setOf("toolbar", "action_bar", "collapsing_toolbar")
    private val titleIds = setOf("action_bar_title", "toolbar_title", "screen_title", "collapsing_toolbar_title")
    private fun isPasswordType(type: Int): Boolean {
      val variation = type and InputType.TYPE_MASK_VARIATION
      return when (type and InputType.TYPE_MASK_CLASS) {
        InputType.TYPE_CLASS_TEXT -> variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
          variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
        InputType.TYPE_CLASS_NUMBER -> variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD
        else -> false
      }
    }
  }
}
