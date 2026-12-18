package expo.modules.everwiltargon2

import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.bouncycastle.crypto.generators.Argon2BytesGenerator
import org.bouncycastle.crypto.params.Argon2Parameters

/**
 * Native Argon2id for backup passphrases. Hermes has no JIT, so the pure-JS
 * implementation took ~19 s per derivation at m=19 MiB, t=2 on the CI emulator.
 * Inputs and output cross the bridge as base64; nothing is logged.
 */
class EverwiltArgon2Module : Module() {
  override fun definition() = ModuleDefinition {
    Name("EverwiltArgon2")

    AsyncFunction("argon2id") { passwordB64: String, saltB64: String, memoryKiB: Int, iterations: Int, parallelism: Int, dkLen: Int ->
      require(memoryKiB in 8..1_048_576) { "memory out of range" }
      require(iterations in 1..100) { "iterations out of range" }
      require(parallelism in 1..16 && memoryKiB >= 8 * parallelism) { "parallelism out of range" }
      require(dkLen in 16..64) { "dkLen out of range" }
      val password = Base64.decode(passwordB64, Base64.NO_WRAP)
      val salt = Base64.decode(saltB64, Base64.NO_WRAP)
      require(salt.size >= 8) { "salt too short" }
      val params = Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
        .withVersion(Argon2Parameters.ARGON2_VERSION_13)
        .withSalt(salt)
        .withMemoryAsKB(memoryKiB)
        .withIterations(iterations)
        .withParallelism(parallelism)
        .build()
      val generator = Argon2BytesGenerator()
      generator.init(params)
      val out = ByteArray(dkLen)
      try {
        generator.generateBytes(password, out)
        Base64.encodeToString(out, Base64.NO_WRAP)
      } finally {
        password.fill(0)
        out.fill(0)
      }
    }
  }
}
