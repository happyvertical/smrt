import java.util.Properties

plugins {
    id("com.android.application")
}

// Written by `smrt-android build`; the defaults let the host compile alone.
val product = Properties().apply {
    rootProject.file("product.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) }
}

val client = product.getProperty("client", "false").toBooleanStrict()
val server = product.getProperty("server", "true").toBooleanStrict()
val cloud = product.getProperty("cloud", "false").toBooleanStrict()
val scanner = !client || product.getProperty("computer", "false").toBooleanStrict()

android {
    buildFeatures { buildConfig = true }
    namespace = "com.happyvertical.smrt.androidhost"
    compileSdk = 36
    val scannerSources = if (scanner) "src/scanner/kotlin" else "src/noScanner/kotlin"
    sourceSets.getByName("main").kotlin.directories.add(file(scannerSources).absolutePath)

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
        manifestPlaceholders["smrtServer"] = server.toString()
        manifestPlaceholders["smrtLocalActivity"] = (client && server).toString()
        buildConfigField("boolean", "SMRT_CLIENT", client.toString())
        buildConfigField("boolean", "SMRT_SERVER", server.toString())
        buildConfigField("boolean", "SMRT_CLOUD", cloud.toString())
        buildConfigField("String", "SMRT_CLIENT_SITE", "\"${product.getProperty("CLOUD_HOME", "")}\"")
        if (cloud) {
            manifestPlaceholders["cloudHost"] = product.getProperty("cloudHost")
            manifestPlaceholders["cloudPath"] = product.getProperty("cloudPath")
            for (field in listOf("CLOUD_HOME", "CLOUD_SIGN_IN", "CLOUD_AUTHORIZATION", "CLOUD_CALLBACK")) {
                buildConfigField("String", field, "\"${product.getProperty(field)}\"")
            }
            buildConfigField("int", "CLOUD_LIFETIME_SECONDS", product.getProperty("CLOUD_LIFETIME_SECONDS"))
        }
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
    androidResources {
        noCompress += "zip"
        // Keep frontend output such as SvelteKit's _app directory.
        if (client) ignoreAssetsPattern = "!.svn:!.git:!.ds_store:!*.scc:.*:!CVS:!thumbs.db:!picasa.ini:!*~"
    }

    // JDK HttpURLConnection strips Origin unless restricted headers are enabled for JVM loopback tests.
    testOptions {
        unitTests.all {
            it.systemProperty("sun.net.http.allowRestrictedHeaders", "true")
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.webkit:webkit:1.14.0")
    // Only for scanning a computer's code: the versions of packages/smrt-android.
    // AndroidX is Apache-2.0. ML Kit is under Google's own terms.
    if (scanner) {
        implementation("androidx.annotation:annotation-experimental:1.4.1")
        implementation("androidx.lifecycle:lifecycle-runtime:2.10.0")
        implementation("androidx.camera:camera-camera2:1.6.2")
        implementation("androidx.camera:camera-lifecycle:1.6.2")
        implementation("androidx.camera:camera-view:1.6.2")
        implementation("com.google.mlkit:barcode-scanning:17.3.0")
    }
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
}
