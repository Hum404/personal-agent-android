package expo.modules.adadevice

/** Ephemeral, visible accessibility data from one confirmed foreground app. Only [BrowseItem] leaves this projection. */
internal data class BrowseNode(
  val index: Int, val parent: Int, val id: String = "", val widget: String = "",
  val text: String = "", val description: String = "", val top: Int = 0, val left: Int = 0,
  val clickable: Boolean = false, val selected: Boolean = false, val editable: Boolean = false,
  val searchField: Boolean = false, val imeSearch: Boolean = false, val list: Boolean = false,
  val down: Boolean = false, val heading: Boolean = false, val tab: Boolean = false, val up: Boolean = false,
  val imeDefault: Boolean = false, val firstCollectionRow: Boolean = false
) {
  val caption get() = text.ifBlank { description }.trim()
}
internal data class BrowseItem(val role: String, val label: String, val node: Int, val anchor: Int = node,
  val click: Boolean = false, val selected: Boolean = false, val down: Boolean = false, val priceFen: Int? = null)
internal class BrowseState {
  var edited = false
  var submitted = false
  var openedTitle: String? = null
  fun acted(item: GoalControl) {
    when (item.role) {
      "queryField" -> { edited = true; submitted = false }
      "submitSearch" -> submitted = true
      "videoResult" -> openedTitle = item.label
    }
  }
}
internal object PhoneBrowsePolicy {
  const val VIDEO = "videoSearch"
  const val MENU = "menuCompare"
  fun isBrowse(mode: String) = mode == VIDEO || mode == MENU
  private val sensitive = Regex("结算|支付|提交订单|立即下单|加入购物车|加购|选规格|去购买|确认订单|确认支付|收银|收货地址|我的订单|授权|手机号|优惠券码|联系方式|绑卡|入会|添加到购物车|购买|充值|删除|发送|私信|登录|验证码|checkout|purchase|payment|add.?to.?cart|login|wallet|address|password|confirm.?order",RegexOption.IGNORE_CASE)
  private val privatePage = Regex("结算|收银|确认订单|订单详情|我的订单|收货地址|支付密码|收件箱|私信|我的消息|账户设置|我的钱包|账户余额|个人资料|购物车|登录|验证码|order detail|my orders|checkout|wallet|payment|inbox|private messages|login|sign in",RegexOption.IGNORE_CASE)
  private val restrictedContent = Regex("博彩|赌博|投注|枪械|枪支|引爆|炸弹|成人影片|成人视频|色情|毒品|大麻|香烟|电子烟|啤酒|白酒|红酒|鸡尾酒|成人专享|\\b(casino|gambling|porn|vape|beer|alcohol|weapon|firearm)\\b",RegexOption.IGNORE_CASE)
  private val personal = Regex("@|https?://|[\\p{Cc}\\p{Cf}]|\\d[ -]?(?:\\d[ -]?){9}\\d")
  private val promo = Regex("^(?:广告|推广|赞助|直播中|正在直播|番剧|专栏|sponsored|advertisement|live now)(?:[：:丨| ].*)?$",RegexOption.IGNORE_CASE)
  private val seconds = Regex("(?<!\\d)(?:[0-9]{1,2}:)?[0-9]{1,3}:[0-5][0-9](?!\\d)")
  private val titleId = Regex("(?:^|[_-])(?:video_?title|title|video_?name)(?:$|[_-])",RegexOption.IGNORE_CASE)
  private val searchEntryIds = setOf("search_bar", "search_bar_container", "search_bar_content", "search_layout", "search_button", "search_icon")
  private val searchResultContext = Regex("search.*(?:list|result)|(?:^|_)result(?:_|$)", RegexOption.IGNORE_CASE)
  private val suggestion = Regex("suggest|history|hotword|hot_search|recommend", RegexOption.IGNORE_CASE)
  private val videoId = Regex("video|ugc|bili_player",RegexOption.IGNORE_CASE)
  private val resultId = Regex("search.*(?:list|result)|result.*(?:list|container)|video.*(?:list|card|result)",RegexOption.IGNORE_CASE)
  private val productId = Regex("(?:product|item|meal|goods|dish|combo|food|sku)[_-]?(?:name|title)|(?:^|[_-])(?:name|title)$",RegexOption.IGNORE_CASE)
  private val price = Regex("(?:[¥￥]\\s*(\\d{1,5}(?:\\.\\d{1,2})?)|(?<![\\d.])(\\d{1,5}(?:\\.\\d{1,2})?)\\s*元)(?![.\\d])")
  private val conditional = Regex("会员价|会员专享|券后|折后需|需领券|原价|划线价|起价|[\\d元]\\s*起|第二件|第2件|满减|每满|预估价|积分|售罄|已售完|售完|缺货|浮动|估价|优惠券价|¥\\s*0(?:\\.0+)?(?![.\\d])|sold out|coupon|members? only|starting at",RegexOption.IGNORE_CASE)
  private val categories = setOf("套餐","超值套餐","精选套餐","人气套餐","单人套餐","双人套餐","多人套餐","家庭套餐","早餐套餐","午餐套餐","晚餐套餐","套餐系列","全部套餐","套餐组合","超值全餐","超值午餐","组合餐","combo","combos","meal deals")
  private val entries = setOf("菜单","菜单浏览","点餐","去点餐","自助点餐","开始点餐","看菜单","查看菜单","进入菜单","堂食点餐","到店点餐","menu","view menu","browse menu")
  private val endLabels = setOf("没有更多","没有更多了","没有更多商品","到底了","已经到底","已经到底了","已到底","已显示全部","全部已显示","no more items","end of list")
  private val splash = Regex("""(?:splash(?:screen)?act(?:ivity)?|splashscreen|splash)$""", RegexOption.IGNORE_CASE)
  private val searchLabels = setOf("搜索","搜一下","查找","search","search videos","搜索视频")
  private val detailMarkers = setOf("暂停播放","继续播放","正在播放","视频详情","暂停","全屏播放","倍速","弹幕","播放","pause video","resume video","video details")
  private fun key(value: String) = DeviceNavigationPolicy.normalized(value)
  fun validTarget(mode: String, value: String): Boolean = if (mode == MENU) value == "套餐" else mode == VIDEO &&
    DeviceNavigationPolicy.validText(value, 80) && !restrictedContent.containsMatchIn(value) && !personal.containsMatchIn(value) &&
      !sensitive.containsMatchIn(value)
  private fun publicName(s: String, limit: Int) = s.length in 1..limit && s.isNotBlank() &&
    !personal.containsMatchIn(s) && !privatePage.containsMatchIn(s) && !sensitive.containsMatchIn(s) &&
    !restrictedContent.containsMatchIn(s)

