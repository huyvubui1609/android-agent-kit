package fixture.calculator

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class CalculatorControlTest {
    @Test
    fun `unrelated test passes`() {
        assertEquals(2, CalculatorConstants.ZERO + 2)
    }
}
