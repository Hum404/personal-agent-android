package expo.modules.adadevice

import java.text.Normalizer
import java.util.Locale

internal data class NavigationStep(val op: String, val value: String) {
  fun display(): String = when (op) {
    "tap" -> "点击「$value」"
    "searchText" -> "在搜索框填入「$value」"
    "back" -> "返回上一页"
    else -> if (value == "up") "向上滚动" else "向下滚动"
  }
}

internal object DeviceNavigationPolicy {
  const val SETTINGS = "com.android.settings"
  private val whitespace = Regex("[\\s\\p{Z}]+")
  private val unsafeCharacters = Regex("[\\p{Cc}\\p{Cf}]")
  private val sensitiveTerms = Regex(
    "密码|口令|验证码|生物识别|人脸识别|指纹|解锁|密钥|助记词|验证身份|身份验证|权限|授权|无障碍|辅助功能|家长|家人监管|儿童模式|设备管理|开发者选项|未知来源|恢复出厂|重置手机|清除数据|清除存储|清空|卸载|安装应用|银行卡|信用卡|付款|支付|转账|汇款|收款|充值|提现|结账|订阅|购买|下单|交易|登录|登入|登出|注销|删除|移除|发布|分享|发送|拨打|共享位置|" +
      "\\b(password|passcode|passkey|pin|otp|unlock|credentials?|authentication|verification|biometrics?|fingerprints?|permissions?|accessibility|parental controls?|family link|device admin|developer options|factory reset|uninstall|install|credit card|debit card|checkout|purchase|payment|pay|send|publish|transfer|subscribe|buy|order now|delete|erase|remove|reset|clear storage|clear data|clear cache|post|share|sign[ -]?in|log[ -]?in|sign[ -]?out|log[ -]?out|place call)\\b"
  )
  private val protectedComponent = Regex(
    "permissioncontroller|packageinstaller|grantpermissions|systemui|deviceadmin|managedprovisioning|keyguard|password|passcode|confirmcredential|credentialmanager|accountauthenticator|biometric|autofill|payment|checkout|parentalcontrol|familylink|supervision|installpackage|uninstall|permissiondialog|lockscreen|fingerprint|authentication|oauth|accessibilitysettings|securitysettings|devicepolicy|adminsettings|developeroptions|developmentsettings|accountsettings|parentalsettings|clearance|resetsettings|passwordsettings|signinactivity|loginactivity|paymentactivity|transfermoney"
  )
  private val highRiskId = Regex(
    "password|passcode|otp.?input|one.?time.?code|pin.?entry|pin.?password|credit.?card.?number|card.?security.?code|cvv.?input|credential.?input|security.?code.?input"
  )
  private val benignSetting = setOf(
    "显示", "屏幕", "声音", "声音和振动", "网络和互联网", "网络和网络连接", "网络和连接",
    "已连接的设备", "连接的设备", "互联网", "无线网络", "蓝牙", "壁纸", "字体大小", "显示大小",
    "display", "screen", "sound", "sound & vibration", "sound and vibration", "network & internet",
    "network and internet", "connected devices", "internet", "wi-fi", "wifi", "bluetooth",
    "电池", "电量使用情况", "电池使用情况", "电池用量", "存储", "存储空间", "存储用量",
    "battery", "battery usage", "storage", "storage overview", "storage usage",
    "wallpaper", "font size", "display size", "search settings", "搜索设置"
  )

  fun normalized(value: CharSequence?): String =
    Normalizer.normalize(value?.toString().orEmpty(), Normalizer.Form.NFKC)
      .replace(whitespace, " ").trim().lowercase(Locale.ROOT)

  fun validText(value: String, limit: Int): Boolean =
    value.length in 1..limit && value.isNotBlank() && !unsafeCharacters.containsMatchIn(value)

