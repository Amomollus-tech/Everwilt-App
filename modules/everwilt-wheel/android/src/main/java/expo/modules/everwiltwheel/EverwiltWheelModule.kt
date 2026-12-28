package expo.modules.everwiltwheel

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The Attunement Wheel home page: a bundled page (assets/wheel) in a locked-down WebView. */
class EverwiltWheelModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("EverwiltWheel")

    View(WheelView::class) {
      Events("onMessage")
      Prop("state") { view: WheelView, state: String -> view.setState(state) }
      Prop("active") { view: WheelView, active: Boolean -> view.setActive(active) }
      OnViewDestroys { view: WheelView -> view.destroy() }
    }
  }
}
