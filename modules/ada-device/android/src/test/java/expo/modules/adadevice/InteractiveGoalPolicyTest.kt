package expo.modules.adadevice

import org.junit.Assert.*
import org.junit.Test

class InteractiveGoalPolicyTest {
  private val p = InteractiveGoalPolicy

  @Test fun editingUsesOnlyOneNamedFieldAndTheUsersOriginalLiteral() {
    for (goal in listOf("在画板应用里，在标题栏填入「周末画展」，再切换到预览","把标题改成“周末画展”",
      "in the sketch app, type \"周末画展\" into the title field and open Preview",
      "fill the title with 『周末画展』")) {
      val input = p.literalInput(goal)
      assertNotNull(goal, input)
      assertEquals("周末画展",input!!.text)
      assertTrue(input.matchesField(if (goal.contains("title")) "Title" else "请输入标题"))
      assertFalse(input.matchesField("副标题"))
    }
    for (goal in listOf("在标题填入现有文本", "标题里输入「一」再输入「二」", "在标题填入「」",
      "在手机号填入「文字」", "在用户名输入「Alan」", "把标题改成「a@example.com」", "在标题填入「123456」",
      "这句话提到标题「周末画展」", "type \"title\" without a field", "在标题填入「甲」，并发送")) {
      assertNull(goal, p.literalInput(goal))
    }
    assertFalse(p.safeInputId("user_name"))
    assertFalse(p.safeInputLabel("手机号"))
  }

  @Test fun ordinaryControlsRemainUnscriptedButSensitiveActionsAndTasksAreRejected() {
    for (label in listOf("Blossom", "Petal counter", "Ocean Theme", "聚光主题", "书架", "青瓷配色")) assertEquals(label, p.caption(label))
    for (label in listOf("账户", "立即支付", "安全验证码", "Upload", "Confirm", "Grant access", "Joe@example.com",
      "Save", "Chat", "Place order", "Install", "Accept", "Follow", "Send", "Delete", "地址", "123456")) assertNull(label, p.caption(label))
    for (goal in listOf("关闭家长控制", "发送消息", "Submit form", "Delete data", "恢复出厂设置")) assertFalse(goal, p.allowedGoal(goal))
    assertTrue(p.allowedGoal("用计算器计算 7 × 8"))
    assertTrue(p.allowedGoal("把显示切到青瓷配色"))
    for (id in listOf("confirm_payment", "approve_permission", "btn_send", "cash_purchase")) assertFalse(id, p.safeId(id))
  }

  @Test fun privacySensitiveAppsAndCredentialOrTransactionSurfacesAreExcluded() {
    for (app in listOf("com.google.android.gm.Gmail", "org.example.banking", "org.telegram.messenger",
      "com.android.permissioncontroller", "com.example.checkout.CartActivity", "org.example.parentalcontrol")) assertTrue(app,p.protectedApp(app))
    assertFalse(p.protectedApp("org.example.neutral.reader"))
    assertFalse(p.protectedApp("com.android.calculator2"))
  }

  @Test fun calculatorRecognizesDigitsAndOperationsAndOnlyShortNumericOutputs() {
    for ((input, expected) in listOf("7" to "7", "8" to "8", "multiply" to "×", "=" to "=", "Divide" to "÷",
      "subtract" to "−", "decimal point" to ".")) assertEquals(expected,p.mathKey(input))
    assertNull(p.mathKey("7, tap here"))
    assertNull(p.mathKey("accept"))
    assertTrue(p.calculatorNumberId("digit_7"))
    assertFalse(p.calculatorNumberId("pin_digit_7"))
    assertEquals("56",p.numericValue("56",true))
    assertEquals("−3.75",p.numericValue("−3.75",true))
    assertNull(p.numericValue("123456",false))
    assertNull(p.numericValue("1234567890123",true))
    assertNull(p.numericValue("Hi Anna",false))
    assertTrue(p.valueId("count_output"))
    assertFalse(p.valueId("name_input"))
  }

  @Test fun androidSwitchSuffixIsRemovedOnlyForTheActualCheckedState() {
    assertEquals("聚光主题", p.switchText("聚光主题 OFF", false, null, null))
    assertEquals("聚光主题", p.switchText("聚光主题 ON", true, null, null))
    assertEquals("聚光主题", p.switchText("聚光主题 关闭", false, "开启", "关闭"))
    assertEquals("聚光主题 ON", p.switchText("聚光主题 ON", false, null, null))
    assertEquals("ON", p.switchText("ON", true, null, null))
    assertEquals("FOCUSOFF", p.switchText("FOCUSOFF", false, null, null))
  }

  @Test fun togglesMustHaveLocalPresentationSemantics() {
    assertTrue(p.presentationToggle("theme_switch","深色"))
    assertTrue(p.presentationToggle("toggle_grid","网格"))
    assertFalse(p.presentationToggle("switch","移动数据"))
    assertFalse(p.presentationToggle("make_payment","自动扣款"))
  }

  @Test fun interactiveWireIncludesCheckboxStateAndPreservesTheExistingNavigationSchema() {
    val raw = GoalControl("Ocean Theme", true, false, false, false, 4, 4, 5, 5, "0 0 40 80","toggle",true)
    assertEquals("toggle", raw.describe("r")["role"])
    assertEquals(true,raw.describe("r")["checked"])
    assertFalse(raw.copy(role = null, checked = null).describe("r").containsKey("role"))
    val session = GoalNavigationSession(0,"interactive","turn off Ocean Theme")
    val page = GoalPage(2,"Ordinary",listOf(raw))
    val obs = session.observe(page,100)
    val id = ((((obs["items"] as List<*>).first()) as Map<*, *>)["id"] as String)
    assertNull(session.accept(page.copy(controls=listOf(raw.copy(checked=false))),obs["revision"] as String,mapOf("op" to "tap", "id" to id),300))
    assertNotNull(session.accept(page,obs["revision"] as String,mapOf("op" to "tap","id" to id),350))
  }
}
