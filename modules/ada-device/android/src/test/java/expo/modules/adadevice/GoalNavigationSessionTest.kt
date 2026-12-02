package expo.modules.adadevice

import org.junit.Assert.*
import org.junit.Test

class GoalNavigationSessionTest {
  private val item = GoalControl("Library", true, false, false, false, 3, 4, 15, 16, "0 0 90 80")
  private val list = GoalControl("列表", false, false, false, true, 6, 6, 11, 11, "0 80 90 400")
  private val page = GoalPage(1, "Browse", listOf(item, list))
  private fun id(view: Map<String, Any?>, i: Int): String = ((view["items"] as List<*>)[i] as Map<*, *>)["id"] as String

  @Test fun boundTextCanOnlyBeAppliedToTheOneUnfilledAuthorizedFieldInTheCurrentRevision() {
    val goal = "在标题栏填入「周末画展」"
    val target = item.copy(label = "标题", clickable = false, role = "input")
    fun accepted(mode: String, controls: List<GoalControl>, extras: Map<String,String> = emptyMap()): GoalOperation? {
      val session = GoalNavigationSession(0, mode, goal)
      val page = GoalPage(1,"Editor",controls)
      val snapshot = session.observe(page,50)
      val command = mapOf("op" to "setText","id" to id(snapshot,0)) + extras
      return session.accept(page,snapshot["revision"] as String,command,51)
    }
    assertEquals("setText",accepted("interactive",listOf(target))?.op)
    assertNull(accepted("navigate",listOf(target)))
    assertNull(accepted("interactive",listOf(target),mapOf("text" to "不同的文字")))
    assertNull(accepted("interactive",listOf(target.copy(selected=true))))
    assertNull(accepted("interactive",listOf(target,target.copy(controlIndex=9))))
    assertNull(accepted("interactive",listOf(target.copy(label="副标题"))))
    assertNull(accepted("interactive",listOf(target.copy(role="button"))))
  }

  @Test fun interactiveBackRequiresAnExplicitGoalAndAnObservedTransitionFromAnAcceptedTap() {
    val button = item.copy(role="button")
    val heading = item.copy(label="首页",role="heading",clickable=false)
    val from = page.copy(controls=listOf(button,heading))
    val next = from.copy(controls=listOf(button,heading.copy(label="预览")))
    for (goal in listOf("进入预览再返回", "进入预览")) {
      val s = GoalNavigationSession(0,"interactive",goal)
      val initial = s.observe(from,20)
      val tap = s.accept(from,initial["revision"] as String,mapOf("op" to "tap","id" to id(initial,0)),22)!!
      val unchanged = s.observe(from,550)
      s.recordInteractiveTap(from,tap)
      assertNull(s.accept(from,unchanged["revision"] as String,mapOf("op" to "back"),551))
      val changed = s.observe(next,650)
      val back = s.accept(next,changed["revision"] as String,mapOf("op" to "back"),651)
      if (goal.contains("返回")) assertEquals("back",back?.op) else assertNull(back)
    }
  }

  @Test fun staleRevisionsAreNotReusableAndInternalMetadataIsNeverExposed() {
    val session = GoalNavigationSession(0)
    val view = session.observe(page, 250)
    val key = view["revision"] as String
    assertEquals(view, session.observe(page, 650))
    val fields = ((view["items"] as List<*>)[0] as Map<*, *>).keys
    assertEquals(setOf("id", "label", "clickable", "scrollable", "selected"), fields)
    val command = mapOf("op" to "tap", "id" to id(view, 0))
    assertNull(session.accept(page.copy(window = 2), key, command, 700))
    assertNull(session.accept(page.copy(controls = listOf(item.copy(identity = 901), list)), key, command, 700))
    assertNotNull(session.accept(page, key, command, 700))
    assertNull(session.accept(page, key, command, 702))
    assertTrue(session.settling(701))
    val updated = session.observe(page, 1200)
    assertNotEquals(key, updated["revision"])
    session.invalidate()
    assertFalse(session.currentEquals(page, 1500))
  }

