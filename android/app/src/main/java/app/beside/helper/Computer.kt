package app.beside.helper

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.provider.Settings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONObject
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import kotlin.concurrent.thread
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Something for Beside on the computer to do. [at] is the number of the question that a yes or a no belongs to. */
data class Order(val what: String, val text: String? = null, val at: Int? = null) {
    fun json(): JSONObject = JSONObject().put("do", what).putOpt("text", text).putOpt("at", at)
}

/** What Beside on the computer is showing there. [refused]: it did not take the order. */
data class Far(val seq: Int, val view: String, val say: String?, val code: String?, val refused: Boolean = false)

/** The computer this phone is connected to, on the same Wi-Fi. */
class Computer(context: Context, private val prefs: Prefs) {
    private val nets = context.getSystemService(ConnectivityManager::class.java)
    private val me = Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() } ?: Build.MODEL
    private val turn = Mutex()
    /** Its name, or null when there is none. */
    val name: String? get() = prefs.computer?.optString("name")

    fun forget() { prefs.computer = null }

    /** Gives an order, or only looks how things are, and says what is going on there now. */
    suspend fun send(o: Order): Far = turn.withLock {
        val c = prefs.computer ?: throw Trouble("computer_unknown")
        val known = c.optString("at")
        // It is usually where it was. If not, the Wi-Fi has given it another address.
        val r = (try { ask(known, o) } catch (e: java.io.IOException) { null })
            // Only a look or a stop is sent again to the same place: a job must not start twice.
            ?: find(false)?.takeIf { it != known || o.what == "look" || o.what == "stop" }?.let { a -> try { ask(a, o)?.also { prefs.computer = prefs.computer?.put("at", a) } } catch (e: java.io.IOException) { null } }
            ?: throw Trouble("computer_off")
        Far(r.optInt("seq"), r.optString("view"), if (r.isNull("say")) null else r.getString("say"), if (r.isNull("code")) null else r.getString("code"), r.optBoolean("refused"))
    }

    private suspend fun ask(at: String, o: Order): JSONObject? {
        val c = prefs.computer ?: return null
        val id = c.getString("id")
        // Every line has a higher number than the one before, also after a restart or when the clock is put back.
        val n = maxOf(System.currentTimeMillis(), c.optLong("n") + 1)
        prefs.computer = c.put("n", n)
        val answer = talk(at, 2500, 10_000) { line ->
            line.say(JSONObject().put("id", id).put("n", n).put("box", Link.seal(Link.bytes(c.getString("up")), "$id:$n", o.json())))
            line.hear()
        }
        if (answer.has("unknown")) throw Trouble("computer_unknown")
        return try { Link.unseal(Link.bytes(c.getString("down")), "$id:$n", answer.getString("box")) } catch (e: Exception) { null }
    }

    /** Finds the computer that is waiting for a phone, and connects to it. [show] gets the number to type there. */
    suspend fun connect(show: (String) -> Unit) {
        val at = find(true) ?: throw Trouble("computer_none")
        val (keys, name) = try { talk(at, 2500, 5 * 60_000) { Link.pair(it, me.take(40), show) } }
            catch (e: CancellationException) { throw e } catch (e: Exception) { throw Trouble("computer_none") }
        prefs.computer = JSONObject().put("id", keys.id).put("up", Link.b64(keys.up)).put("down", Link.b64(keys.down)).put("name", name.take(40)).put("at", at)
    }

    // ---- the Wi-Fi ----------------------------------------------------------------------
    @Suppress("DEPRECATION")   // There is no other way to ask for the Wi-Fi that is there now.
    private fun wifi(): Network? = nets.allNetworks.firstOrNull { n ->
        nets.getNetworkCapabilities(n)?.let { (it.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || it.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) && !it.hasTransport(NetworkCapabilities.TRANSPORT_VPN) } == true
    }

    /** Knocks at every address of this Wi-Fi, at the one door Beside uses. [open]: only a computer that is waiting for a phone. */
    private suspend fun find(open: Boolean): String? = coroutineScope {
        val mine = wifi()?.let(nets::getLinkProperties)?.linkAddresses?.map { it.address }?.firstOrNull { it is Inet4Address } ?: return@coroutineScope null
        val found = CompletableDeferred<String?>()
        val b = mine.address
        val some = Semaphore(64)
        val knocks = (1..254).filter { it != (b[3].toInt() and 255) }.map { last ->
            val at = InetAddress.getByAddress(byteArrayOf(b[0], b[1], b[2], last.toByte())).hostAddress!!
            launch(Dispatchers.IO) {
                try {
                    val r = some.withPermit { talk(at, 700, 1500) { it.say(JSONObject().put("beside", 1)); it.hear() } }
                    if (r.has("beside") && (!open || r.optBoolean("open"))) found.complete(at)
                } catch (_: java.io.IOException) {}
            }
        }
        val all = launch { knocks.joinAll(); found.complete(null) }
        found.await().also { knocks.forEach { k -> k.cancel() }; all.cancel() }
    }

    /** Closes the connection when it is called off, because a socket does not notice that by itself. */
    private suspend fun <T> talk(at: String, reach: Int, wait: Int, words: (Link.Line) -> T): T {
        val net = wifi() ?: throw java.io.IOException("no wifi")
        val s: Socket = net.socketFactory.createSocket()
        return suspendCancellableCoroutine { go ->
            go.invokeOnCancellation { runCatching { s.close() } }
            thread(name = "computer") {
                val r = runCatching { s.use { it.connect(InetSocketAddress(at, Link.PORT), reach); it.soTimeout = wait; words(Link.Line(it)) } }
                if (go.isActive) r.fold({ go.resume(it) }, { go.resumeWithException(if (it is java.io.IOException) it else java.io.IOException(it)) })
            }
        }
    }
}
