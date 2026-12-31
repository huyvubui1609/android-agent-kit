package fixture.calculator

object CalculatorBounds {
    fun clamp(value: Int, min: Int, max: Int): Int =
        when {
            value < min -> min
            value > max -> max
            else -> value
        }
}