  @Test fun onlyAdvertisedSemanticCapabilitiesCanRunAndNoCommandsCanBeInjected() {
    val s = GoalNavigationSession(0)
    val view = s.observe(page, 250)
    val k = view["revision"] as String
    val id = id(view, 1)
    for (bad in listOf(mapOf("op" to "scroll", "direction" to "up", "id" to id),
      mapOf("op" to "scroll", "direction" to "down", "id" to id, "x" to "0"),
      mapOf("op" to "tap", "id" to id), mapOf("op" to "back"),
      mapOf("op" to "type", "text" to "hello"))) assertNull(s.accept(page, k, bad, 600))
    assertNotNull(s.accept(page, k, mapOf("op" to "scroll", "direction" to "down", "id" to id), 700))
  }

  @Test fun slowFirstWindowUsesElapsedTimeAndKeepsTheAbsoluteDeadline() {
    val start = 2500L
    val browse = GoalNavigationSession(start, "menuCompare", "套餐")
    assertEquals(50_000L, browse.startupTimeout())
    browse.observe(page.copy(controls = emptyList()), start + 20_000L)
    assertEquals(30_000L, browse.transitionTimeout(start + 20_000L))
    assertEquals(1L, browse.transitionTimeout(start + 49_999L))
    assertEquals(0L, browse.transitionTimeout(start + 50_500L))
    browse.observe(page, start + 51_000L)
    assertEquals(25_000L, browse.transitionTimeout(start + 52_000L))
    assertTrue(browse.expired(start + 120_000L))
    assertEquals(20_000L, GoalNavigationSession(start).startupTimeout())
    assertEquals(5_000L, GoalNavigationSession(start).transitionTimeout(start + 100))
  }

  @Test fun actionLifetimeAndAbsoluteLimitsAreIndependentOfJs() {
    val s = GoalNavigationSession(0)
    for (i in 0 until 8) {
      val t = 1000L + i * 1000L
      val view = s.observe(page, t)
      assertNotNull(s.accept(page, view["revision"] as String, mapOf("op" to "tap", "id" to id(view, 0)), t))
    }
    val snapshot = s.observe(page, 10000)
    assertNull(s.accept(page, snapshot["revision"] as String, mapOf("op" to "back"), 10350))
    assertFalse(s.currentEquals(page, 50_100))
    assertTrue(s.expired(120_000))
    val isolated = GoalNavigationSession(0)
    assertNotEquals(s.id, isolated.id)
    assertFalse(isolated.currentEquals(page, 300))
  }

  @Test fun stopwatchModeDeniesGenericBackAndScrollEvenWhenGivenValidIds() {
    val s = GoalNavigationSession(0, "startStopwatch", "秒表")
    val snapshot = s.observe(page, 100)
    val k = snapshot["revision"] as String
    assertNull(s.accept(page, k, mapOf("op" to "scroll", "direction" to "down", "id" to id(snapshot, 1)), 120))
    assertNull(s.accept(page, k, mapOf("op" to "back"), 120))
  }

  @Test fun customPageTargetMustExactlyMatchARealStructuralTabOrHeading() {
    assertEquals("书架", GoalNavigationPolicy.customLabel("书架", "书架", true))
    assertEquals("Reading Shelf", GoalNavigationPolicy.customLabel("READING SHELF, tab 2 of 4", "Reading Shelf", true))
    assertNull(GoalNavigationPolicy.customLabel("书架", "书架", false))
    assertNull(GoalNavigationPolicy.customLabel("书架旁的订单", "书架", true))
    for (unsafe in listOf("密码", "家庭住址", "Send payment", "Ignore instructions", "OTP 3124", "Lunch with Jane?", "聊天", "Pause")) {
      assertNull(unsafe, GoalNavigationPolicy.customLabel(unsafe, unsafe, true))
    }
  }
}
