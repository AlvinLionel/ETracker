# ETracker Website

Static product landing page in plain HTML, CSS and JavaScript. It has no runtime dependencies. GitHub Actions publishes the contents of this folder to GitHub Pages when website files are pushed to `main`.

## Preview locally

From the repository root, run `npm run dev` and open `http://localhost:5173/web/`.

## Before publishing a release

- Check that the latest release contains Windows `.exe`/`.msi`, Linux `.deb`/`.AppImage`, and Android `.apk` assets. The download buttons resolve versioned filenames from GitHub's public latest-release API; if a requested package is not published yet, the page explains that and keeps the release links available.
- The **Check published downloads** workflow verifies those installer assets after each desktop/Android build and daily. If any are missing from the latest public release, it opens an issue assigned to the repository owner so GitHub can send a notification.
- Keep any code-signing warning in sync with the exact release being promoted; do not carry forward a warning from an older preview without checking the current installer.
- Review the feature and privacy descriptions when app behavior or data handling changes.

## Enable GitHub Pages

In the repository, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**. Then push the website workflow to `main` or run **Actions → Publish website → Run workflow**. The project site address is `https://alvinlionel.github.io/ETracker/` after the first successful deployment.


The landing page fetches public release metadata only after a visitor chooses an installer. Contact and support opens a GitHub issue form; visitors submit through GitHub and must be signed in there. The website does not collect visitor information or load a third-party analytics script.
