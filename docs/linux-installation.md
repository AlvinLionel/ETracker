# ETracker on Linux

Linux x64 `.deb` and AppImage packages have been built and verified in hosted release workflows, and the latest published release includes both formats. Native Linux desktop installation, runtime, dialogs, keyring integration and updater behavior still need verification before Linux can be treated as fully release-verified.

Local verification on Ubuntu 24.04 under WSL passed: both packages built; the `.deb` installed; and both packaged apps opened with a test GNOME Secret Service keyring under a virtual display, creating encrypted databases. The AppImage runtime and updater bundle markers were also checked. This does not replace checks on a native Linux desktop; native dialogs, desktop keyring integration, upgrades and updater installation remain unverified.

## Choose a package

- **Debian or Ubuntu:** use the `.deb` package. It registers ETracker with the desktop and asks the package manager to install its declared system dependencies.
- **Other compatible desktop distributions:** try the AppImage. It can run without a package install, but still depends on compatible system libraries. If it reports that FUSE is missing, install your distribution's FUSE 2 compatibility package or use the `.deb` on a supported Debian-based system.

Both packages are x64 builds. They are produced on Ubuntu 22.04 to provide an older glibc baseline. This does not guarantee compatibility with every distribution or desktop environment. See [Tauri's Debian packaging](https://v2.tauri.app/distribute/debian/) and [AppImage notes](https://v2.tauri.app/distribute/appimage/) for platform limitations.

## Install the Debian package

Download the `.deb` file from a published ETracker release, open a terminal in its download folder, and run:

```sh
sudo apt install ./*.deb
```

Then start **ETracker** from the **Finance** section of the desktop applications menu. The package manager installs declared dependencies and may request your administrator password.

## Run the AppImage

Download the `.AppImage` file, open a terminal in its folder, and run:

```sh
chmod +x ./*.AppImage
./*.AppImage
```

Keep the AppImage in a folder that your Linux user can write to if you want in-app updates to replace it. An AppImage stored in a system-owned directory may not be writable for updates.

## Local data and the desktop keyring

ETracker encrypts its database with SQLCipher. Linux stores the database key in the signed-in user's Secret Service keyring, commonly provided by GNOME Keyring or KWallet. The keyring must be available and unlocked when ETracker starts. If it is unavailable, ETracker stops rather than creating a new key that could make an existing database unreadable.

Keep the Linux user profile and keyring intact. If you move to another computer or operating system, create an encrypted ETracker backup and restore it there. A missing or deleted keyring entry cannot be recovered from the database alone.

## Updates

The signed update manifest includes Linux `.deb` and AppImage packages. After the updater reports success, close and reopen ETracker to use the installed version. A Debian package update may require system authorization. Linux update behavior still needs desktop verification before it is treated as a release-ready path.
