# Android development checkpoint

**Status:** ARM64 native build verified; APK packaging blocked
**Updated:** 1 December 2026

## Scope and architecture

Android is being added as a Tauri 2 target in `src-tauri/gen/android`. The React/TypeScript UI and Rust application services remain shared with desktop. No new product language or separate backend is introduced. Repository restructuring is unnecessary at this stage. This checkpoint covers an installable Android shell and local-only operation; cross-device/cloud synchronization is a later, separately designed phase. iOS is not part of this milestone.

## Implemented in this checkpoint

- Generated the Android Studio/Gradle project using the existing Tauri application identifier.
- Added Android-native secure keyring support for the random SQLCipher database key. The Android keyring stores the secret in app-private SharedPreferences encrypted with a key held by Android Keystore. Key creation and retrieval fail closed. Linux continues using Secret Service; Windows continues using DPAPI.
- Kept the existing SQLCipher and attachment encryption model. Data remains on-device; no sync service was added.

## Build environment and command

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

The Android Gradle wrapper has a 120-second distribution download timeout. The wrapper distribution downloaded successfully, but packaging has not yet completed: Google Maven and Maven Central dependency downloads timed out during Gradle configuration/compilation. The direct Gradle packaging retry bypassed Tauri's native-library symlink by using the already-built `.so`; it still could not resolve the Kotlin/Android Gradle dependencies. This is a network/tooling blocker, not a successful APK build. Android Studio can open `src-tauri/gen/android` directly. Do not commit local SDK paths or signing credentials.

## Verified and still open

- [x] Frontend TypeScript and production bundle build as part of the Android build workflow.
- [x] Rust library cross-compiles for `aarch64-linux-android`, including SQLCipher, app logic, plugins, and `android-native-keyring-store`.
- [x] Desktop Rust regression suite passes: `cargo test --locked --manifest-path src-tauri/Cargo.toml` (121 tests).
- [x] `adb devices -l` confirms no emulator or physical Android device is connected.
- [ ] Gradle APK packaging completion.
- [ ] Install and first-run on an emulator or physical Android device; verify database encryption and Android Keystore persistence across restart.
- [ ] Exercise file picking/import, backup/restore, attachment opening, and offline operation on Android.
- [ ] Review mobile layout and navigation; current screens were primarily designed for desktop widths.
- [ ] Decide Android distribution/signing and update delivery; desktop Tauri updater behavior is not assumed to apply to Android app distribution.
- [ ] Design synchronization separately. Never synchronize by copying the encrypted SQLite database between devices.

No generated or temporary test data should be added to production data directories. The Android `.gitignore` excludes Gradle builds, generated web assets/native libraries, local SDK configuration, and signing files while retaining source project files and Gradle wrapper files.
