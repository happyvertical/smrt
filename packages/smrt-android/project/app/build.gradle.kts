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
// Exercise all native adapters in the repository. Staged builds opt in separately.
val checkout = !rootProject.file("product.properties").exists()
val pairedRoutes = product.getProperty("pairedRoutes", "")
val paired = checkout || (client && pairedRoutes.isNotEmpty())
val serverApi = checkout || (client && product.getProperty("serverApi", "false").toBooleanStrict())
val scanner = checkout || product.getProperty("computer", "false").toBooleanStrict()
val adapters = if (checkout) listOf("barcode", "speech", "nano")
    else product.getProperty("adapters", "").split(",").filter { it.isNotEmpty() }

android {
    buildFeatures { buildConfig = true }
    namespace = "com.happyvertical.smrt.androidhost"
    compileSdk = 36
    val scannerSources = if (scanner) "src/scanner/kotlin" else "src/noScanner/kotlin"
    sourceSets.getByName("main").kotlin.directories.add(file(scannerSources).absolutePath)

    if (paired || serverApi) sourceSets.getByName("main").kotlin.directories.add(file("src/mobileApi/kotlin").absolutePath)
    val serverSources = if (serverApi) "src/server/kotlin" else "src/noServer/kotlin"
    sourceSets.getByName("main").kotlin.directories.add(file(serverSources).absolutePath)
    if (serverApi) sourceSets.getByName("test").kotlin.directories.add(file("src/server/test").absolutePath)

    val pairedSources = if (paired) "src/paired/kotlin" else "src/noPaired/kotlin"
    sourceSets.getByName("main").kotlin.directories.add(file(pairedSources).absolutePath)
    if (paired) sourceSets.getByName("test").kotlin.directories.add(file("src/paired/test").absolutePath)

    for (adapter in adapters) {
        sourceSets.getByName("main").kotlin.directories.add(file("src/$adapter/kotlin").absolutePath)
        sourceSets.getByName("test").kotlin.directories.add(file("src/$adapter/test").absolutePath)
    }

    // Only the source checkout has the cross-platform conformance tests.
    if (checkout) {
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
        require(pairedRoutes.all { it in "abcdefghijklmnopqrstuvwxyz0123456789/-," })
        buildConfigField("String", "SMRT_PAIRED_ROUTES", "\"$pairedRoutes\"")
        buildConfigField("boolean", "SMRT_SERVER_API", serverApi.toString())
        buildConfigField("boolean", "SMRT_SERVER", server.toString())
        buildConfigField("boolean", "SMRT_CLOUD", cloud.toString())
        buildConfigField("String", "SMRT_CLIENT_SITE", "\"${product.getProperty("CLOUD_HOME", "")}\"")
        if (cloud) {
            manifestPlaceholders["cloudHost"] = product.getProperty("cloudHost")
            manifestPlaceholders["cloudPath"] = product.getProperty("cloudPath")
            for (field in listOf("CLOUD_HOME", "CLOUD_SIGN_IN", "CLOUD_AUTHORIZATION", "CLOUD_CALLBACK", "CLOUD_EMAIL_SIGN_IN")) {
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
            if (checkout && project.hasProperty("pairedDesktopTest")) {
                it.systemProperty("smrt.pairedDesktop", rootProject.file("../test/paired-desktop.mjs").absolutePath)
                it.outputs.upToDateWhen { false }
            }
            it.systemProperty("sun.net.http.allowRestrictedHeaders", "true")
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.webkit:webkit:1.14.0")
    // Pairing and native barcode analysis share one copy of the camera stack.
    // AndroidX is Apache-2.0. ML Kit is under Google's own terms.
    if (scanner || "barcode" in adapters) {
        implementation("androidx.annotation:annotation-experimental:1.4.1")
        implementation("androidx.lifecycle:lifecycle-runtime:2.10.0")
        implementation("androidx.camera:camera-camera2:1.6.2")
        implementation("androidx.camera:camera-lifecycle:1.6.2")
        implementation("androidx.camera:camera-view:1.6.2")
        implementation("com.google.mlkit:barcode-scanning:17.3.0")
    }
    if (paired || serverApi) implementation("com.squareup.okhttp3:okhttp:4.12.0")
    if ("speech" in adapters) implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    if ("nano" in adapters) implementation("com.google.mlkit:genai-prompt:1.0.0-beta4")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
}
