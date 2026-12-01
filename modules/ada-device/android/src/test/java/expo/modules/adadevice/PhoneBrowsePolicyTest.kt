package expo.modules.adadevice

import org.junit.Assert.*
import org.junit.Test

class PhoneBrowsePolicyTest {
  private val root = BrowseNode(0, -1)
  private val query = "丽都假日"
  private val title = "丽都假日：周末街景"
  private fun video(nodes: List<BrowseNode>, state: BrowseState = BrowseState()) =
    PhoneBrowsePolicy.project("videoSearch", query, "BrowseActivity", listOf(root) + nodes, state)
  private fun menu(vararg nodes: BrowseNode) =
    PhoneBrowsePolicy.project("menuCompare", "套餐", "MenuActivity", listOf(root) + nodes, BrowseState())
  private val header = BrowseNode(1, 0, "search_bar", text = query)
  private val list = BrowseNode(2, 0, "result_container")
  private val recycler = BrowseNode(3, 2, "recycler_view", list = true)
  private fun row(id: Int, y: Int, text: String) = listOf(
    BrowseNode(id, 3, top = y, clickable = true),
    BrowseNode(id + 1, id, "title", text = text),
    BrowseNode(id + 2, id, "duration", text = "03:12"),
    BrowseNode(id + 3, id, "upuser", text = "周末影像"))
  private fun control(role: String, label: String) = GoalControl(label, true, false, false, false, 0, 0, 0, 0, "", role)

  @Test fun firstVideoUsesVisualOrderAndIgnoresAdsAndRecommendations() {
    val rows = listOf(header, list, recycler) + row(10, 300, "第二个片段") +
      row(20, 90, title) + row(30, 20, "赞助内容") + BrowseNode(34, 30, text = "广告")
    val items = video(rows)
    assertEquals(listOf("searchQuery", "videoResult"), items.map { it.role })
    assertEquals(listOf(query, title), items.map { it.label })
    assertEquals(20, items.last().node)
    assertFalse(items.any { it.label == "周末影像" })
    assertFalse(video(rows.map { if (it.index == 3) it.copy(up = true) else it }).any { it.role == "videoResult" })
    assertFalse(video(rows + BrowseNode(25, 20, "title", text = "第二个标题")).any { it.role == "videoResult" })
    assertFalse(video(rows.map { if (it.index == 2) it.copy(id = "recommend") else it }).any { it.role == "videoResult" })
  }

  @Test fun editorNeedsExactQueryAndASemanticSubmitBeforeChoosingResults() {
    val field = BrowseNode(1, 0, "search_input", editable = true, searchField = true)
    val submit = BrowseNode(2, 0, "search_submit", text = "搜索", clickable = true)
    val state = BrowseState()
    assertEquals("queryField", video(listOf(field, submit), state).single().role)
    state.acted(control("queryField", "搜索框"))
    val results = listOf(field.copy(text = query), list.copy(index = 5), recycler.copy(parent = 5), submit) + row(10, 10, title)
    assertEquals(listOf("queryField", "submitSearch"), video(results, state).map { it.role })
    assertTrue(video(results, state).first().selected)
    state.acted(control("submitSearch", "搜索"))
    assertEquals(title, video(results, state).single { it.role == "videoResult" }.label)
    val wrongQuery = results.map { if (it.searchField) it.copy(text = "别的关键词") else it }
    assertFalse(video(wrongQuery, state).any { it.role == "videoResult" })
    assertFalse(video(wrongQuery + BrowseNode(25, 0, text = "搜索结果："+query), state).any { it.role == "videoResult" })
    assertFalse(video(listOf(field.copy(text = query), submit.copy(text = "确认支付"))).any { it.role == "submitSearch" })
    assertFalse(video(listOf(field.copy(text = query), submit.copy(description = "发送消息"))).any { it.role == "submitSearch" })
    assertFalse(video(listOf(field.copy(text = query, imeDefault = true))).any { it.role == "submitSearch" })
  }