  fun parse(raw: List<Map<String, String>>): List<NavigationStep> {
    require(raw.size in 1..8) { "导航任务需要 1 到 8 个步骤。" }
    return raw.map { item ->
      val op = item["op"]
      val key = when (op) {
        "tap" -> "label"
        "scroll" -> "direction"
        "searchText" -> "text"
        "back" -> null
        else -> throw IllegalArgumentException("不支持这个导航步骤。")
      }
      require(item.keys == if (key == null) setOf("op") else setOf("op", key)) { "导航步骤的参数无效。" }
      val value = key?.let { item[it] }.orEmpty()
      when (op) {
        "tap" -> require(validText(value, 80) && !restrictedLabel(value)) { "此目标需要手动操作。" }
        "scroll" -> require(value == "up" || value == "down") { "滚动方向无效。" }
        "searchText" -> require(validText(value, 120)) { "搜索词需要 1 到 120 个可见字符。" }
      }
      NavigationStep(op!!, value.trim())
    }
  }

  fun blockedPackage(pkg: String): Boolean {
    val name = pkg.lowercase(Locale.ROOT)
    if (name == "android" || name.startsWith("com.android.settings.")) return true
    return name.split('.').any { it in protectedPackageParts }
  }

  private val protectedPackageParts = setOf(
    "systemui", "permissioncontroller", "permissionmanager", "packageinstaller", "managedprovisioning",
    "deviceadmin", "devicepolicy", "clouddpc", "keyguard", "keychain", "credentialmanager",
    "authenticator", "authenticator2", "passwordmanager", "familylink", "familylinkhelper",
    "familylinkmanager", "parentalcontrol", "parentalcontrols", "securitycenter", "supervision"
  )

  fun protectedWindow(name: CharSequence?): Boolean {
    val value = normalized(name)
    return protectedComponent.containsMatchIn(value) || value.contains("dialog") || value.contains("popupwindow")
  }

  fun sensitiveField(id: String): Boolean = highRiskId.containsMatchIn(id.lowercase(Locale.ROOT))
  fun restrictedLabel(label: CharSequence?): Boolean = sensitiveTerms.containsMatchIn(normalized(label))
  fun protectedTitle(title: CharSequence?, settings: Boolean): Boolean =
    restrictedLabel(title) || (settings && protectedSettingTitle.containsMatchIn(normalized(title)))

  private val protectedSettingTitle = Regex(
    "安全|隐私|账号|帐号|账户|备份|恢复|重置|设备管理|应用信息|私人空间|监管|安装未知|锁定|屏幕使用时间|" +
      "\\b(security|privacy|accounts?|backup|restore|reset|device admin|app info|parental|screen time|digital wellbeing|install unknown apps|screen lock)\\b"
  )

  fun permittedSettingsLabel(label: String): Boolean = normalized(label) in benignSetting

  fun genericCommit(label: String): Boolean = normalized(label) in commitLabels

  private val commitLabels = setOf(
    "确定", "确认", "允许", "同意", "继续", "提交", "完成", "启用", "停用", "开关", "开启", "关闭", "立即", "是",
    "ok", "yes", "allow", "agree", "accept", "enable", "disable", "confirm", "continue", "submit", "done"
  )

  fun searchHint(text: CharSequence?): Boolean {
    val value = normalized(text)
    return value.contains("搜索") || value.contains("查找") || Regex("\\b(search|find)\\b").containsMatchIn(value)
  }

  fun searchResource(id: String): Boolean =
    searchId.containsMatchIn(id.lowercase(Locale.ROOT))

  private val searchId = Regex("(?:^|_)search(?:_?(?:src|input|text|field|view|edit|box|query))*$")

  private val verticalLists = setOf("ScrollView", "NestedScrollView", "ListView", "GridView", "AbsListView", "ExpandableListView")
  fun knownVerticalList(className: CharSequence?): Boolean = className?.toString()?.substringAfterLast('.') in verticalLists

  fun contentList(className: CharSequence?, hasCollection: Boolean): Boolean {
    val widget = className?.toString()?.substringAfterLast('.') ?: return false
    return widget in verticalLists || widget == "RecyclerView" || (hasCollection && widget in setOf("View", "ViewGroup"))
  }

  fun navigationTab(className: CharSequence?, role: CharSequence?): Boolean {
    val type = className?.toString().orEmpty().substringAfterLast('.').substringAfterLast('$').lowercase(Locale.ROOT)
    return type in setOf("tab", "tabview", "navigationbaritemview", "bottomnavigationitemview") ||
      normalized(role) in setOf("tab", "标签页", "选项卡")
  }
}
