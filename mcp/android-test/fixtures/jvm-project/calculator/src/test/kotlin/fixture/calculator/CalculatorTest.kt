package fixture.calculator

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test

class CalculatorTest {
    private val calculator = Calculator()

    @Test
    fun `add returns the sum`() {
        assertEquals(5, calculator.add(2, 3))
    }

    @Test
    fun `divide returns the quotient`() {
        assertEquals(4, calculator.divide(12, 3))
    }

    @Test
    fun `divide rejects a zero divisor`() {
        assertThrows(IllegalArgumentException::class.java) { calculator.divide(1, 0) }
    }
}