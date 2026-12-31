package fixture.counter

class Counter(private val limit: Int) {
    var value: Int = 0
        private set

    fun increment(): Boolean {
        if (CounterRules.atLimit(value, limit)) {
            return false
        }
        value += 1
        return true
    }

    // Deliberately untested, so that coverage of this module stays below 100%.
    fun reset() {
        value = 0
    }
}