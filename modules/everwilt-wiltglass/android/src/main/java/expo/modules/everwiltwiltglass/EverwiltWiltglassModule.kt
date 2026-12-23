package expo.modules.everwiltwiltglass

import android.content.Context
import android.media.AudioManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class StartConfig : Record {
  @Field val bpm: Double = 120.0
  @Field val beatsPerBar: Int = 4
  @Field val pattern: List<Double> = listOf(0.0)
  @Field val cycleBeats: Int = 1
  @Field val tone: String = "click"
  @Field val volume: Double = 0.8
  @Field val mix: Boolean = false
  @Field val accentTone: String = "click"
  @Field val accentLevel: Double = 1.0
}

class EverwiltWiltglassModule : Module() {
  private var engine: WiltglassEngine? = null

  private fun engine(): WiltglassEngine {
    engine?.let { return it }
    val am = appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    return WiltglassEngine(am).also { engine = it }
  }

  override fun definition() = ModuleDefinition {
    Name("EverwiltWiltglass")

    AsyncFunction("start") { c: StartConfig ->
      engine().start(WiltglassEngine.Config(c.bpm, c.beatsPerBar, c.pattern.toDoubleArray(), c.cycleBeats, c.tone, c.volume.toFloat(), c.mix, c.accentTone, c.accentLevel))
    }
    Function("pause") { engine().pause() }
    Function("resume") { engine().resume() }
    Function("stop") { engine?.stop("stopped") ?: Unit }
    Function("setTempo") { bpm: Double -> engine().setTempo(bpm) }
    Function("setBeatsPerBar") { n: Int -> engine().setBeatsPerBar(n) }
    Function("setRhythm") { p: List<Double>, cycleBeats: Int, beatsPerBar: Int -> engine().setRhythm(p.toDoubleArray(), cycleBeats, beatsPerBar) }
    Function("setTone") { t: String -> engine().setTone(t) }
    Function("setAccent") { t: String, level: Double -> engine().setAccent(t, level) }
    Function("preview") { t: String, accent: Boolean, level: Double, volume: Double -> engine().preview(t, accent, level, volume.toFloat()) }
    Function("setVolume") { v: Double -> engine().setVolume(v.toFloat()) }
    Function("setLimit") { ms: Double -> engine().setLimit(ms.toLong()) }
    Function("setMix") { v: Boolean -> engine().setMix(v) }
    Function("pauseFor") { reason: String -> engine?.pauseFor(reason) ?: Unit }
    Function("getState") { engine().state() }

    OnDestroy { engine?.stopPreview(); engine?.stop("app-closed") }
  }
}