  @Test fun detailNeedsIndependentPlayerEvidenceAndAnActualMatchingTitleIncludingOnRetry() {
    val heading = BrowseNode(1, 0, "detail_title", text = title)
    val player = BrowseNode(2, 0, "video_container", widget = "VideoView")
    val state = BrowseState().apply { acted(control("videoResult", title)) }
    assertTrue(video(listOf(heading), state).isEmpty())
    assertTrue(video(listOf(heading.copy(text = "其他视频"), player), state).isEmpty())
    assertEquals(title, video(listOf(heading, player), state).single().label)
    assertEquals("videoDetail", video(listOf(heading, player)).single().role)
    assertTrue(video(listOf(heading.copy(parent = 5), BrowseNode(5, 0, "recommend_video_list"), player)).isEmpty())
    assertEquals("browseHint", video(listOf(heading, player, BrowseNode(3, 0, editable = true))).single().role)
  }

  @Test fun menuPairsWithinCardsAndSkipsMemberOrAmbiguousPrices() {
    val list = BrowseNode(1, 0, "menu_list", list = true, down = true)
    val rows = menu(list, BrowseNode(2, 1, "product_card"),
      BrowseNode(3, 2, "product_name", text = "轻享堡套餐"),
      BrowseNode(4, 2, "dish_price_group"), BrowseNode(5, 4, "symbol", text = "¥"),
      BrowseNode(6, 4, "price", text = "18.5"), BrowseNode(7, 2, "add_to_cart", text = "加购", clickable = true),
      BrowseNode(10, 1, "product_card"), BrowseNode(11, 10, text = "会员鸡肉套餐"),
      BrowseNode(12, 10, "core_comm_prime_price", text = "￥9.9"),
      BrowseNode(20, 1, "product_card"), BrowseNode(21, 20, text = "多人套餐组合"), BrowseNode(22, 20, text = "¥78"),
      BrowseNode(23, 20, text = "¥88"), BrowseNode(30, 1, text = "没有更多"),
      BrowseNode(31, 1, text = "¥1.0"))
    val offer = rows.single { it.role == "offer" }
    assertEquals("轻享堡套餐", offer.label)
    assertEquals(1850, offer.priceFen)
    assertFalse(rows.any { it.click })
    assertTrue(rows.any { it.role == "menuList" && it.down })
    assertTrue(rows.any { it.role == "menuEnd" })
    assertTrue(rows.any { it.role == "menuLimit" })
    assertFalse(menu(list, BrowseNode(4, 0, text = "请选择门店", heading = true)).single().click)
  }

  @Test fun realSplashActivityReportsLoadingOnlyWhileMenuOrDialogIsAbsent() {
    fun splashPage(vararg nodes: BrowseNode) = PhoneBrowsePolicy.project("menuCompare", "套餐", "com.yum.brandkfc.SplashAct",
      listOf(root) + nodes, BrowseState())
    assertEquals("browseLoading", splashPage().single().role)
    assertEquals("menuEntry", splashPage(BrowseNode(1, 0, text = "点餐", clickable = true)).single().role)
    assertEquals("browseHint", splashPage(BrowseNode(1, 0, text = "隐私政策"), BrowseNode(2, 0, text = "不同意，仅浏览", clickable = true),
      BrowseNode(3, 0, text = "同意", clickable = true)).single().role)
  }