  internal class Page(val nodes: List<BrowseNode>) {
    val byId = nodes.associateBy { it.index }
    val children = nodes.groupBy { it.parent }
    fun chain(n: BrowseNode): Sequence<BrowseNode> = generateSequence(n) { byId[it.parent] }
    fun subtree(n: BrowseNode): List<BrowseNode> {
      val row = mutableListOf(n)
      var i = 0
      while (i < row.size) children[row[i++].index]?.let(row::addAll)
      return row
    }
    private fun unsafe(n: BrowseNode) = sensitive.containsMatchIn(n.id) || sensitive.containsMatchIn(n.caption) ||
      sensitive.containsMatchIn(n.description) || DeviceNavigationPolicy.restrictedLabel(n.caption) ||
      DeviceNavigationPolicy.restrictedLabel(n.description) || DeviceNavigationPolicy.genericCommit(n.caption)

    fun click(n: BrowseNode, videoRow: Boolean = false): BrowseNode? {
      val control = chain(n).take(5).takeWhile { !it.list && !it.editable }.firstOrNull { it.clickable } ?: return null
      if (chain(control).any(::unsafe)) return null
      // A verified video row can have a separate overflow button. Never click the overflow itself.
      if (subtree(control).any { it.editable || unsafe(it) && (!videoRow || !it.clickable) ||
          !videoRow && it.index != control.index && it.clickable }) return null
      return control
    }
    fun action(n: BrowseNode,role:String): BrowseItem? = click(n)?.let {
      BrowseItem(role,n.caption,it.index,n.index,click=true,selected=n.selected || it.selected)
    }
  }

  /** Keep only fixed signals; never retain or echo a dialog's free text. */
  internal class BlockerSignals {
    private var agreement = false
    private var agree = false
    private var reject = false
    private var guestOption = false
    private var teen = false
    private var teenButton = false
    private var location = false
    private var enableLocation = false
    private var notification = false
    private var notificationChoice = false

