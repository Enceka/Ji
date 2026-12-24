plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

val designAssets = layout.buildDirectory.dir("generated/jiDesign")
val copyDesignTokens by tasks.registering(Sync::class) {
    from(rootProject.file("../../spec/design-tokens.json"))
    into(designAssets)
}

android {
    sourceSets["main"].assets.directories.add(designAssets.get().asFile.path)
    namespace = "app.ji"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.ji.native"
        minSdk = 26
        targetSdk = 36
        versionCode = 2
        versionName = "2.0.0"
        resourceConfigurations += listOf("zh", "zh-rCN")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // Use debug signing key for local release APK testing when no keystore is configured
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
    }

    packaging {
        resources {
            excludes += listOf(
                "/META-INF/{AL2.0,LGPL2.1}",
                "META-INF/DEPENDENCIES",
                "META-INF/*.kotlin_module"
            )
        }
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

tasks.named("preBuild") {
    dependsOn(copyDesignTokens)
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation(platform("androidx.compose:compose-bom:2025.02.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.health.connect:connect-client:1.1.0")
    implementation("com.google.zxing:core:3.5.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
