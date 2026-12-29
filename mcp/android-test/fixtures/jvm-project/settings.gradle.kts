// Fixture for the android-test MCP server: a small Kotlin/JVM build.
// It needs a JDK but no Android SDK.
pluginManagement {
    repositories {
        gradlePluginPortal()
        mavenCentral()
    }
}

dependencyResolutionManagement {
    repositories {
        mavenCentral()
    }
}

rootProject.name = "jvm-project"

include(":calculator")
include(":text:greeter")