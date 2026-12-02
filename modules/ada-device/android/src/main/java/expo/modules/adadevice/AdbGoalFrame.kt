package expo.modules.adadevice

import org.xml.sax.Attributes
import org.xml.sax.InputSource
import org.xml.sax.helpers.DefaultHandler
import java.io.StringReader
import javax.xml.parsers.SAXParserFactory

internal data class AdbArea(val left: Int, val top: Int, val right: Int, val bottom: Int) {
  val centerX get() = left + (right-left)/2
  val centerY get() = top + height/2
  val height get() = bottom-top
  val valid get() = left in 0..32767 && top in 0..32767 && right in (left+1)..32768 && bottom in (top+1)..32768
  fun contains(x: Int,y: Int) = x in left until right && y in top until bottom
  fun clip(b: AdbArea) = AdbArea(maxOf(left,b.left),maxOf(top,b.top),minOf(right,b.right),minOf(bottom,b.bottom))
  companion object {
    private val format = Regex("""\[(\d{1,5}),(\d{1,5})]\[(\d{1,5}),(\d{1,5})]""")
    fun parse(text: String) = format.matchEntire(text)?.destructured?.let { (l,t,r,b) ->
      AdbArea(l.toInt(),t.toInt(),r.toInt(),b.toInt()).takeIf { it.valid }
    }
  }
}

private data class AdbNode(
  val i: Int, val parent: Int, val resource: String, val widget: String, val text: String, val desc: String,
  val enabled: Boolean, val clickable: Boolean, val scroll: Boolean, val selected: Boolean, val checkable: Boolean,
  val checked: Boolean, val field: Boolean, val area: AdbArea?
) {
  val id get() = resource.substringAfterLast('/')
  val label get() = text.ifBlank { desc }
}

