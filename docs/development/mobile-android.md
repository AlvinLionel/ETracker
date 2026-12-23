# Android development checkpoint

**Status:** Signed Android release APK published with v0.2.3 and available through the website; physical ARM64 device checks remain
**Updated:** 23 December 2026

## Scope and architecture

Android is a Tauri 2 target in `src-tauri/gen/android`. The React/TypeScript UI and Rust application services are shared with desktop. No separate backend is introduced. This checkpoint covers an installable Android app and local-only operation; device synchronization is not implemented. A future local-network sync direction is documented in the [offline device sync design](../offline-device-sync-design.md). iOS is not part of this milestone.

## Release distribution and installation

The release workflow builds and signs an ARM64 APK using the Android keystore secrets, then uploads it to the selected GitHub release draft. The owner must publish the draft before it appears in the website's latest-release download lookup. The website's Android option downloads the `.apk` from the latest published release. Android users install it directly by opening the downloaded APK and approving the device's “install unknown apps” prompt if shown. This is not a Google Play distribution; Android updates are installed manually from a later published APK, not through the desktop Tauri updater.

The release APK targets Android 7.0 (API 24) and newer and ARM64 devices. GitHub Actions expects `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`; keep the keystore and secret values outside the repository.

## Implemented in this checkpoint

### Follow-up verification — 23 December 2026

- The Android Kotlin source set, including the native WindowInsets bridge, compiles successfully with `:app:compileArm64DebugKotlin` using the local Gradle cache.
- A full x86_64 debug APK build was attempted through the Tauri Android build command. Frontend compilation succeeded, but Rust Android cross-compilation stopped because `tauri-plugin-barcode-scanner 2.5.3` was not cached and network access to crates.io was unavailable. No updated APK was produced or installed; system-bar, picker, and QR flows remain unverified on-device.

- Generated the Android Studio/Gradle project using the existing Tauri application identifier.
- Added Android-native secure keyring support for the random SQLCipher database key. The Android keyring stores the secret in app-private SharedPreferences encrypted with a key held by Android Keystore. Key creation and retrieval fail closed. Linux continues using Secret Service; Windows continues using DPAPI.
- Added an opt-in Android-only setting for scheduled subscription reminders. The preference is separate from the existing in-app reminder setting and defaults off. Notification text is generic and does not expose subscription names or amounts; reminders are scheduled for the local morning before a due date (or the due-date morning when that time has passed). Subscription changes, settings saves, restore, and reset reconcile the pending schedule.
- Kept the existing SQLCipher and attachment encryption model. Data remains on-device; no sync service was added.

## Build environment and command

> The commands and SDK/NDK paths in this section record one Windows development host as of December 2026. They are host-specific troubleshooting notes, not general prerequisites; use the hosted release workflow as the source for current release-package verification.

Install Android Studio's Android SDK Platform, Android SDK Command-line Tools, Platform Tools, and NDK. Set `JAVA_HOME` to Android Studio's `jbr`, and `ANDROID_HOME` / `ANDROID_SDK_ROOT` to the installed SDK. Tauri's Android targets were initialized with `tauri android init --skip-targets-install --ci`; Rust Android targets must also be installed for the chosen device architecture.

On the current Windows development machine the NDK is 30.0.16248370 and the successful ARM64 Rust compile required MSYS2 make/Perl and the NDK clang wrapper. The exact working Rust command was:

```powershell
$env:NDK_HOME = Join-Path $env:ANDROID_HOME 'ndk\30.0.16248370'
$ndkBin = Join-Path $env:NDK_HOME 'toolchains\llvm\prebuilt\windows-x86_64\bin'
$env:PATH = $ndkBin + ';C:\msys64\usr\bin;' + $env:PATH
$env:PERL = 'perl'
$env:MAKEFLAGS = '-j8'
$env:CC_aarch64_linux_android = 'aarch64-linux-android24-clang.cmd'
$env:AR_aarch64_linux_android = 'llvm-ar.exe'
$env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER = 'aarch64-linux-android24-clang.cmd'
cargo build --package etracker --manifest-path src-tauri/Cargo.toml `
  --target aarch64-linux-android --features tauri/custom-protocol --lib
