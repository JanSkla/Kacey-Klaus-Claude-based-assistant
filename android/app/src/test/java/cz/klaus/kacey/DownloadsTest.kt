package cz.klaus.kacey

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The name a downloaded file is saved under (Downloads.nameOf). */
class DownloadsTest {
    @Test fun theServersNameComesFirst() {
        assertEquals("Účet červenec.pdf", Downloads.nameOf("attachment; filename=\"?et ?ervenec.pdf\"; filename*=UTF-8''%C3%9A%C4%8Det%20%C4%8Dervenec.pdf", "jiny.pdf", "https://k/api/storage/a1/download"))
        assertEquals("plan.txt", Downloads.nameOf("attachment; filename=\"plan.txt\"", null, "https://k/x"))
        assertEquals("plan.txt", Downloads.nameOf("attachment; filename=plan.txt", null, "https://k/x"))
        assertEquals("a\"b.txt".replace('"', '_'), Downloads.nameOf("attachment; filename=\"a\\\"b.txt\"", null, "https://k/x"))
        assertEquals("1+1.txt", Downloads.nameOf("inline; filename*=UTF-8''1+1.txt", null, "https://k/x"))
    }

    @Test fun thenTheLinksThenTheAddress() {
        assertEquals("fotka.jpg", Downloads.nameOf(null, "fotka.jpg", "https://k/media/abc.jpg"))
        assertEquals("abc č.jpg", Downloads.nameOf(null, "", "https://k/media/abc%20%C4%8D.jpg?v=2#x"))
        assertEquals("soubor", Downloads.nameOf(null, null, ""))
    }

    @Test fun nothingEscapesTheFolder() {
        assertEquals("_.._etc_hosts", Downloads.nameOf("attachment; filename=\"../../etc/hosts\"", null, ""))
        assertEquals("env", Downloads.nameOf(null, ".env", ""))
        val long = Downloads.nameOf(null, "x".repeat(400) + ".pdf", "")
        assertTrue(long.length <= 120 && long.endsWith(".pdf"))
    }
}
