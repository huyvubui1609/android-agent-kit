package fixture.greeter

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Disabled
import org.junit.jupiter.api.Test

class GreeterTest {
    private val greeter = Greeter()

    @Test
    fun `greet trims the name`() {
        assertEquals("Hello, Ada!", greeter.greet("  Ada "))
    }

    // Fails on purpose: the fixture needs one failing test.
    @Test
    fun `greet shouts the name`() {
        assertEquals("HELLO, ADA!", greeter.greet("Ada"))
    }

    @Disabled("The fixture needs one skipped test.")
    @Test
    fun `greet supports other languages`() {
        assertEquals("Xin chào, Ada!", greeter.greet("Ada"))
    }
}