    fun see(text: CharSequence?) {
      val caption = key(text?.take(320)?.toString().orEmpty())
      if (caption.isBlank()) return
      agreement = agreement || caption.contains("隐私条款") || caption.contains("隐私政策") ||
        caption.contains("隐私保护") || caption.contains("用户协议") || caption == "privacy policy"
      agree = agree || caption in setOf("同意", "同意并继续", "同意并进入", "同意并使用", "我同意", "同意并接受", "agree", "accept")
      guestOption = guestOption || caption in setOf("不同意,仅浏览", "不同意,仅浏览模式", "不同意并进入浏览模式")
      reject = reject || guestOption || caption in setOf("不同意", "不同意并退出", "拒绝", "暂不同意", "不同意并进入浏览模式", "decline", "disagree")
      teen = teen || caption.contains("青少年模式") || caption.contains("未成年人模式") || caption.contains("青少年守护")
      teenButton = teenButton || caption in setOf("我知道了", "进入青少年模式", "开启青少年模式", "进入未成年人模式")
      location = location || caption.contains("开启定位权限") || caption.contains("获取周边餐厅") || caption.contains("请开启定位")
      enableLocation = enableLocation || caption in setOf("去开启", "开启定位", "开启定位权限", "手动选择门店")
      notification = notification || caption.contains("开启通知") || caption.contains("通知权限") || caption.contains("消息通知")
      notificationChoice = notificationChoice || caption in setOf("暂不开启", "去开启", "开启通知", "暂不", "稍后再说")
    }

    fun message(includeLocation: Boolean = true): String? = when {
      agreement && agree && guestOption -> "应用正在显示隐私政策，提供「不同意，仅浏览」和「同意」。请在应用中自行选择，再回到 Ada 说「继续」。"
      agreement && agree && reject -> "应用正在显示服务协议和隐私选项，请在应用中自行选择，再回到 Ada 说「继续」。"
      teen && teenButton -> "应用正在显示青少年模式提示，请在应用中查看，再回到 Ada 说「继续」。"
      includeLocation && location && enableLocation -> "应用正在询问定位以查找附近餐厅。请在应用中选择门店，再回到 Ada 说「继续」。"
      notification && notificationChoice -> "应用正在询问是否开启通知，请在应用中自行选择，再回到 Ada 说「继续」。"
      else -> null
    }
  }

  fun project(mode: String, target: String, activity: String, nodes: List<BrowseNode>, state: BrowseState): List<BrowseItem> {
    val p = Page(nodes)
    val signals = BlockerSignals()
    nodes.filter { !it.editable }.forEach { signals.see(it.text); signals.see(it.description) }
    val blocker = signals.message(includeLocation = false)
    if (blocker != null) return listOf(BrowseItem("browseHint", blocker, nodes.first().index))
    val privateWindow = privatePage.containsMatchIn(activity) || nodes.any { it.heading && privatePage.containsMatchIn(it.caption) }
    val detail = if (mode == VIDEO && !privateWindow) videoDetail(p, activity, state.openedTitle) else null
    if (privateWindow || nodes.any { it.editable && !(mode == VIDEO && (it.searchField ||
        detail != null && it.id.contains("comment", ignoreCase = true))) }) {
      return listOf(BrowseItem("browseHint", "当前页面包含登录、订单或个人信息，请手动返回公开浏览页。",
        nodes.firstOrNull()?.index ?: return emptyList()))
    }
    if (detail != null) return listOf(detail)
    if (mode == VIDEO && state.openedTitle != null) return emptyList()
    val items = if (mode == VIDEO) video(p, target, state) else menu(p, activity)
    if (items.any { it.click || it.down || it.role == "offer" }) return items
    signals.message()?.let { return listOf(BrowseItem("browseHint", it, nodes.first().index)) }
    val network = nodes.firstOrNull { n -> key(n.caption).trimEnd('。','!','！') in
      setOf("网络异常", "网络不给力", "网络连接失败", "网络开小差了", "加载失败", "网络错误", "network error", "network unavailable") }
    if (network != null) return listOf(BrowseItem("browseHint", "应用当前显示网络或加载错误，请恢复连接或刷新页面后继续。", network.index))
    if (items.isEmpty() && splash.containsMatchIn(activity.substringAfterLast('.')) && nodes.isNotEmpty()) {
      val reason = if (mode == MENU) "应用仍停在启动页，尚未显示菜单。" else "应用仍停在启动页，尚未显示搜索入口。"
      return listOf(BrowseItem("browseLoading", reason, nodes.first().index))
    }
    return items
  }

