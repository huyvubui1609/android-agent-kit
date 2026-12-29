plugins {
    id("com.android.library")
}

android {
    namespace = "fixture.counter"
    compileSdk = 35

    defaultConfig {
        minSdk = 24
    }

    // Two flavors, so that the unit-test tasks carry the flavor in their name:
    // testDemoDebugUnitTest and testFullDebugUnitTest. There is no testDebugUnitTest.
    flavorDimensions += "tier"
    productFlavors {
        create("demo") { dimension = "tier" }
        create("full") { dimension = "tier" }
    }

    testOptions {
        unitTests.all { it.useJUnitPlatform() }
    }
}

dependencies {
    testImplementation(platform("org.junit:junit-bom:5.14.5"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}