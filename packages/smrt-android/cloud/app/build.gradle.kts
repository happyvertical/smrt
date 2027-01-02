import java.util.Properties

plugins {
    id("com.android.application")
}

// Staged with only the Gradle wrapper, root build and common icon/theme resources.
val productFile = rootProject.file("product.properties")
val product = Properties().apply {
    (if (productFile.exists()) productFile else rootProject.file("defaults.properties"))
        .inputStream().use { load(it) }
}

android {
    namespace = "com.happyvertical.smrt.androidcloud"
    compileSdk = 36
    buildFeatures { buildConfig = true }

    // Only the source checkout has placeholder resources and cross-platform tests.
    if (!productFile.exists()) {
        val parity = rootProject.file("../../smrt-mobile/test/parity")
        sourceSets.getByName("main").res.directories.add(
            rootProject.file("../project/app/src/main/res").absolutePath,
        )
        sourceSets.getByName("test") {
            kotlin.directories.add(rootProject.file("../test/parity/cloud").absolutePath)
            resources.directories.add(parity.resolve("fixtures").absolutePath)
        }
    }

    defaultConfig {
        applicationId = product.getProperty("applicationId")
        minSdk = 29
        targetSdk = 36
        versionCode = product.getProperty("versionCode").toInt()
        versionName = product.getProperty("versionName")
        buildConfigField("boolean", "SMRT_CLIENT", "false")
        manifestPlaceholders["cloudHost"] = product.getProperty("cloudHost")
        manifestPlaceholders["cloudPath"] = product.getProperty("cloudPath")
        for (field in listOf("CLOUD_HOME", "CLOUD_SIGN_IN", "CLOUD_AUTHORIZATION", "CLOUD_CALLBACK", "CLOUD_EMAIL_SIGN_IN")) {
            buildConfigField("String", field, "\"${product.getProperty(field)}\"")
        }
        buildConfigField("int", "CLOUD_LIFETIME_SECONDS", product.getProperty("CLOUD_LIFETIME_SECONDS"))
    }

    buildTypes {
        release {
            isDebuggable = false
            signingConfig = null // Signing belongs to the app's separate release step.
        }
        debug { applicationIdSuffix = ".dev" }
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
}
