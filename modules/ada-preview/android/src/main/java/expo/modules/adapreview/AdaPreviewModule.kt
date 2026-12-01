package expo.modules.adapreview

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class AdaPreviewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AdaPreview")
    View(AdaPreviewView::class) {
      Events("onStatus")
      Prop("source") { view: AdaPreviewView, source: Map<String, String> -> view.show(source) }
      Prop("backRequest") { view: AdaPreviewView, value: Int -> view.goBack(value) }
      OnViewDestroys { view: AdaPreviewView -> view.dispose() }
    }
  }
}