  @Test fun modalAndNetworkBlockersReportTheObservedChoiceWithoutOfferingAnyAction() {
    val consent = menu(BrowseNode(1, 0, text = "服务协议和隐私条款"), BrowseNode(2, 0, text = "同意", clickable = true),
      BrowseNode(3, 0, text = "不同意", clickable = true), BrowseNode(4, 0, text = "点餐", clickable = true)).single()
    assertEquals("browseHint", consent.role)
    assertTrue(consent.label.contains("服务协议"))
    assertFalse(consent.click)
    val guest = menu(BrowseNode(1, 0, text = "请仔细阅读并充分理解《隐私政策》相关内容"), BrowseNode(2, 0, text = "同意", clickable = true),
      BrowseNode(3, 0, text = "不同意，仅浏览", clickable = true)).single()
    assertEquals("browseHint", guest.role)
    assertTrue(guest.label.contains("不同意，仅浏览"))
    assertFalse(guest.click)
    assertTrue(video(listOf(BrowseNode(1, 0, text = "青少年模式"), BrowseNode(2, 0, text = "我知道了"))).single().label.contains("青少年模式"))
    assertTrue(menu(BrowseNode(1, 0, text = "网络连接失败")).single().label.contains("加载错误"))
    val nodes = arrayOf(BrowseNode(1, 0, text = "开启定位权限，获取周边餐厅信息"), BrowseNode(2, 0, text = "去开启", clickable = true))
    assertEquals("browseHint", menu(*nodes).single().role)
    assertEquals("menuEntry", menu(*nodes, BrowseNode(3, 0, text = "点餐", clickable = true)).single().role)
    assertTrue(menu(BrowseNode(1, 0, "home_action", text = "首页", selected = true),
      BrowseNode(2, 0, "home_dine", text = "堂食", clickable = true)).single().click)
    assertTrue(menu(BrowseNode(1, 0, "home_action", text = "首页", selected = true),
      BrowseNode(2, 0, "home_coupon", text = "到店自取", clickable = true)).isEmpty())
  }

  @Test fun visitorHomeOnlyExposesTheClickablePickupEntry() {
    val items = menu(BrowseNode(1, 0, "home_visitor_layout"), BrowseNode(2, 1, "home_visitor_top"),
      BrowseNode(3, 2, "homev6_view_me_tv2", text = "欢迎您，请登录", clickable = true),
      BrowseNode(4, 1, "homev6_view_me_rt_17", clickable = true),
      BrowseNode(5, 4, "homev6_view_me_tv14", text = "外送到家"),
      BrowseNode(6, 1, "homev6_view_me_rt_18", clickable = true),
      BrowseNode(7, 6, "homev6_view_me_tv16", text = "门店自取"),
      BrowseNode(8, 1, "homev6_view_me_rt_19", clickable = true),
      BrowseNode(9, 8, "homev6_view_me_tv18", text = "点K咖啡"))
    assertEquals(BrowseItem("menuEntry", "门店自取", 6, 7, click = true), items.single())
    assertTrue(menu(BrowseNode(1, 0, text = "门店自取", clickable = true)).isEmpty())
  }

  @Test fun anOrphanPriceCannotBorrowItsNeighborsProductName() {
    val rows = menu(BrowseNode(1, 0, "menu_list", list = true), BrowseNode(2, 1, "rows"),
      BrowseNode(3, 2, "product_card"), BrowseNode(4, 3, "product_name", text = "鸡肉套餐"),
      BrowseNode(5, 2, "product_card"), BrowseNode(6, 5, "dish_price", text = "￥9.9"))
    assertFalse(rows.any { it.role == "offer" })
  }

  @Test fun navigationRejectsCheckoutWrappersAndNeverPublishesOtherFields() {
    assertTrue(menu(BrowseNode(1, 0, "menu", text = "点餐", clickable = true)).single().click)
    assertTrue(menu(BrowseNode(1, 0, "checkout", clickable = true), BrowseNode(2, 1, text = "点餐")).isEmpty())
    assertTrue(menu(BrowseNode(1, 0, "menu", clickable = true), BrowseNode(2, 1, text = "点餐"),
      BrowseNode(3, 1, text = "确认下单")).isEmpty())
    assertEquals("browseHint", menu(BrowseNode(1, 0, text = "我的订单", heading = true),
      BrowseNode(2, 0, text = "鸡腿套餐 ￥10")).single().role)
    assertEquals("browseHint", video(listOf(BrowseNode(1, 0, editable = true, text = "别人的信息"))).single().role)
    assertTrue(PhoneBrowsePolicy.validTarget("videoSearch", query))
    assertFalse(PhoneBrowsePolicy.validTarget("videoSearch", "13612345678"))
    assertFalse(PhoneBrowsePolicy.validTarget("menuCompare", "提交订单"))
  }
}
