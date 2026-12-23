# ETracker Release Notes

**Latest published release checked:** v0.2.3 (7 December 2026)
**Source version:** 0.2.5

This file summarizes published releases and preserves checksums for two historical local builds. Source tags v0.2.4 and v0.2.5 exist, but had no published release entries as of 23 December 2026; their changes are not described as released here. Check [GitHub Releases](https://github.com/AlvinLionel/ETracker/releases) for current published assets.

## v0.2.3 — 7 December 2026

Latest published release. It includes Windows x64 MSI and NSIS installers, Linux x64 `.deb` and AppImage packages, a signed Android ARM64 APK, and signed updater files (12 assets). The release also adds the Android APK download option to the website and improves release-asset verification and updater diagnostics.

See the [v0.2.3 release](https://github.com/AlvinLionel/ETracker/releases/tag/v0.2.3).

## v0.2.2 — 6 December 2026

Published Windows, Linux, and Android packages with signed updater files (12 assets). This release adds opt-in Android subscription notifications and includes improvements to import review, category suggestions, analytics, and journal filtering.

See the [v0.2.2 release](https://github.com/AlvinLionel/ETracker/releases/tag/v0.2.2).

## v0.2.1 — 5 December 2026

Published Windows, Linux, and Android packages with signed updater files (11 assets). This release completes Android secure startup and release packaging.

See the [v0.2.1 release](https://github.com/AlvinLionel/ETracker/releases/tag/v0.2.1).

## v0.2.0 — 2 December 2026

- Added Linux x64 `.deb` and AppImage packages.
- Added statement-balance reconciliation and review of revised statements before posting changes.
- Added local receipt capture that suggests transaction details for user review.
- Improved analytics, charts, category management, exports, and mobile layouts.
- Updated the website with platform-specific downloads and a Linux installation guide.

This release published Windows and Linux packages. Imported and receipt-suggested details still require user review; statement formats other than the supported M-PESA layout may need manual review.

See the [v0.2.0 release](https://github.com/AlvinLionel/ETracker/releases/tag/v0.2.0).

## v0.1.0 — 28 November 2026

First updater-enabled Windows x64 release. It included signed MSI and NSIS installers. ETracker checks for updates at startup and presents available updates in-app.

See the [v0.1.0 release](https://github.com/AlvinLionel/ETracker/releases/tag/v0.1.0).

## Historical local OCR build checksums

These checksums identify unsigned local MSI and NSIS builds made on 8 November 2026 with offline English OCR. They predate transaction attachments, are not the signed v0.1.0 release assets, and are not suitable for current distribution.

- MSI (10.96 MiB), SHA-256: `4AD236B0E168585DB0AC19A43DDAB899DDE3F18C951C7A3239585F2CF2A71658`
- NSIS (9.88 MiB), SHA-256: `124E5D57E3C00991707E3EA0DA73F0006F39531D22FBB27F0E918B912C86F366`