  private fun videoDetail(p: Page, activity: String, opened: String?): BrowseItem? {
    if (p.nodes.any { it.searchField || it.list && p.chain(it).any { parent -> searchResultContext.containsMatchIn(parent.id) } }) return null
    val player = activity.contains("VideoDetail", true) ||
      p.nodes.any { it.id == "video_area" } && p.nodes.any { it.id == "video_container" } || p.nodes.any { n ->
      n.widget in setOf("VideoView", "SurfaceView", "TextureView") || n.id.contains("player", true) ||
        key(n.caption) in detailMarkers && (n.clickable || n.heading || n.caption.length >= 4)
    }
    if (!player) return null
    val found = p.nodes.filter { n ->
      publicName(n.caption, 100) && !n.editable && key(n.caption) !in detailMarkers &&
        !p.chain(n).any { resultId.containsMatchIn(it.id) || suggestion.containsMatchIn(it.id) || it.id.contains("related",true) || it.id.contains("comment",true) } &&
        (!p.chain(n).any { it.list } || n.id.contains("video_title",true) || opened != null && !p.chain(n).any { it.clickable }) &&
        if (opened != null) n.caption == opened
        else titleId.containsMatchIn(n.id) || n.heading
    }.distinctBy { it.caption }.singleOrNull() ?: return null
    return BrowseItem("videoDetail", found.caption, found.index)
  }

  private fun video(p: Page, query: String, state: BrowseState): List<BrowseItem> {
    val field = p.nodes.singleOrNull { it.searchField }
    val exact = field?.text?.trim() == query
    val resultHeaders = setOf(key("搜索结果："+query), key(query+" 的搜索结果"), key(query+"的搜索结果"))
    val matchesQuery = p.nodes.firstOrNull { n -> key(n.caption) in resultHeaders ||
      n.caption == query && (n.searchField || DeviceNavigationPolicy.searchResource(n.id) || n.heading || n.id.contains("search", true)) }
    val results = p.nodes.any { it.list && p.chain(it).any { parent -> searchResultContext.containsMatchIn(parent.id) } ||
      key(it.caption) in resultHeaders || key(it.caption) == "搜索结果" && it.heading }
    val searchContext = !state.edited || state.submitted
    if (searchContext && matchesQuery != null && (field == null || exact) && (state.submitted || results)) {
      if (p.nodes.any { it.list && it.up && p.chain(it).any { parent -> resultId.containsMatchIn(parent.id) } }) {
        return listOf(BrowseItem("browseHint", "搜索结果已经滚动，请先回到列表顶部，再继续打开第一个视频。", p.nodes.first().index))
      }
      val first = firstVideo(p, matchesQuery)
      if (first != null) return listOf(BrowseItem("searchQuery", query, matchesQuery.index), first)
    }
    val items = mutableListOf<BrowseItem>()
    if (field != null) {
      items.add(BrowseItem("queryField","搜索框",field.index,click=!exact,selected=exact))
      if (exact && !state.submitted) {
        val submit = p.nodes.filter { !it.editable && key(it.caption) in searchLabels }.mapNotNull { p.action(it,"submitSearch") }.distinctBy { it.node }.singleOrNull()
        if (submit != null) items.add(submit)
        else if (field.imeSearch || field.imeDefault && p.nodes.any { n -> n != field &&
            (key(n.caption) in searchLabels || n.id.lowercase() in searchEntryIds) }) items.add(BrowseItem("submitSearch","搜索",field.index,click=true))
      }
    } else if (!state.submitted) {
      val entry = p.nodes.filter { key(it.caption) in searchLabels || it.id.lowercase() in searchEntryIds }
        .mapNotNull { p.action(it,"searchEntry") }.distinctBy { it.node }.singleOrNull()
      if (entry != null) items.add(entry.copy(label="搜索"))
    }
    if (state.submitted && p.nodes.isNotEmpty()) {
      val noMatches = p.nodes.any { key(it.caption) in setOf("没有找到相关视频", "未找到相关视频", "没有搜索结果", "暂无搜索结果", "no results found") }
      val reason = when {
        noMatches && matchesQuery != null -> "当前搜索结果页显示没有找到相关视频。"
        results && matchesQuery == null -> "已经提交搜索，但结果页没有显示与任务一致的关键词。"
        results -> "结果页没有可核实的首条视频标题和打开控件。"
        else -> "已经提交搜索，应用尚未显示可核实的结果页。"
      }
      items.add(BrowseItem("browseHint", reason, p.nodes.first().index))
    }
    return items
  }

