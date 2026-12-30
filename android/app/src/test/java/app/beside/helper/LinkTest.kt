package app.beside.helper

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The other half is tested in desktop/test/link.test.js, with the same numbers. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class LinkTest {
    private fun b(n: Int, v: Int) = ByteArray(n) { v.toByte() }

    @Test fun `the phone and the computer work out the same keys`() {
        val k = Link.agree(b(32, 1), b(65, 2), b(65, 3), b(16, 4), b(16, 5))
        assertEquals("481f3d7761f1344b808f4943e0ebb2b548ddf3833c99ef617fe89136c6ef4d1e", Link.hex(k.up))
        assertEquals("0031b1902097e52a", k.id)
        assertEquals("366103", k.code)
        assertEquals("hé", Link.unseal(k.down, "x:1", "D59W4Cjf7I5PahAxIXImwWCQ9+l66U8rzAua9YQBj07OCLgMavFs8TU=").getString("say"))
    }

    @Test fun `a sealed line opens only with its own key and number`() {
        val box = Link.seal(b(32, 1), "a:1", JSONObject().put("do", "yes"))
        assertEquals("yes", Link.unseal(b(32, 1), "a:1", box).getString("do"))
        assertThrows(Exception::class.java) { Link.unseal(b(32, 1), "a:2", box) }
        assertThrows(Exception::class.java) { Link.unseal(b(32, 2), "a:1", box) }
    }
}
