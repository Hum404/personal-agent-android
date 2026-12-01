package expo.modules.adadevice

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
  class ProtectedScreen : Exception()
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

  private fun isSearch(node: Node): Boolean {
    if (!eligible(node) || !node.isEditable || node.isPassword || !has(node, Node.ACTION_SET_TEXT)) return false
    val inputClass = node.inputType and InputType.TYPE_MASK_CLASS
    if (inputClass != InputType.TYPE_NULL && inputClass != InputType.TYPE_CLASS_TEXT) return false
    val variation = node.inputType and InputType.TYPE_MASK_VARIATION
    if (variation !in setOf(InputType.TYPE_TEXT_VARIATION_NORMAL, InputType.TYPE_TEXT_VARIATION_FILTER)) return false
    val id = localId(node)
    val hint = if (Build.VERSION.SDK_INT >= 26) node.hintText else null
    return !DeviceNavigationPolicy.restrictedLabel(hint) &&
      !DeviceNavigationPolicy.restrictedLabel(node.contentDescription) &&
      (DeviceNavigationPolicy.searchResource(id) || DeviceNavigationPolicy.searchHint(hint) ||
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