  private fun firstVideo(p: Page, queryMarker: BrowseNode?): BrowseItem? {
    val candidates = mutableListOf<Pair<BrowseNode, BrowseItem?>>()
    val rowIds = mutableSetOf<Int>()
    for (n in p.nodes) {
      if (n.editable || n == queryMarker || n.caption.isBlank() || key(n.caption) in searchLabels) continue
      if (p.chain(n).any { suggestion.containsMatchIn(it.id) }) continue
      val row = p.chain(n).take(5).takeWhile { !it.list && !it.editable }.firstOrNull { it.clickable } ?: continue
      if (!p.chain(row).any { it.list || resultId.containsMatchIn(it.id) }) continue
      val contents = p.subtree(row)
      if (contents.any { promo.matches(it.caption) || it.id.contains("sponsor", true) }) continue
      val video = p.chain(n).takeWhile { !it.list }.any { videoId.containsMatchIn(it.id) } ||
        contents.any { seconds.containsMatchIn(it.caption) || it.caption.startsWith("UP主") || it.caption.contains("次播放") } ||
        contents.any { it.id == "duration" } && contents.any { it.id in setOf("upuser", "play_num") }
      if (!video || !rowIds.add(row.index)) continue
      val names = contents.filter { child -> child.caption.isNotBlank() && key(child.caption) !in searchLabels &&
        !seconds.containsMatchIn(child.caption) && !child.caption.startsWith("UP主") && !child.caption.contains("次播放") }
      val title = names.filter { titleId.containsMatchIn(it.id) }.distinctBy { it.caption }.singleOrNull() ?: names.singleOrNull()
      val item = title?.takeIf { publicName(it.caption, 100) && p.click(it, videoRow = true) == row }?.let {
        BrowseItem("videoResult", it.caption, row.index, it.index, click = true)
      }
      candidates.add(row to item)
    }
    return candidates.minWithOrNull(compareBy({ it.first.top }, { it.first.left }, { it.first.index }))?.second
  }

  private fun amounts(s: String): List<Int> = price.findAll(s).mapNotNull { m ->
    val value = m.groups[1]?.value ?: m.groupValues[2]
    val parts = value.split('.')
    (parts[0].toInt()*100 + parts.getOrNull(1).orEmpty().padEnd(2,'0').toInt()).takeIf { it > 0 }
  }.toList()

  private val barePrice = Regex("""\d{1,5}(?:\.\d{1,2})?""")
  private val rowResource = Regex("(?i).*(?:card|row|item|product|sku|goods)(?:_layout|_container)?$")
  private val conditionalResource = Regex("prime_price|member_price|coupon_price|origin(?:al)?_price", RegexOption.IGNORE_CASE)

  // Currency and digits are frequently rendered by separate TextViews in the same price group.
  private fun priceValues(p: Page, n: BrowseNode): List<Int> {
    val direct = amounts(n.caption)
    if (direct.isNotEmpty() || !barePrice.matches(n.caption)) return direct
    val group = p.byId[n.parent] ?: return emptyList()
    val parts = p.children[group.index].orEmpty()
    if (parts.size > 5 || parts.none { it.caption in setOf("¥", "￥", "元") } ||
      parts.count { barePrice.matches(it.caption) } != 1) return emptyList()
    val cents = parts.singleOrNull { it.caption.matches(Regex("""\.\d{1,2}""")) }?.caption.orEmpty()
    if (n.caption.contains('.') && cents.isNotEmpty()) return emptyList()
    return amounts("￥" + n.caption + cents)
  }

