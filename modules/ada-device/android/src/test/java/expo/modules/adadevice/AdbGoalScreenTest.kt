package expo.modules.adadevice

import org.junit.Assert.*
import org.junit.Test

class AdbGoalScreenTest {
  private val pkg = "org.example.gallery"
  private val hdr = "Window #0 Window{2222 u0 $pkg/$pkg.Main}:"
  private val window = """
      mDreamingLockscreen=false
      $hdr
        mDisplayId=0 stackId=1
        mOwnerUid=10100 mShowToOwnerOnly=true package=$pkg appop=NONE
        mAttrs={(0,0)(fillxfill) ty=BASE_APPLICATION
          fl=HARDWARE_ACCELERATED}
        mHasSurface=true isReadyForDisplay()=true
        isVisible=true
      mCurrentFocus=Window{2222 u0 $pkg/$pkg.Main}
  """.trimIndent()
  private fun element(id:String, widget:String,text:String="", flags:String="",bounds:String="[10,100][330,160]",
    children:String="") = """<node package="$pkg" resource-id="$pkg:id/$id" class="android.widget.$widget" enabled="true" password="false" bounds="$bounds" text="$text" $flags>$children</node>"""
  private fun page(vararg items:String) = """<?xml version="1.0"?><hierarchy rotation="0">""" +
    element("screen","FrameLayout",bounds="[0,0][360,640]",children=items.joinToString("")) + "</hierarchy>\nUI hierarchy dumped to: /proc/self/fd/1"
  private val grid = element("grid","Switch","网格 OFF","checkable=\"true\" checked=\"false\" clickable=\"true\"")
  private val edit = element("draft_title","EditText","private project name","content-desc=\"标题\" clickable=\"true\"",bounds="[10,10][330,75]")
  private val heading = element("page_heading","TextView","预览",bounds="[10,220][330,260]")
  private val preview = element("open_preview","Button","预览","clickable=\"true\"",bounds="[10,220][330,280]")
  private val scroll = element("list","ScrollView",flags="scrollable=\"true\"",bounds="[10,280][330,580]")
  private open inner class Device(var xml:String) : AdbUiCommands {
    var focused = window
    var ticks = 100L
    var hits = mutableListOf<String>()
    var reads = 0
    val dumps = java.util.ArrayDeque<String>()
    override fun window() = focused
    override fun hierarchy():String {reads++;return dumps.pollFirst() ?: xml}
    override fun tap(x:Int,y:Int):Boolean {hits.add("tap $x $y");return true}
    override fun swipe(x1:Int,y1:Int,x2:Int,y2:Int):Boolean {hits.add("swipe $x1 $y1 $x2 $y2");return true}
    fun make(mode:String="interactive",goal:String="在画册里开启网格")=AdbGoalScreen(pkg,mode,goal,this,now={ticks})
  }
  @Suppress("UNCHECKED_CAST")
  private fun Map<String,Any?>.items() = get("items") as List<Map<String,Any?>>

  @Test fun coldLaunchCoverAndUndrawnTargetWaitWithoutReadingOrTouching() {
    val d = Device(page(grid))
    val goal = d.make()
    val starting = """
      Window #0 Window{f0658a3 u0 Splash Screen $pkg}:
        mDisplayId=0 stackId=1
        mOwnerUid=1000 mShowToOwnerOnly=true package=$pkg appop=NONE
        mAttrs={(0,0)(fillxfill) ty=APPLICATION_STARTING
          fl=NOT_TOUCHABLE HARDWARE_ACCELERATED}
        mHasSurface=true isReadyForDisplay()=true
        isOnScreen=true
        isVisible=true
    """.trimIndent()
    val undrawn = window.replace("mHasSurface=true","mHasSurface=false").replace("isVisible=true","isVisible=false")
    for (w in listOf(undrawn.replace(hdr,starting+"\n"+hdr),undrawn)) {
      d.focused = w
      assertEquals("waiting",goal.observe()["state"])
      assertFalse(goal.apply("stale",mapOf("op" to "tap","id" to "x")))
      assertFalse(goal.canFinish())
      assertEquals(0,d.reads)
      assertTrue(d.hits.isEmpty())
    }
    d.focused = window
    val ready = goal.observe()
    assertEquals("网格",ready.items().single()["label"])
    d.focused = window.replace(hdr,starting+"\n"+hdr)
    assertFalse(goal.apply(ready["revision"].toString(),mapOf("op" to "tap","id" to ready.items().single()["id"].toString())))
    assertEquals("stopped",goal.observe()["state"])
    assertEquals(1,d.reads)
    assertTrue(d.hits.isEmpty())
  }

