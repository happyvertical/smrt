import java.util.Properties

plugins {
    id("com.android.application")
}

// Written by `smrt-android build`; the defaults let the host compile alone.
val product = Properties().apply {
    rootProject.file("product.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) }
}

android {
    namespace = "com.happyvertical.smrt.androidhost"
    compileSdk = 36

    // Only the source checkout has the cross-platform conformance tests.
    if (!rootProject.file("product.properties").exists()) {
        val parity = rootProject.file("../../smrt-mobile/test/parity")
        sourceSets.getByName("test") {
            kotlin.directories.add(rootProject.file("../test/parity/host").absolutePath)
            resources.directories.add(parity.resolve("fixtures").absolutePath)
        }
    }

    defaultConfig {
        applicationId = product.getProperty("applicationId", "com.happyvertical.smrt.androidhost")
        minSdk = 29
        targetSdk = 36
        versionCode = product.getProperty("versionCode", "1").toInt()
        versionName = product.getProperty("versionName", "0.0.0")
        ndk { abiFilters += "arm64-v8a" }
        manifestPlaceholders["smrtComputer"] = product.getProperty("computer", "false")
    }

    buildTypes {
        release {
            isDebuggable = false
            signingConfig = null // Signing belongs to the app's separate release step.
        }
        debug {
            // Never clashes with, or reads the data of, a released app.
            applicationIdSuffix = ".dev"
        }
    }

    // Already a compressed archive.
    androidResources { noCompress += "zip" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.webkit:webkit:1.14.0")
    // Only for scanning a computer's code: the versions of packages/smrt-android.
    // AndroidX is Apache-2.0. ML Kit is under Google's own terms.
    implementation("androidx.annotation:annotation-experimental:1.4.1")
    implementation("androidx.lifecycle:lifecycle-runtime:2.10.0")
    implementation("androidx.camera:camera-camera2:1.6.2")
    implementation("androidx.camera:camera-lifecycle:1.6.2")
    implementation("androidx.camera:camera-view:1.6.2")
    implementation("com.google.mlkit:barcode-scanning:17.3.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
}