```

Build the APK after enabling Windows Developer Mode (or granting the build process `SeCreateSymbolicLinkPrivilege`) so Tauri can create its Rust-library symlink:

```powershell
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:NDK_HOME = Join-Path $env:ANDROID_HOME 'ndk\30.0.16248370'
$ndkBin = Join-Path $env:NDK_HOME 'toolchains\llvm\prebuilt\windows-x86_64\bin'
$env:PATH = $ndkBin + ';C:\msys64\usr\bin;' + (Join-Path $env:JAVA_HOME 'bin') + ';' + $env:PATH
$env:PERL = 'perl'
$env:MAKEFLAGS = '-j8'
$env:CC_aarch64_linux_android = 'aarch64-linux-android24-clang.cmd'
$env:AR_aarch64_linux_android = 'llvm-ar.exe'
$env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER = 'aarch64-linux-android24-clang.cmd'
.\node_modules\.bin\tauri.cmd android build --debug --target aarch64 --apk --ci
```

The Android Gradle wrapper has a 120-second distribution download timeout. On this Windows machine, the Tauri CLI packaging command stops when it cannot create a symlink without Developer Mode or `SeCreateSymbolicLinkPrivilege`. The ARM64 Rust library and frontend had already built successfully, so the packaging-only workaround copied the built frontend, Tauri configuration and `.so` into the generated Android app, then ran Gradle directly:

```powershell
$root = (Get-Location).Path
$assets = Join-Path $root 'src-tauri\gen\android\app\src\main\assets'
$jni = Join-Path $root 'src-tauri\gen\android\app\src\main\jniLibs\arm64-v8a'
New-Item -ItemType Directory -Force -Path $assets, $jni | Out-Null
Copy-Item -Path (Join-Path $root 'dist\*') -Destination $assets -Recurse -Force
Copy-Item (Join-Path $root 'src-tauri\tauri.conf.json') (Join-Path $assets 'tauri.conf.json') -Force
Copy-Item (Join-Path $root 'src-tauri\target\aarch64-linux-android\debug\libetracker_lib.so') `
  (Join-Path $jni 'libetracker_lib.so') -Force
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:PATH = (Join-Path $env:JAVA_HOME 'bin') + ';' + $env:PATH
$env:GRADLE_OPTS = '-Dorg.gradle.internal.http.socketTimeout=600000 -Dorg.gradle.internal.http.connectionTimeout=60000'
Push-Location (Join-Path $root 'src-tauri\gen\android')
try {
  .\gradlew.bat --no-configuration-cache --max-workers=2 `
    :app:assembleArm64Debug -x :app:rustBuildArm64Debug
} finally {
  Pop-Location
}
```

This produced `src-tauri/gen/android/app/build/outputs/apk/arm64/debug/app-arm64-debug.apk` (about 258 MiB). `aapt dump badging` confirmed package `com.etracker.app`, min SDK 24, target SDK 37 and native ABI `arm64-v8a`; `apksigner verify` confirmed the APK signature uses the Android debug certificate. This is a development APK, not a release-signed distribution package. The APK, generated web assets and native library are excluded from Git. Initial Gradle runs timed out fetching Google/Maven dependencies; a retry with longer HTTP timeouts completed. Android Studio can open `src-tauri/gen/android` directly. Do not commit local SDK paths or signing credentials.

## Emulator checkpoint and resume

> Historical, host-specific verification notes from December 2026. The AVD name, drive paths, and emulator state describe one development machine and are not general setup requirements.

An isolated Android 37 x86_64 AVD named `ETracker_API_37` was created at `D:\AndroidAVD\avd\ETracker_API_37.avd` (set `ANDROID_AVD_HOME` to `D:\AndroidAVD\avd` to find it). It booted successfully to Android 17 with ABI `x86_64`, then was shut down cleanly to pause work. The existing `Medium_Phone_API_37.0` AVD was left untouched because its data partition does not fit on the available C: drive.

The x86_64 Rust build and APK assembly are now complete. Rust 1.100.1, NDK 30.0.16248370, MSYS2 Perl/Make and the Rust `x86_64-linux-android` target were restored. The Rust library builds successfully with `C:\msys64\usr\bin` and the NDK clang/`llvm-ar` wrappers on `PATH`.

Direct Gradle assembly produced `src-tauri/gen/android/app/build/outputs/apk/x86_64/debug/app-x86_64-debug.apk` (about 256 MiB). `aapt dump badging` confirmed package `com.etracker.app`, min SDK 24, target SDK 37 and native ABI `x86_64`; `apksigner verify --verbose` confirmed the debug APK signature.

The emulator cold boot, ADB authorization and x86_64 APK installation are verified. The dedicated AVD was wiped only after confirming it contained no ETracker data that needed preserving.

## Verified and still open

### Next mobile stability milestone

UXR-019 tracks an owner-reported layout failure in which the app can cover Android system bars and some actions—especially transaction receipt upload—can collapse or drastically shrink the workspace and make in-app navigation disappear. This app targets API 36, where Android enforces edge-to-edge. The Android activity now reads system-bar and display-cutout WindowInsets and exposes them to the frontend, whose app shell applies the resulting safe-area CSS variables; it also requests keyboard resize behavior. The earlier removal of the explicit edge-to-edge opt-in alone was insufficient on modern Android, so this native inset bridge is the current implementation. Reproduce the reported flow on an Android device or emulator, then verify viewport and navigation after native picker/dialog dismissal, form actions, scrolling, and keyboard open/close in portrait and landscape. Capture device/Android version and pass/fail notes here; see the full acceptance criteria in [implementation progress](implementation-progress.md#next-milestone--mobile-layout-and-interaction-stability).

- [x] Frontend TypeScript and production bundle build as part of the Android build workflow.
- [x] Rust library cross-compiles for `aarch64-linux-android`, including SQLCipher, app logic, plugins, and `android-native-keyring-store`.
- [x] Rust library cross-compiles for `x86_64-linux-android`.
- [x] Desktop Rust regression suite passes: `cargo test --locked --manifest-path src-tauri/Cargo.toml` (134 tests at the latest recorded run; see [implementation progress](implementation-progress.md)).
- [x] ARM64 and x86_64 debug APKs assembled with Gradle; package metadata and debug signatures verified.
- [x] ADB authorization, cold install, first-run startup and process-restart persistence verified on the `ETracker_API_37` x86_64 emulator.
- [x] Fixed Android keyring startup: the app registers the native Android SharedPreferences/Keystore store directly through `keyring-core` instead of the unsupported desktop-oriented keyring `v1` initializer.
- [x] Android attachment selection now opens Tauri `content://` file URIs through the native fs plugin and stores detected PDF/JPEG/PNG bytes through the encrypted attachment repository.
- [x] Android subscription reminders are opt-in, permission-aware, and scheduled through the native notification plugin; unit tests cover date planning, filtering, permission handling, and replacing only this feature's pending notifications.
- [ ] Build and exercise the notification permission prompt, scheduling, delivery while the app is closed, and reboot restoration on an Android device/emulator.
- [x] Offline app launch verified with emulator Wi-Fi and mobile data disabled.
- [ ] Exercise native file picker/import, backup/restore and attachment opening end-to-end on Android; the repository and native URI support are implemented, but emulator WebView automation remains incomplete.
- [ ] Complete the Android screen-by-screen visual and navigation audit. Compact navigation, safe-area handling, responsive breakpoints and horizontally scrollable tables are implemented, but physical-device visual verification is incomplete.
- [x] Direct GitHub Releases APK distribution selected and configured. The hosted release workflow built the signed ARM64 APK and verified its release assets; it uploads to a draft which must be published before public downloads work.
- [ ] Verify signed release APK installation and upgrade on a physical ARM64 Android device; emulator/debug verification does not replace this check.
- Android is not currently distributed through Google Play or Android App Bundles. Updates are manual APK installs; the desktop Tauri updater does not manage Android updates.
- [ ] Complete device sync after the initial pairing slice. Desktop QR invitation display, Android camera scanning, and secure metadata-count preview are implemented, but no financial records are exchanged. Add reviewed record matching, conflicts, durable change tracking, atomic local apply and retry/recovery, then verify on supported devices (OW-013). Never synchronize by copying the encrypted SQLite database between devices.

For sync implementation, Android should keep QR scanning, temporary TCP/TLS client behavior, inventory exchange, preview/resolve UI, and network interruption handling in native/Rust application code or an appropriately reviewed Tauri bridge. The webview CSP must remain restrictive. Android-specific verification must include foreground/background interruption, QR and camera permissions, network connectivity, SQLCipher/keyring availability, and physical-device retry after a one-sided commit.

No generated or temporary test data should be added to production data directories. The Android `.gitignore` excludes Gradle builds, generated web assets/native libraries, local SDK configuration, and signing files while retaining source project files and Gradle wrapper files.