  private fun menu(p: Page, activity: String): List<BrowseItem> {
    val output = mutableListOf<BrowseItem>()
    val store = p.nodes.firstOrNull { n -> key(n.caption) in setOf("请选择门店","选择门店","请选择餐厅","选择餐厅","选择取餐餐厅","选择取餐门店","select a store") &&
      (n.heading || !n.clickable) }
    val home = activity.contains("HomeActivity", true) || p.nodes.any { n -> key(n.caption) in setOf("首页", "餐厅首页") &&
      (n.selected || n.heading || n.id.contains("home", true)) } || p.nodes.count { it.id.startsWith("home_") } >= 2
    for (n in p.nodes) {
      val kind = when (key(n.caption)) {
        in entries -> "menuEntry"
        "门店自取", "到店自取", "堂食", "手机点餐" -> if (home && p.chain(n).none { it.id.contains("coupon", true) ||
          it.id.contains("receipt", true) || it.caption.contains("订单") }) "menuEntry" else continue
        in categories -> "comboCategory"
        else -> continue
      }
      p.action(n,kind)?.let { output.add(it) }
    }
    val activeCategory = p.nodes.any { n -> key(n.caption) in categories &&
      (n.selected || n.heading || !n.clickable && (n.id == "toolbar" || n.id.endsWith("_heading") || n.id.endsWith("_title")) ||
        p.chain(n).take(3).any { it.selected }) }
    val offers = mutableListOf<BrowseItem>()
    var omitted = false
    for (n in p.nodes) {
      if (priceValues(p, n).isEmpty()) continue
      var card: Pair<String, List<BrowseNode>>? = null
      val ancestors = p.chain(n).take(6).takeWhile { !it.list && (it == n || it.parent >= 0) }.toList()
      val cardIndex = ancestors.indexOfFirst { rowResource.matches(it.id) }
      for (group in if (cardIndex >= 0) ancestors.take(cardIndex + 1) else ancestors) {
        val row = p.subtree(group)
        // A price outside the card cannot inherit the title or price conditions of a neighboring card.
        if (row.size > 40 || row.any { it != group && rowResource.matches(it.id) }) break
        val names = row.mapNotNull { child ->
          val label = price.replace(child.caption,"").trim(' ',',','，','|','：',':')
          if (!publicName(label,64) || key(label) in categories || key(label) in entries ||
            key(label) in endLabels || conditional.containsMatchIn(label)) null
          else label.takeIf { it.contains("套餐") || it.contains("组合餐") ||
            activeCategory && (productId.containsMatchIn(child.id) || child.heading) }
        }.distinct()
        if (names.size > 1) break
        if (names.size == 1) {
          // Inspect the entire item (including price qualifiers that may be siblings).
          val whole = if (cardIndex >= 0) p.subtree(ancestors[cardIndex]) else row
          if (whole.size <= 40) card = names.single() to whole
          break
        }
      }
      if (card == null) continue
      val (name,row) = card
      val values = row.flatMap { priceValues(p, it) }.distinct()
      if (values.size != 1 || row.any { conditional.containsMatchIn(it.caption) || it.caption.trim() == "起" || it.caption.isNotBlank() && conditionalResource.containsMatchIn(it.id) }) { omitted = true; continue }
      offers.add(BrowseItem("offer",name,n.index,priceFen=values.single()))
    }
    val uniqueOffers = offers.distinctBy { it.label to it.priceFen }
    output.addAll(uniqueOffers)
    if (omitted) output.add(BrowseItem("menuLimit","部分价格含条件或有多个标价，未参与比较。",p.nodes.first().index))
    if (store != null && uniqueOffers.isEmpty()) output.add(BrowseItem("browseHint","尚未选择门店，请先在当前应用中选择要查看的餐厅。",store.index))
    if (uniqueOffers.isNotEmpty() || activeCategory) {
      val lists = p.nodes.filter { it.list || it.down }
      val ranked = lists.filter { l -> offers.any { offer -> p.byId[offer.node]?.let { p.chain(it).any { parent -> parent.index == l.index } } == true } }
      val list = (ranked.ifEmpty { lists }).filter { l -> ranked.none { other -> other !== l && p.chain(other).any { it.index == l.index } } }.singleOrNull()
      if (list != null && ranked.contains(list)) {
        val firstRow = uniqueOffers.any { offer -> p.byId[offer.node]?.let { n ->
          p.chain(n).takeWhile { it.index != list.index }.any { it.firstCollectionRow }
        } == true }
        if (firstRow || !list.up && list.down && (DeviceNavigationPolicy.knownVerticalList(list.widget) || list.widget == "RecyclerView")) {
          output.add(BrowseItem("menuStart", "当前列表开头", list.index))
        }
      }
      if (list?.down == true) output.add(BrowseItem("menuList","套餐列表",list.index,down=true))
      val end = p.nodes.firstOrNull { key(it.caption).trimEnd('~','～','。','！','!') in endLabels }
      if (end != null && list != null && p.chain(end).any { it.index == list.index }) output.add(BrowseItem("menuEnd","当前列表末尾",end.index))
    }
    return output.distinctBy { Triple(it.role,it.node,it.label) }.take(70)
  }
}
