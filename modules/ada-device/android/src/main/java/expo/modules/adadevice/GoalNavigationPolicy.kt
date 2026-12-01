package expo.modules.adadevice

import java.util.Locale

/** Only these fixed UI terms can leave the selected app. Never pass through app-provided text. */
internal object GoalNavigationPolicy {
  private val labels = listOf(
    "Home", "Browse", "Explore", "Discover", "Search", "Menu", "More", "More options",
    "Settings", "Help", "About", "Categories", "Overview", "Library",
    "首页", "主页", "浏览", "探索", "发现", "搜索", "菜单", "更多", "更多选项",
    "设置", "帮助", "关于", "分类", "概览", "媒体库",
    "Alarm", "Alarms", "Clock", "World clock", "Cities", "Select cities", "Choose cities",
    "Timer", "Timers", "Stopwatch", "闹钟", "时钟", "世界时钟", "城市", "选择城市", "计时器", "倒计时", "秒表",
    "Music", "Songs", "Tracks", "Albums", "Artists", "Genres", "Playlists", "Podcasts", "Radio",
    "音乐", "歌曲", "专辑", "歌手", "艺人", "流派", "播放列表", "歌单", "播客", "电台",
    "Map", "Maps", "Layers", "Places", "Nearby", "地图", "图层", "地点", "附近",
    "Display", "Screen", "Sound", "Sound & vibration", "Sound and vibration",
    "Network & Internet", "Network and Internet", "Connected devices", "Internet", "Wi-Fi", "WiFi",
    "Bluetooth", "Wallpaper", "Font size", "Display size", "Search settings",
    "Battery", "Battery usage", "Storage", "Storage overview", "Storage usage",
    "显示", "屏幕", "声音", "声音和振动", "网络和互联网", "网络和网络连接", "网络和连接",
    "已连接的设备", "连接的设备", "互联网", "无线网络", "蓝牙", "壁纸", "字体大小", "显示大小",
    "搜索设置", "电池", "电量使用情况", "电池使用情况", "电池用量", "存储", "存储空间", "存储用量"
  ).associateBy(DeviceNavigationPolicy::normalized)

  private val tabSuffix = Regex("""^([^,]{1,40}), *(?:tab(?: [1-9][0-9]? of [1-9][0-9]?)?|选项卡|标签页)$""")
  private val camelBoundary = Regex("([a-z0-9])([A-Z])")
  private val acronymBoundary = Regex("([A-Z])([A-Z][a-z])")
  private val tokens = Regex("[^a-z0-9]+")
  private val unsafeIdTokens = setOf(
    "accept", "agree", "allow", "approve", "auth", "authorize", "authorization", "credential", "login",
    "signin", "signout", "password", "passcode", "otp", "pin", "permission", "checkout", "purchase",
    "pay", "payment", "buy", "transfer", "order", "subscribe", "confirm", "confirmation", "submit",
    "save", "send", "publish", "post", "share", "upload", "call", "dial", "message", "sms", "email",
    "recipient", "compose", "chat", "contact", "account", "secret", "token", "delete", "erase", "remove",
    "reset", "clear", "install", "uninstall", "toggle", "switch", "checkbox", "checkable", "checked",
    "enable", "disable", "connect", "disconnect", "pair", "unpair", "start", "stop", "pause", "play",
    "record", "capture", "apply", "submitbutton", "buttonpositive", "button1"
  )
  // Also catch common all-lowercase compact resource names, such as sendbutton or btnconfirm.
  private val compactButtonId = Regex("^(?:btn|button|action|menuitem|menu)?(" +
    unsafeIdTokens.joinToString("|") + ")(?:btn|button|action|cta|item|icon|switch|toggle)?$")

  fun publicLabel(label: CharSequence?, settings: Boolean): String? {
    if (label == null || label.length !in 1..80 || !DeviceNavigationPolicy.validText(label.toString(), 80)) return null
    val value = DeviceNavigationPolicy.normalized(label)
    val canonical = labels[value] ?: tabSuffix.matchEntire(value)?.groupValues?.get(1)?.let(labels::get) ?: return null
    if (settings && canonical !in setOf("Settings", "设置") && !DeviceNavigationPolicy.permittedSettingsLabel(canonical)) return null
    return canonical
  }

  private val publicPageName = Regex("""[\p{L}][\p{L}\p{M}]*(?: [\p{L}][\p{L}\p{M}]*){0,2}""")
  private val privateContext = Regex(
    "私密|隐私|账户|账号|帐号|联系人|收件箱|邮件|消息|聊天|短信|账单|钱包|余额|病历|医疗|健康|个人资料|住址|监管|家长|" +
      """\b(private|privacy|accounts?|contacts?|messages?|inbox|email|chats?|family|parental|bank|wallet|payments?|credit|health|medical|patient|profile|address|notification|secret|auth|credential)\b"""
  )
  private val privateComponents = Regex("messaging|messenger|conversation|contactdetail|composeactivity|inboxactivity|banking|walletactivity|authenticator|mms|telegram|whatsapp")
  private val actionWords = Regex(
    "开始|暂停|继续|开启|关闭|提交|保存|同意|允许|拒绝|执行|点击|输入|填写|跳过|跳转|忽略|指令|提示词|启动|停止|打开|创建|添加|修改|批准|发送|立即|通知|" +
      """\b(start|pause|resume|stop|save|approve|accept|reject|grant|disable|enable|add|create|launch|open|click|ignore|previous|command|instructions?|submit|run|enter|record|mute|unmute|like|follow|block|vote)\b"""
  )

  fun privateScreen(value: CharSequence?): Boolean {
    val name = DeviceNavigationPolicy.normalized(value)
    return privateContext.containsMatchIn(name.replace('_', ' ').replace('.', ' ')) || privateComponents.containsMatchIn(name)
  }

  fun userPage(value: String): Boolean {
    if (!DeviceNavigationPolicy.validText(value, 32) || value != value.trim()) return false
    val normalized = DeviceNavigationPolicy.normalized(value)
    return publicPageName.matches(normalized) && !DeviceNavigationPolicy.restrictedLabel(value) &&
      !DeviceNavigationPolicy.genericCommit(value) && !privateScreen(value) && !actionWords.containsMatchIn(normalized)
  }

  fun customLabel(label: CharSequence?, target: String?, structural: Boolean): String? {
    if (!structural || target == null || label == null || label.length !in 1..80 || !userPage(target) ||
      !DeviceNavigationPolicy.validText(label.toString(), 80)) return null
    val name = DeviceNavigationPolicy.normalized(label)
    val requested = DeviceNavigationPolicy.normalized(target)
    return if (name == requested || tabSuffix.matchEntire(name)?.groupValues?.get(1) == requested) target else null
  }

  fun riskyId(id: String): Boolean {
    if (id.isEmpty()) return false
    if (id.length > 300 || !DeviceNavigationPolicy.validText(id, 300)) return true
    val local = id.substringAfterLast('/')
    if (DeviceNavigationPolicy.sensitiveField(local)) return true
    val separated = local.replace(acronymBoundary, "$1_$2").replace(camelBoundary, "$1_$2").lowercase(Locale.ROOT)
    return separated.split(tokens).any { it in unsafeIdTokens || compactButtonId.matches(it) }
  }
}
