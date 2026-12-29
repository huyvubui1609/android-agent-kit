package fixture.counter

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class CounterTest {
    @Test
    fun `increment adds one below the limit`() {
        val counter = Counter(limit = 2)

        assertTrue(counter.increment())
        assertEquals(1, counter.value)
    }

    @Test
    fun `increment stops at the limit`() {
        val counter = Counter(limit = 1)
        counter.increment()

        assertFalse(counter.increment())
        assertEquals(1, counter.value)
    }
}