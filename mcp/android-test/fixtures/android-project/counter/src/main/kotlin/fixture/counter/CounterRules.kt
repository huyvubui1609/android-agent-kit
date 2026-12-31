package fixture.counter

object CounterRules {
    fun atLimit(value: Int, limit: Int): Boolean = value >= limit
}
