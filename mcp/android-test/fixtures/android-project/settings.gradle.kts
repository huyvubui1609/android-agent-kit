// Fixture for the android-test MCP server: a small Android library with two
// product flavors. It needs a JDK and the Android SDK.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "android-project"

include(":counter")