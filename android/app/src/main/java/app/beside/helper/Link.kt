package app.beside.helper

import android.util.Base64
import org.json.JSONObject
import java.io.BufferedReader
import java.io.IOException
import java.math.BigInteger
import java.net.Socket
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** What both sides worked out when they were connected. [code] is what the person types on the computer. */
class Keys(val up: ByteArray, val down: ByteArray, val id: String, val code: String)

/** The phone's half of desktop/src/lib/link.js, which says how it works and why. No Wi-Fi in here, only what goes over it. */
object Link {
    const val PORT = 47830
    private const val CURVE = "secp256r1"
    private val random = SecureRandom()

    fun sha(vararg b: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").run { b.forEach(::update); digest() }
    private fun mac(key: ByteArray, vararg b: ByteArray): ByteArray = Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); b.forEach(::update); doFinal() }
    fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(java.util.Locale.ROOT, it) }
    fun b64(b: ByteArray): String = Base64.encodeToString(b, Base64.NO_WRAP)
    fun bytes(s: String): ByteArray = Base64.decode(s, Base64.NO_WRAP)

    fun agree(secret: ByteArray, phoneKey: ByteArray, computerKey: ByteArray, phoneNonce: ByteArray, computerNonce: ByteArray): Keys {
        val all = sha("beside link 1".toByteArray(), phoneKey, computerKey, phoneNonce, computerNonce)
        // HKDF with SHA-256, 72 bytes.
        val seed = mac(all, secret)
        val info = "beside keys".toByteArray()
        var last = ByteArray(0); var k = ByteArray(0)
        for (i in 1..3) { last = mac(seed, last, info, byteArrayOf(i.toByte())); k += last }
        val number = ByteBuffer.wrap(sha("beside code".toByteArray(), all)).int.toLong() and 0xffffffffL
        return Keys(k.copyOfRange(0, 32), k.copyOfRange(32, 64), hex(k.copyOfRange(64, 72)), (number % 1_000_000).toString().padStart(6, '0'))
    }

    fun seal(key: ByteArray, about: String, value: JSONObject): String {
        val iv = ByteArray(12).also(random::nextBytes)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv)); updateAAD(about.toByteArray()) }
        return b64(iv + c.doFinal(value.toString().toByteArray()))
    }
    /** Throws when it was not sealed with this key for this purpose. */
    fun unseal(key: ByteArray, about: String, box: String): JSONObject {
        val b = bytes(box)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, b, 0, 12)); updateAAD(about.toByteArray()) }
        return JSONObject(c.doFinal(b, 12, b.size - 12).decodeToString())
    }

    /** One connection, one line of JSON each way at a time. */
    class Line(private val socket: Socket) {
        private val from: BufferedReader = socket.getInputStream().bufferedReader()
        fun say(m: JSONObject) = socket.getOutputStream().run { write((m.toString() + "\n").toByteArray()); flush() }
        fun hear(): JSONObject {
            val s = StringBuilder()
            while (true) {
                val c = from.read()
                if (c < 0 || s.length > 16_384) throw IOException("gone")
                if (c == '\n'.code) return try { JSONObject(s.toString()) } catch (e: org.json.JSONException) { throw IOException(e) }
                s.append(c.toChar())
            }
        }
    }

    /** Connects for good. [show] gets the number to type on the computer; this returns once it has been typed: the keys, and the computer's name. */
    fun pair(line: Line, phone: String, show: (String) -> Unit, waiting: () -> Unit = {}): Pair<Keys, String> {
        val mine = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec(CURVE), random) }.generateKeyPair()
        val phoneKey = point((mine.public as ECPublicKey).w)
        val phoneNonce = ByteArray(16).also(random::nextBytes)
        line.say(JSONObject().put("pair", 1).put("promised", hex(sha(phoneKey, phoneNonce))))
        val m = line.hear()
        if (!m.has("key")) throw IOException("busy")
        val computerKey = bytes(m.getString("key")); val computerNonce = bytes(m.getString("nonce"))
        if (computerKey.size != 65 || computerNonce.size != 16) throw IOException("not a key")
        val secret = KeyAgreement.getInstance("ECDH").apply { init(mine.private); doPhase(key(computerKey), true) }.generateSecret()
        val k = agree(secret, phoneKey, computerKey, phoneNonce, computerNonce)
        line.say(JSONObject().put("key", b64(phoneKey)).put("nonce", b64(phoneNonce)).put("box", seal(k.up, "name", JSONObject().put("name", phone))))
        waiting(); show(k.code)
        return k to unseal(k.down, "welcome", line.hear().getString("box")).getString("name")
    }

    private fun point(p: ECPoint): ByteArray {
        fun fixed(n: BigInteger) = n.toByteArray().let { b -> if (b.size > 32) b.copyOfRange(b.size - 32, b.size) else ByteArray(32 - b.size) + b }
        return byteArrayOf(4) + fixed(p.affineX) + fixed(p.affineY)
    }
    private fun key(b: ByteArray): java.security.PublicKey {
        if (b[0].toInt() != 4) throw IOException("not a key")
        val curve = AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec(CURVE)) }.getParameterSpec(ECParameterSpec::class.java)
        val x = BigInteger(1, b.copyOfRange(1, 33)); val y = BigInteger(1, b.copyOfRange(33, 65))
        // A point that is not on the curve could give the secret away.
        val p = (curve.curve.field as java.security.spec.ECFieldFp).p
        if (x >= p || y >= p || (y * y - (x * x * x + curve.curve.a * x + curve.curve.b)).mod(p).signum() != 0) throw IOException("not a key")
        return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), curve))
    }
}
