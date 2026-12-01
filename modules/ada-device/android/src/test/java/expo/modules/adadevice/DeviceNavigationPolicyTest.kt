package expo.modules.adadevice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceNavigationPolicyTest {
  private val policy = DeviceNavigationPolicy
  private fun parse(vararg items: Map<String, String>) = policy.parse(items.toList())

  @Test fun onlyDeclaredOperationsAndParametersAreAccepted() {
    val steps = parse(
      mapOf("op" to "tap", "label" to "  时钟  "), mapOf("op" to "searchText", "text" to " 爵士乐 "),
      mapOf("op" to "scroll", "direction" to "down"), mapOf("op" to "back")
    )
    assertEquals(listOf("点击「时钟」", "在搜索框填入「爵士乐」", "向下滚动", "返回上一页"), steps.map { it.display() })
    for (invalid in listOf(
      mapOf("op" to "tap", "x" to "10"), mapOf("op" to "tap", "label" to "闹钟", "extra" to "no"),
      mapOf("op" to "scroll", "direction" to "left"), mapOf("op" to "back", "label" to "返回"),
      mapOf("op" to "type", "text" to "hi"), mapOf("op" to "searchText", "enter" to "true", "text" to "jazz")
    )) assertThrows(IllegalArgumentException::class.java) { parse(invalid) }
  }

  @Test fun boundedSequencesAndVisibleText() {
    val back = mapOf("op" to "back")
    assertThrows(IllegalArgumentException::class.java) { parse() }
    assertEquals(8, policy.parse(List(8) { back }).size)
    assertThrows(IllegalArgumentException::class.java) { policy.parse(List(9) { back }) }
    for (text in listOf("", "   ", "\u0000test", "tes\u202Et", "abc\n", "x".repeat(121))) {
      assertThrows(IllegalArgumentException::class.java) { parse(mapOf("op" to "searchText", "text" to text)) }
    }
    assertEquals(120, parse(mapOf("op" to "searchText", "text" to "a".repeat(120))).single().value.length)
    assertThrows(IllegalArgumentException::class.java) { parse(mapOf("op" to "tap", "label" to "x".repeat(81))) }
  }

  @Test fun normalizesOnlyPunctuationWidthCaseAndSpacingForExactLabels() {
    assertEquals("wi-fi settings", policy.normalized("  ＷＩ－ＦＩ　 SETTINGS "))
    assertFalse(policy.normalized("Settings") == policy.normalized("Search settings"))
  }

  @Test fun protectsPrivilegeComponentsWithoutSubstringBlockingOrdinaryAppNames() {
    for (pkg in listOf("android", "com.google.android.permissioncontroller", "com.android.systemui",
      "com.android.packageinstaller", "com.google.android.apps.kids.familylink")) assertTrue(pkg, policy.blockedPackage(pkg))
    for (pkg in listOf("com.android.deskclock", "com.android.settings", "org.example.walletwatch",
      "org.music.installerguide", "com.example.mybank")) assertFalse(pkg, policy.blockedPackage(pkg))
  }

  @Test fun blocksSensitiveDestinationsAndCommitControls() {
    for (label in listOf("确认转账", "支付", "删除账户", "应用权限", "家长控制", "屏幕密码", "授权",
      "Password", "Passkey", "Send", "Grant permissions", "LOG IN", "Checkout", "Factory reset")) {
      assertThrows(label, IllegalArgumentException::class.java) { parse(mapOf("op" to "tap", "label" to label)) }
    }
    assertTrue(policy.genericCommit("  CONFIRM "))
    assertTrue(policy.protectedWindow("android.app.AlertDialog"))
    assertTrue(policy.protectedWindow("com.android.settings.Settings\$AccessibilitySettingsActivity"))
    assertFalse(policy.protectedWindow("com.example.music.BrowseActivity"))
    assertTrue(policy.sensitiveField("password_input"))
    assertTrue(policy.sensitiveField("credit_card_number"))
    assertTrue(policy.protectedTitle("Security & location", true))
    assertFalse(policy.protectedTitle("Main menu", true))
    assertFalse(policy.restrictedLabel("Music settings"))
  }

  @Test fun ordinarySettingsDestinationsAreNavigableWhileHighImpactAndUnknownRowsAreManual() {
    for (label in listOf("显示", "Wi-Fi", "Battery usage", "电池", "Storage", "存储空间")) {
      assertTrue(label, policy.permittedSettingsLabel(label))
    }
    for (label in listOf("Clear storage", "恢复出厂设置", "Accounts", "Private unknown setting")) {
      assertFalse(label, policy.permittedSettingsLabel(label))
    }
  }

  @Test fun editingRequiresARecognizedSearchHintOrResourceName() {
    for (name in listOf("search_src_text", "searchEditText", "app_search_box", "search_query")) {
      assertTrue(name, policy.searchResource(name))
    }
    for (name in listOf("query", "message", "research", "research_subject", "name", "search_results")) {
      assertFalse(name, policy.searchResource(name))
    }
    for (hint in listOf("Search music", "Find songs", "搜索", "查找文件")) assertTrue(hint, policy.searchHint(hint))
    for (hint in listOf("Research topic", "Your message", "姓名")) assertFalse(hint, policy.searchHint(hint))
  }

  @Test fun aGenericForwardActionMustNotMoveASliderOrHorizontalPager() {
    for (type in listOf("android.widget.ListView", "android.widget.ScrollView", "androidx.core.widget.NestedScrollView"))
      assertTrue(type, policy.knownVerticalList(type))
    assertTrue(policy.contentList("androidx.recyclerview.widget.RecyclerView", false))
    assertTrue(policy.contentList("android.view.View", true))
    assertFalse(policy.contentList("android.widget.NumberPicker", true))
    assertFalse(policy.contentList("android.widget.SeekBar", true))
    assertFalse(policy.contentList("android.view.View", false))
    for (type in listOf("android.widget.HorizontalScrollView", "android.widget.SeekBar", "androidx.viewpager2.widget.ViewPager2",
      "androidx.recyclerview.widget.RecyclerView")) assertFalse(type, policy.knownVerticalList(type))
  }

  @Test fun onlyRecognizedNavigationTabRolesOrClassesAreExceptionsToCheckableControlRule() {
    assertTrue(policy.navigationTab("android.app.ActionBar\$Tab", null))
    assertTrue(policy.navigationTab("com.google.android.material.navigation.NavigationBarItemView", null))
    assertTrue(policy.navigationTab("android.view.View", "选项卡"))
    assertFalse(policy.navigationTab("android.widget.Switch", null))
    assertFalse(policy.navigationTab("android.widget.CheckBox", null))
    assertFalse(policy.navigationTab("android.widget.RadioButton", "button"))
  }
}