  @Test fun persistentStartupOverlayStopsWithItsCauseAndNeverReadsTheCoveredWindow() {
    val d = Device(page(grid))
    val goal = d.make()
    d.focused = window.replace(hdr,"Window #0 Window{333 u0 overlay.app/.Alert}:\n mDisplayId=0\n mHasSurface=true\n isVisible=true\n"+hdr)
    assertEquals("waiting",goal.observe()["state"])
    d.ticks += 15_000
    val stopped = goal.observe()
    assertEquals("stopped",stopped["state"])
    assertEquals("目标应用上方还有其他窗口，请收起后继续。",stopped["message"])
    assertEquals(0,d.reads)
    assertTrue(d.hits.isEmpty())
  }

  @Test fun publicToggleIsScopedConfirmedAndSingleUse() {
    val d=Device(page(grid,edit))
    val goal=d.make()
    val snapshot=goal.observe()
    val control=snapshot.items().single()
    assertEquals("toggle",control["role"])
    assertEquals("网格",control["label"])
    assertEquals(false,control["checked"])
    assertFalse(snapshot.toString().contains("project name"))
    val cmd=mapOf("op" to "tap","id" to control["id"].toString())
    assertTrue(goal.apply(snapshot["revision"].toString(),cmd))
    assertFalse(goal.apply(snapshot["revision"].toString(),cmd))
    assertEquals(listOf("tap 170 130"),d.hits)
    d.ticks+=500
    d.xml=page(grid.replace("checked=\"false\"","checked=\"true\"").replace(" OFF"," ON"),edit)
    assertEquals(true,goal.observe().items().single()["checked"])
    assertTrue(goal.canFinish())
    d.focused=d.focused.replace("$pkg/$pkg.Main","other.app/.Main")
    assertFalse(goal.canFinish())
    assertEquals("stopped",goal.observe()["state"])
  }

  @Test fun temporaryNullRootInvalidatesHandlesAndReadbackNeverRepeatsTheTap() {
    val d = Device(page(grid))
    val goal = d.make()
    val nullRoot = "ERROR: null root node returned by UiTestAutomationBridge.\n"
    val first = goal.observe()
    fun command(snapshot:Map<String,Any?>) = mapOf("op" to "tap","id" to snapshot.items().single()["id"].toString())
    d.dumps.add(nullRoot)
    assertFalse(goal.apply(first["revision"].toString(),command(first)))
    assertFalse(goal.apply(first["revision"].toString(),command(first)))
    val ready = goal.observe()
    assertNotEquals(first["revision"],ready["revision"])
    assertTrue(goal.apply(ready["revision"].toString(),command(ready)))
    d.ticks += 500
    d.dumps.add(nullRoot)
    d.dumps.add(page(grid).substringBefore("</hierarchy>"))
    repeat(2) {
      assertEquals("waiting",goal.observe()["state"])
      assertFalse(goal.canFinish())
      assertFalse(goal.apply(ready["revision"].toString(),command(ready)))
    }
    d.xml = page(grid.replace("checked=\"false\"","checked=\"true\"").replace(" OFF"," ON"))
    assertEquals(true,goal.observe().items().single()["checked"])
    d.dumps.add("ERROR: could not get idle state.")
    val priorReads = d.reads
    assertTrue(goal.canFinish())
    assertEquals(priorReads+2,d.reads)
    assertEquals(listOf("tap 170 130"),d.hits)
  }

  @Test fun persistentMissingRootStopsAndMalformedOrChangedProofDoesNotPass() {
    val d = Device("")
    val goal = d.make()
    repeat(4) { assertEquals("waiting",goal.observe()["state"]) }
    assertEquals("stopped",goal.observe()["state"])
    for (xml in listOf("<!DOCTYPE hierarchy><hierarchy/>","unrecognized error",
      "<hierarchy><broken/></hierarchy>","<hierarchy><hierarchy>")) {
      d.xml = xml
      assertEquals("stopped",d.make().observe()["state"])
    }
    d.xml = page(grid)
    val changed = d.make()
    changed.observe()
    d.dumps.add("")
    d.xml = page(heading)
    assertFalse(changed.canFinish())
    assertTrue(d.hits.isEmpty())
  }

