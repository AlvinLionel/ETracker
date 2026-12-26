import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

async function findSignedArtifact(directory, extension) {
  const files = (await readdir(directory)).sort();
  const artifacts = files.filter((name) => name.endsWith(extension));
  if (artifacts.length !== 1) {
    throw new Error(`Expected exactly one ${extension} artifact in ${directory}.`);
  }
  const artifact = artifacts[0];
  const signaturePath = resolve(directory, `${artifact}.sig`);
  let signature;
  try {
    signature = (await readFile(signaturePath, "utf8")).trim();
  } catch {
    throw new Error(`The signature for ${artifact} is missing or unreadable.`);
  }
  if (!signature) throw new Error(`The signature for ${artifact} is empty.`);
  return { artifact, signature };
}

export async function mergeLinuxUpdaterManifest({
  manifestPath,
  debDirectory,
  appImageDirectory,
  repository,
  tag,
  releasePath,
}) {
  if (!/^[^/]+\/[^/]+$/.test(repository)) throw new Error("The GitHub repository name is invalid.");
  if (!tag || tag.includes("/")) throw new Error("The release tag is invalid.");

  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (!manifest.version || !manifest.platforms || typeof manifest.platforms !== "object") {
    throw new Error("The Windows updater manifest is missing its version or platform entries.");
  }
  if (!Object.keys(manifest.platforms).some((platform) => platform.startsWith("windows-x86_64"))) {
    throw new Error("The Windows updater manifest does not contain a Windows x64 entry.");
  }
  const release = JSON.parse(await readFile(releasePath, "utf8"));
  if (!Array.isArray(release.assets)) {
    throw new Error("The GitHub release metadata does not contain its assets.");
  }

  const [deb, appImage] = await Promise.all([
    findSignedArtifact(debDirectory, ".deb"),
    findSignedArtifact(appImageDirectory, ".AppImage"),
  ]);
  const releaseBase = `https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}`;
  const apiAssetPrefix = `https://api.github.com/repos/${repository}/releases/assets/`;
  const assetsById = new Map(
    release.assets
      .filter((asset) => Number.isInteger(asset.id) && typeof asset.name === "string")
      .map((asset) => [String(asset.id), asset.name]),
  );
  for (const platform of Object.values(manifest.platforms)) {
    if (typeof platform.url !== "string" || !platform.url.startsWith(apiAssetPrefix)) continue;
    const assetId = platform.url.slice(apiAssetPrefix.length);
    const assetName = assetsById.get(assetId);
    if (!/^\d+$/.test(assetId) || !assetName) {
      throw new Error(`The Windows updater asset ${assetId} is missing from the GitHub release metadata.`);
    }
    platform.url = `${releaseBase}/${encodeURIComponent(assetName)}`;
  }
  manifest.platforms["linux-x86_64-deb"] = {
    url: `${releaseBase}/${encodeURIComponent(basename(deb.artifact))}`,
    signature: deb.signature,
  };
  manifest.platforms["linux-x86_64-appimage"] = {
    url: `${releaseBase}/${encodeURIComponent(basename(appImage.artifact))}`,
    signature: appImage.signature,
  };

  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [manifestPath, debDirectory, appImageDirectory, repository, tag, releasePath] = process.argv.slice(2);
  if (![manifestPath, debDirectory, appImageDirectory, repository, tag, releasePath].every(Boolean)) {
    throw new Error("Usage: node merge-linux-updater-manifest.mjs <manifest> <deb-dir> <appimage-dir> <owner/repo> <tag> <release-metadata>");
  }
  await mergeLinuxUpdaterManifest({ manifestPath, debDirectory, appImageDirectory, repository, tag, releasePath });
}
