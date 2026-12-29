package fixture.calculator

class Calculator {
    fun add(left: Int, right: Int): Int = left + right

    fun divide(dividend: Int, divisor: Int): Int {
        require(divisor != 0) { "divisor must not be zero" }
        return dividend / divisor
    }

    // Deliberately untested, so that coverage of this module stays below 100%.
    fun clamp(value: Int, min: Int, max: Int): Int =
        when {
            value < min -> min
            value > max -> max
            else -> value
        }
}