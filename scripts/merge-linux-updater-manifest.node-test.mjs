import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { mergeLinuxUpdaterManifest } from "./merge-linux-updater-manifest.mjs";

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), "etracker-linux-release-"));
  const debDirectory = join(root, "deb");
  const appImageDirectory = join(root, "appimage");
  await mkdir(debDirectory);
  await mkdir(appImageDirectory);
  await writeFile(join(debDirectory, "etracker_0.1.0_amd64.deb"), "package");
  await writeFile(join(debDirectory, "etracker_0.1.0_amd64.deb.sig"), "deb-signature\n");
  await writeFile(join(appImageDirectory, "ETracker_0.1.0_amd64.AppImage"), "package");
  await writeFile(join(appImageDirectory, "ETracker_0.1.0_amd64.AppImage.sig"), "appimage-signature\n");
  const manifestPath = join(root, "latest.json");
  const windowsManifest = {
    version: "0.1.0",
    notes: "Release notes",
    pub_date: "2026-11-30T00:00:00Z",
    platforms: {
      "windows-x86_64": { url: "https://api.github.com/repos/AlvinLionel/ETracker/releases/assets/101", signature: "windows-signature" },
      "windows-x86_64-nsis": { url: "https://api.github.com/repos/AlvinLionel/ETracker/releases/assets/101", signature: "windows-signature" },
      "windows-x86_64-msi": { url: "https://api.github.com/repos/AlvinLionel/ETracker/releases/assets/102", signature: "msi-signature" },
    },
  };
  await writeFile(manifestPath, JSON.stringify(windowsManifest));
  const releasePath = join(root, "release.json");
  await writeFile(releasePath, JSON.stringify({
    assets: [
      { id: 101, name: "ETracker_0.1.0_x64-setup.exe" },
      { id: 102, name: "ETracker_0.1.0_x64_en-US.msi" },
    ],
  }));
  return { root, manifestPath, debDirectory, appImageDirectory, windowsManifest, releasePath };
}

test("merges signed Linux bundle targets without removing Windows release metadata", async () => {
  const fixture = await createFixture();
  try {
    const manifest = await mergeLinuxUpdaterManifest({
      manifestPath: fixture.manifestPath,
      debDirectory: fixture.debDirectory,
      appImageDirectory: fixture.appImageDirectory,
      repository: "AlvinLionel/ETracker",
      tag: "v0.1.0",
      releasePath: fixture.releasePath,
    });

    assert.equal(manifest.version, fixture.windowsManifest.version);
    assert.equal(manifest.notes, fixture.windowsManifest.notes);
    assert.deepEqual(manifest.platforms["windows-x86_64"], {
      url: "https://github.com/AlvinLionel/ETracker/releases/download/v0.1.0/ETracker_0.1.0_x64-setup.exe",
      signature: "windows-signature",
    });
    assert.deepEqual(manifest.platforms["windows-x86_64-nsis"], manifest.platforms["windows-x86_64"]);
    assert.deepEqual(manifest.platforms["windows-x86_64-msi"], {
      url: "https://github.com/AlvinLionel/ETracker/releases/download/v0.1.0/ETracker_0.1.0_x64_en-US.msi",
      signature: "msi-signature",
    });
    assert.deepEqual(manifest.platforms["linux-x86_64-deb"], {
      url: "https://github.com/AlvinLionel/ETracker/releases/download/v0.1.0/etracker_0.1.0_amd64.deb",
      signature: "deb-signature",
    });
    assert.deepEqual(manifest.platforms["linux-x86_64-appimage"], {
      url: "https://github.com/AlvinLionel/ETracker/releases/download/v0.1.0/ETracker_0.1.0_amd64.AppImage",
      signature: "appimage-signature",
    });
    assert.deepEqual(JSON.parse(await readFile(fixture.manifestPath, "utf8")), manifest);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("rejects Windows updater asset IDs missing from the release metadata", async () => {
  const fixture = await createFixture();
  try {
    await writeFile(fixture.releasePath, JSON.stringify({ assets: [] }));
    await assert.rejects(
      mergeLinuxUpdaterManifest({
        manifestPath: fixture.manifestPath,
        debDirectory: fixture.debDirectory,
        appImageDirectory: fixture.appImageDirectory,
        repository: "AlvinLionel/ETracker",
        tag: "v0.1.0",
        releasePath: fixture.releasePath,
      }),
      /missing from the GitHub release metadata/,
    );
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("rejects unsigned package artifacts", async () => {
  const fixture = await createFixture();
  try {
    await rm(join(fixture.debDirectory, "etracker_0.1.0_amd64.deb.sig"));
    await assert.rejects(
      mergeLinuxUpdaterManifest({
        manifestPath: fixture.manifestPath,
        debDirectory: fixture.debDirectory,
        appImageDirectory: fixture.appImageDirectory,
        repository: "AlvinLionel/ETracker",
        tag: "v0.1.0",
        releasePath: fixture.releasePath,
      }),
      /signature/,
    );
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});