/** The XML exists only for this read, stays on this phone, and is never an argument to a model or an input command. */
internal class AdbGoalFrame(val window: AdbGoalWindow, val page: GoalPage, val hitAreas: Map<Int,AdbArea>) {
  companion object {
    private val statusId = Regex("""(?:^|_)(?:heading|toolbar|page_title|screen_title)(?:$|_)""")
    private val tabId = Regex("""(?:^|_)(?:tab|navigation_item|nav_item)(?:$|_)""")
    private val editId = Regex("""(?:^|_)(?:title|search|query|draft_name)(?:$|_)""")
    private val publicFields = setOf("标题","搜索","搜索框","查询","title","search","query")
    private val containerButton = setOf("Button","ImageButton","CheckedTextView","Switch","SwitchCompat","ToggleButton","RadioButton","CheckBox","TextView","View","LinearLayout","RelativeLayout","FrameLayout")
    private val temporaryDumpErrors = setOf("ERROR: null root node returned by UiTestAutomationBridge.", "ERROR: could not get idle state.")

    private fun parseNodes(raw: String, pkg: String): List<AdbNode> {
      val start = raw.indexOf("<hierarchy")
      val end = raw.lastIndexOf("</hierarchy>")
      if (raw.length > 1_200_000 || "<!" in raw || raw.indexOf("<hierarchy",start+1) != -1)
        throw AdbScreenFailure("ADB 未读到完整的可见界面，请检查前台页面。")
      val missing = raw.isBlank() || (start < 0 && '<' !in raw && raw.trimEnd().substringAfterLast('\n').trim() in temporaryDumpErrors)
      if (missing || start >= 0 && end < 0) throw AdbHierarchyNotReady()
      if (start < 0 || end < start)
        throw AdbScreenFailure("ADB 未读到完整的可见界面，请检查前台页面。")
      val nodes = ArrayList<AdbNode>()
      val stack = ArrayList<Int>()
      val parser = SAXParserFactory.newInstance().apply { isNamespaceAware = false; isValidating = false }.newSAXParser()
      parser.parse(InputSource(StringReader(raw.substring(start,end+12))),object: DefaultHandler() {
        override fun startElement(uri: String?, local: String?, tag: String, a: Attributes) {
          if (tag == "hierarchy") return
          if (tag != "node" || nodes.size >= 800 || stack.size >= 48) throw AdbScreenFailure("当前页面结构过于复杂，ADB 已停止读取。")
          fun get(name:String) = a.getValue(name).orEmpty()
          val resource = get("resource-id")
          val widget = get("class").substringAfterLast('.')
          if (get("package") != pkg || get("password") != "false" || DeviceNavigationPolicy.sensitiveField(resource) ||
            widget.contains("WebView",true) || widget.contains("SurfaceView",true)) throw AdbScreenFailure("当前窗口含其他应用、受保护字段或无法核实的内容。")
          val field = widget.endsWith("EditText") || widget.endsWith("TextInputEditText")
          val desc = get("content-desc").take(300)
          if (field && (InteractiveGoalPolicy.protectedText(desc) || !InteractiveGoalPolicy.safeId(resource.substringAfterLast('/')) ||
              !(DeviceNavigationPolicy.normalized(desc) in publicFields || editId.containsMatchIn(resource.substringAfterLast('/')))))
            throw AdbScreenFailure("当前页面含无法核实用途的输入框，请在应用中处理。")
          // ADB never exports or fills an editable field, even when a benign title/search field shares a page with a button.
          val text = if (field) "" else get("text").take(300)
          if (!field && (InteractiveGoalPolicy.protectedText(text) || InteractiveGoalPolicy.protectedText(desc)) &&
            (resource.endsWith("title",true) || resource.endsWith("heading",true) || resource.endsWith("toolbar",true) ||
              DeviceNavigationPolicy.genericCommit(text))) throw AdbScreenFailure("当前页面包含需要你处理的确认或个人信息。")
          val parent = stack.lastOrNull() ?: -1
          var area = AdbArea.parse(get("bounds"))
          if (area != null && parent >= 0) {
            area = nodes[parent].area?.let(area::clip)?.takeIf { it.valid }
          }
          nodes.add(AdbNode(nodes.size,parent,resource,widget,text,desc,get("enabled")=="true",get("clickable")=="true",
            get("scrollable")=="true",get("selected")=="true",get("checkable")=="true",get("checked")=="true",field,area))
          stack.add(nodes.lastIndex)
        }
        override fun endElement(uri:String?, local:String?, tag:String) {
          if (tag == "node") stack.removeAt(stack.lastIndex)
        }
      })
      return nodes
    }

    fun parse(raw:String, window:AdbGoalWindow, pkg:String, mode:String, target:String,
      staticLabel:(String,String)->Boolean): AdbGoalFrame {
      val nodes = parseNodes(raw,pkg)
      val content = nodes.singleOrNull { it.resource == "android:id/content" }?.area
      val chrome = nodes.filter { it.resource in setOf("android:id/statusBarBackground","android:id/navigationBarBackground") }.mapNotNull { it.area }
      val boxes = mutableMapOf<Int,AdbArea>()
      val controls = mutableListOf<GoalControl>()
      val normalizedGoal = DeviceNavigationPolicy.normalized(target)
      fun path(n:AdbNode) = generateSequence(n) { nodes.getOrNull(it.parent) }
      // A wrapper may name a single action, but must never hide a composed or more consequential child.
      val blockedWrappers = HashSet<Int>()
      for (child in nodes) if (child.field || child.clickable || child.checkable ||
          !InteractiveGoalPolicy.safeId(child.id) || InteractiveGoalPolicy.protectedText(child.label)) {
        path(child).drop(1).forEach { blockedWrappers.add(it.i) }
      }
      for (n in nodes) {
        if (n.area == null || !n.enabled || n.field || path(n).any { !it.enabled || it.field || !InteractiveGoalPolicy.safeId(it.id) }) continue
        val area = (content?.let(n.area::clip) ?: n.area).takeIf { it.valid } ?: continue
        if (chrome.any { it.clip(area).valid }) continue
        val tab = n.selected || path(n).take(3).any { tabId.containsMatchIn(it.id) || DeviceNavigationPolicy.navigationTab(it.widget,null) }
        val heading = statusId.containsMatchIn(n.id)
        val childAction = n.i in blockedWrappers
        val isScroll = n.scroll && DeviceNavigationPolicy.contentList(n.widget,false) && area.height >= 64
        val anchor = if (n.label.isBlank() && n.clickable && !childAction)
          nodes.filter { it.parent == n.i && it.enabled && !it.field && it.area != null && it.label.isNotBlank() }.singleOrNull() ?: n else n
        val caption = if (n.checkable && n.widget.endsWith("Switch")) InteractiveGoalPolicy.switchText(anchor.label,n.checked,"开启","关闭") else anchor.label
        if (!isScroll && anchor.desc.isNotBlank() && anchor.text.isNotBlank() && anchor.desc != anchor.text && anchor.desc != caption) continue
        val public = GoalNavigationPolicy.publicLabel(caption,false)
        val role: String?
        val label: String
        when {
          isScroll -> { role = if (mode=="navigate") null else "scroll"; label="列表" }
          mode=="navigate" -> {
            if (!(heading || tab || n.clickable) || n.checkable && !tab ||
              path(n).any { GoalNavigationPolicy.riskyId(it.id) } || n.clickable && childAction ||
              !n.clickable && path(n).drop(1).any { it.clickable }) continue
            label=public ?: GoalNavigationPolicy.customLabel(caption,target,tab || heading) ?: continue
            role=null
          }
          else -> {
            if (!n.clickable && path(n).drop(1).any { it.clickable }) continue
            if (n.clickable && (childAction || n.widget !in containerButton) || n.checkable &&
              !tab && !InteractiveGoalPolicy.presentationToggle(n.id,caption)) continue
            val output = !n.clickable && InteractiveGoalPolicy.valueId(n.id)
            if (!n.clickable && !output && !heading) continue
            val normalCaption = InteractiveGoalPolicy.caption(caption)
            val safe = normalCaption?.takeIf {
              val name = DeviceNavigationPolicy.normalized(it)
              public != null || name.length>=2 && normalizedGoal.contains(name) ||
                anchor.resource.startsWith("$pkg:id/") && staticLabel(anchor.id,it)
            }
            label = safe ?: (if (output) InteractiveGoalPolicy.numericValue(caption,false) else null) ?: continue
            role = when {
              n.checkable && !tab -> "toggle"
              tab && n.clickable -> "tab"
              n.clickable -> "button"
              output -> "value"
              else -> "heading"
            }
          }
        }
        val hasAction = n.clickable && !isScroll
        val hitArea = if (hasAction && anchor != n) anchor.area?.clip(area)?.takeIf { it.valid } ?: continue else area
        if (hasAction && (hitArea.right-hitArea.left<8 || hitArea.height<8)) continue
        // Another tappable branch occupying the same point makes an injected touch ambiguous.
        if (hasAction && nodes.any { other -> other.i != n.i && other.enabled && (other.clickable || other.field) &&
            other.area?.contains(hitArea.centerX,hitArea.centerY) == true &&
            path(n).none { it.i == other.i } && path(other).none { it.i == n.i } }) continue
        boxes[n.i]=hitArea
        controls.add(GoalControl(label,hasAction,tab && (n.selected || n.checked),isScroll,isScroll,
          n.i,anchor.i,n.resource.hashCode(),anchor.resource.hashCode(),hitArea.toString(),role,
          checked=if(role=="toggle") n.checked else null))
      }
      val unique = controls.groupBy { it.label to it.role }.values.mapNotNull { it.singleOrNull() }.take(38)
      return AdbGoalFrame(window,GoalPage(window.token.hashCode(),window.activity,unique),boxes)
    }
  }
}