  @Test fun transientDumpProcessFailureUsesTheSameReadOnlyRecoveryAsMissingXml() {
    val d = object: Device(page(grid)) {
      var interrupt = true
      override fun hierarchy():String {
        if (interrupt) { interrupt = false; throw AdbHierarchyNotReady() }
        return super.hierarchy()
      }
    }
    val goal = d.make()
    assertEquals("waiting",goal.observe()["state"])
    assertFalse(goal.canFinish())
    assertEquals(false,goal.observe().items().single()["checked"])
    d.interrupt = true
    assertTrue(goal.canFinish())
    assertTrue(d.hits.isEmpty())
  }

  @Test fun changedBoundsOverlayNewForegroundExpiryAndCancellationPreventEveryInput() {
    for (mutation in listOf<(Device,AdbGoalScreen)->Unit>(
      {d,_->d.xml=page(grid.replace("[10,100]", "[100,100]"))},
      {d,_->d.focused=d.focused.replace(hdr,"Window #0 Window{333 u0 overlay.app/.Alert}:\n mDisplayId=0\n mHasSurface=true\n isVisible=true\n"+hdr)},
      {d,_->d.focused=d.focused.replace("$pkg/$pkg.Main","other.app/.Main")},
      {d,_->d.ticks+=120001},
      {_,goal->goal.stop()})) {
      val d=Device(page(grid));val goal=d.make();val snap=goal.observe()
      val id=snap.items().single()["id"].toString()
      mutation(d,goal)
      assertFalse(goal.apply(snap["revision"].toString(),mapOf("op" to "tap","id" to id)))
      assertTrue(d.hits.isEmpty())
    }
  }

  @Test fun safeMenuCanNavigateAndScrollWithGroundedIdsOnly() {
    val d=Device(page(preview,scroll));val goal=d.make("navigate","预览")
    val snapshot=goal.observe()
    val rows=snapshot.items()
    val cmd=mapOf("op" to "scroll","id" to rows.single {it["scrollable"] == true}["id"].toString(),"direction" to "down")
    assertFalse(goal.apply(snapshot["revision"].toString(),cmd+("x" to "10")))
    assertTrue(goal.apply(snapshot["revision"].toString(),cmd))
    assertEquals(listOf("swipe 170 505 170 355"),d.hits)
    d.ticks+=500;d.xml=page(heading)
    assertEquals(false,goal.observe().items().single()["clickable"])
    assertTrue(goal.canFinish())
  }

  @Test fun credentialsSecureWindowsLockAndMixedPackageDontExposeTextOrAct() {
    val credential=element("password","EditText","secret value").replace("password=\"false\"","password=\"true\"")
    for ((xml,w) in listOf(page(credential) to window, page(grid.replace(pkg,"another.app")) to window,
      page(grid) to window.replace("mDreamingLockscreen=false","mDreamingLockscreen=true"),
      page(grid) to window.replace("fl=HARDWARE_ACCELERATED","fl=SECURE"),
      page(grid) to window.replace("fl=HARDWARE_ACCELERATED","fl=0x00002000"))) {
      val d=Device(xml);d.focused=w
      val snap=d.make().observe()
      assertEquals("stopped",snap["state"]);assertTrue(snap.items().isEmpty())
      assertFalse(snap.toString().contains("secret value"));assertTrue(d.hits.isEmpty())
    }
  }
  @Test fun ambiguousOverlappingControlsAndDuplicateLabelsAreNotTapTargets() {
    val d=Device(page(grid,element("delete","Button","删除","clickable=\"true\"")))
    assertTrue(d.make().observe().items().isEmpty())
    d.xml=page(grid,grid.replace("[10,100][330,160]","[10,300][330,360]"))
    assertTrue(d.make().observe().items().isEmpty())
  }

  @Test fun recognizesModernKeyguardDelegateAndRejectsSecondaryDisplay() {
    val modern = window.replace("mDreamingLockscreen=false","KeyguardServiceDelegate\n    showing=false\n    screenState=SCREEN_STATE_ON")
    assertEquals("$pkg.Main",AdbGoalWindow.read(modern,pkg)?.activity)
    for (w in listOf(modern.replace("showing=false","showing=true"),
      modern.replace("SCREEN_STATE_ON","SCREEN_STATE_OFF"),modern+"\nmTopFocusedDisplayId=1")) {
      val d=Device(page(grid));d.focused=w
      assertEquals("stopped", d.make().observe()["state"])
      assertEquals(0,d.reads)
    }
  }
}
