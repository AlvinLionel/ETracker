# ETracker Website

Static product landing page in plain HTML, CSS and JavaScript. It has no runtime dependencies and can be hosted on GitHub Pages, Cloudflare Pages, Netlify or any static file host.

## Preview locally

From the repository root, run `npm run dev` and open `http://localhost:5173/web/`.

## Before publishing a release

- Check that the latest release contains the `.exe` and `.msi` filenames linked under `web/index.html`.
- Keep the wording about code signing in sync with the actual release. The current preview installers are unsigned and may show Windows publisher warnings.
- Review the feature and privacy descriptions when app behavior or data handling changes.

The landing page links to the latest GitHub release. It does not collect visitor information or load a third-party analytics script.
