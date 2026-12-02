package expo.modules.adadevice

import android.content.res.Resources
import java.util.Locale

internal object AppControlLabels {
  private val resourceKey = Regex("[a-z][a-z0-9_]{0,66}")

  /** Accept a control caption only if it matches an actual localized string in this app. */
  fun isResourceCaption(resources: Resources, pkg: String, viewId: String, caption: String): Boolean {
    val wanted = DeviceNavigationPolicy.normalized(caption)
    val normalized = wanted.lowercase(Locale.ROOT).replace(' ', '_')
    val keys = listOf(viewId, viewId.removePrefix("btn_").removePrefix("button_").removePrefix("action_"),
      normalized, "action_$normalized", "label_$normalized").filter { it.matches(resourceKey) }.distinct()
    return keys.any { key ->
      val id = resources.getIdentifier(key, "string", pkg)
      id != 0 && DeviceNavigationPolicy.normalized(resources.getString(id)) == wanted
    }
  }
}
