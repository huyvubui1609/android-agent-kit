plugins {
    kotlin("jvm")
    // This module applies Kover itself. The greeter module does not, so that the
    // fixture covers both ways the server gets a coverage report.
    id("org.jetbrains.kotlinx.kover")
}

dependencies {
    testImplementation(platform("org.junit:junit-bom:5.14.5"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
}