plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

fun site(name: String, fallback: String) = providers.gradleProperty("site2tv.$name").getOrElse(fallback)

// Site address, artwork and network rules. The CLI writes these; `dev` points at the test site.
val generated = rootDir.resolve(site("generated", "dev"))
val keystore = providers.environmentVariable("SITE2TV_KEYSTORE").orNull

android {
    namespace = "tv.site2.shell"
    compileSdk { version = release(37) { minorApiLevel = 2 } }

    defaultConfig {
        applicationId = site("applicationId", "tv.site2.dev")
        minSdk = 24
        targetSdk = 36
        versionCode = site("versionCode", "1").toInt()
        versionName = site("versionName", "0.1.0")
        resValue("string", "app_name", site("name", "site2tv dev"))
    }
    sourceSets["main"].apply {
        assets.srcDir(generated.resolve("assets"))
        res.srcDir(generated.resolve("res"))
    }
    buildTypes["release"].apply {
        // Compose and Media3 are big, and an app uses little of them.
        isMinifyEnabled = true
        isShrinkResources = true
        proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
    }
    if (keystore != null) {
        // Passwords come from the environment so they never show up in process listings.
        signingConfigs.create("site2tv") {
            storeFile = file(keystore)
            storePassword = providers.environmentVariable("SITE2TV_KEY_PASSWORD").get()
            keyAlias = "site2tv"
            keyPassword = storePassword
        }
        buildTypes["release"].signingConfig = signingConfigs["site2tv"]
    }
    buildFeatures {
        resValues = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.15.0")
    // Home screen
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.tv:tv-material:1.1.0")
    implementation("io.coil-kt.coil3:coil-compose:3.7.0")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.7.0")
    // Native player
    implementation("androidx.media3:media3-exoplayer:1.11.2")
    implementation("androidx.media3:media3-exoplayer-hls:1.11.2")
    implementation("androidx.media3:media3-exoplayer-dash:1.11.2")
    implementation("androidx.media3:media3-ui:1.11.2")
    testImplementation("junit:junit:4.13.2")
    // Android's own JSON classes are empty stubs in unit tests.
    testImplementation("org.json:json:20261213")
}
