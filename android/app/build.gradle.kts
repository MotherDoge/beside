import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Where the server lives:  ./gradlew bundleRelease -PtapalongServer=https://…
val server = providers.gradleProperty("tapalongServer").orElse("http://10.0.2.2:8787").get()
val keys = Properties().apply { rootProject.file("keystore.properties").takeIf { it.exists() }?.inputStream()?.use(::load) }

android {
    namespace = "app.tapalong.helper"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.tapalong.helper"
        minSdk = 26
        targetSdk = 36
        versionCode = (findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = "0.1.0"
        buildConfigField("String", "SERVER", "\"$server\"")
        manifestPlaceholders["cleartext"] = "${server.startsWith("http://")}"
    }
    signingConfigs {
        if (keys.isNotEmpty()) create("release") {
            storeFile = rootProject.file(keys.getProperty("file")); storePassword = keys.getProperty("storePassword")
            keyAlias = keys.getProperty("alias"); keyPassword = keys.getProperty("keyPassword")
        }
    }
    buildTypes {
        // Test builds ask for a server address, which may be a computer at home.
        debug { manifestPlaceholders["cleartext"] = "true" }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }
    // Every language goes to every phone: the person may pick one the phone itself is not set to.
    bundle { language { enableSplit = false } }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    lint { ignoreTestSources = true; checkReleaseBuilds = true }
    testOptions { unitTests.isIncludeAndroidResources = true }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.16")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
}

/** The words live in shared/strings. The app reads them all; Android itself needs two of them for its settings page. */
abstract class Words : DefaultTask() {
    @get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE) abstract val from: DirectoryProperty
    @get:OutputDirectory abstract val assets: DirectoryProperty
    @get:OutputDirectory abstract val res: DirectoryProperty
    @TaskAction fun run() {
        val into = assets.get().asFile.apply { deleteRecursively() }.resolve("strings").apply { mkdirs() }
        val values = res.get().asFile.apply { deleteRecursively() }
        val old = mapOf("he" to "iw", "id" to "in", "zh-Hant" to "b+zh+Hant")
        from.get().asFile.listFiles { f -> f.extension == "json" }!!.forEach { f ->
            f.copyTo(into.resolve(f.name))
            @Suppress("UNCHECKED_CAST") val words = JsonSlurper().parse(f, "UTF-8") as Map<String, String>
            val name = f.nameWithoutExtension
            val dir = values.resolve(if (name == "en") "values" else "values-${old[name] ?: name}").apply { mkdirs() }
            fun safe(s: String) = s.replace("\\", "\\\\").replace("&", "&amp;").replace("<", "&lt;").replace("'", "\\'").replace("\"", "\\\"")
            dir.resolve("words.xml").writeText("<resources>\n" + listOf("bubble_label", "access_description").joinToString("") { "    <string name=\"$it\">${safe(words.getValue(it))}</string>\n" } + "</resources>\n")
        }
    }
}
androidComponents.onVariants { v ->
    val words = tasks.register<Words>("words${v.name.replaceFirstChar(Char::uppercase)}") { from.set(rootProject.file("../shared/strings")) }
    v.sources.assets?.addGeneratedSourceDirectory(words, Words::assets)
    v.sources.res?.addGeneratedSourceDirectory(words, Words::res)
}
