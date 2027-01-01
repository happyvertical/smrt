// Source checks use the same plugin pin as the packaged build.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "smrt-android-cloud"
rootProject.buildFileName = "../project/build.gradle.kts"
include(":app")
