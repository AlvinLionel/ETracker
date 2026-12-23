const $ = (s, c = document) => c.querySelector(s);
const $$ = (s, c = document) => [...c.querySelectorAll(s)];

// Theme
const themeButton = $("#theme-toggle"), themeColor = $('meta[name="theme-color"]');
const applyTheme = theme => {
  const light = theme === "light";
  document.documentElement.dataset.theme = light ? "light" : "dark";
  $$("img[data-light-src][data-dark-src]").forEach(image => {
    const source = light ? image.dataset.lightSrc : image.dataset.darkSrc;
    if (source && image.getAttribute("src") !== source) image.src = source;
  });
  themeButton?.setAttribute("aria-label", `Switch to ${light ? "dark" : "light"} theme`);
  if (themeColor) themeColor.content = light ? "#f7f7f2" : "#101116";
};
if (themeButton) {
  applyTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  themeButton.addEventListener("click", () => {
    const theme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    applyTheme(theme);
    try {
      localStorage.setItem("etracker-theme", theme);
    } catch (error) {
      console.warn("Theme preference could not be saved; this change will last until the page is reloaded.", error);
    }
  });
}

// Mobile nav
const btn = $(".menu"), nav = $("#nav");
const closeNav = () => { btn?.setAttribute("aria-expanded", "false"); btn?.setAttribute("aria-label", "Open navigation"); nav?.classList.remove("is-open"); };
btn?.addEventListener("click", () => {
  const open = btn.getAttribute("aria-expanded") === "true";
  btn.setAttribute("aria-expanded", String(!open));
  btn.setAttribute("aria-label", open ? "Open navigation" : "Close navigation");
  nav.classList.toggle("is-open", !open);
});
$$("a", nav).forEach(a => a.addEventListener("click", closeNav));

// Header rule appears after scrolling
const header = $(".top");
const onScroll = () => header.classList.toggle("scrolled", scrollY > 8);
addEventListener("scroll", onScroll, { passive: true }); onScroll();

// Reveal on scroll
const rv = $$(".rv");
if ("IntersectionObserver" in window) {
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: .15 });
  rv.forEach(el => io.observe(el));
} else rv.forEach(el => el.classList.add("in"));

// How it works: the sticky screenshot follows the step in view
const steps = $$(".step"), shots = $$(".stage .shot");
const setStep = i => {
  steps.forEach((s, k) => s.classList.toggle("on", k === i));
  shots.forEach((s, k) => s.classList.toggle("on", k === i));
};
if ("IntersectionObserver" in window && steps.length) {
  const so = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) setStep(steps.indexOf(e.target)); }), { rootMargin: "-40% 0px -50% 0px" });
  steps.forEach(s => so.observe(s));
}

const year = $("#year"); if (year) year.textContent = new Date().getFullYear();

// Resolve versioned desktop packages from the latest public GitHub release.
const releaseApi = "https://api.github.com/repos/AlvinLionel/ETracker/releases/latest";
const downloadStatus = $("#download-status");
const osPrompt = $("#os-prompt");
let downloadStatusTimeout;
const clearDownloadStatus = () => {
  if (!downloadStatus) return;
  downloadStatus.textContent = "";
  delete downloadStatus.dataset.state;
};
const setDownloadStatus = (message, state, dismissAfterMs = 0) => {
  if (!downloadStatus) return;
  clearTimeout(downloadStatusTimeout);
  downloadStatus.textContent = message;
  if (state) downloadStatus.dataset.state = state;
  else delete downloadStatus.dataset.state;
  if (dismissAfterMs > 0) {
    downloadStatusTimeout = setTimeout(clearDownloadStatus, dismissAfterMs);
  }
};
const downloadPanels = {
  windows: $("#windows-downloads"),
  linux: $("#linux-downloads"),
  android: $("#android-downloads"),
};
$$('input[name="download-os"]').forEach(choice => {
  choice.addEventListener("change", () => {
    Object.entries(downloadPanels).forEach(([platform, panel]) => {
      if (panel) panel.hidden = platform !== choice.value;
    });
    if (osPrompt) osPrompt.hidden = true;
  });
});
const installers = {
  exe: { label: "Windows setup", suffix: /-setup\.exe$/i },
  msi: { label: "Windows installer", suffix: /\.msi$/i },
  deb: { label: "Linux .deb package", suffix: /\.deb$/i },
  appimage: { label: "Linux AppImage", suffix: /\.AppImage$/i },
  apk: { label: "Android APK", suffix: /\.apk$/i },
};
$(".install-dl")?.addEventListener("click", async event => {
  const button = event.target.closest("button[data-installer]");
  if (!button) return;

  event.preventDefault();
  const format = button.dataset.installer;
  const installer = installers[format];
  if (!installer) return;

  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  setDownloadStatus(`Finding the latest ${installer.label}…`, "loading");

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response;
    try {
      response = await fetch(releaseApi, {
        headers: { Accept: "application/vnd.github+json" },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) throw new Error(`Release lookup returned ${response.status}`);

    const release = await response.json();
    const asset = release.assets?.find(item => installer.suffix.test(item.name));
    if (!asset) {
      setDownloadStatus(`Download unavailable: ${installer.label} is missing from the latest published release. The release may still be in progress; check back after it is published.`, "unavailable", 5000);
      return;
    }
    const expectedHost = "https://github.com/AlvinLionel/ETracker/releases/download/";
    if (!asset?.browser_download_url?.startsWith(expectedHost)) throw new Error("Installer asset not found");

    setDownloadStatus(`Starting download: ${asset.name}`, "loading");
    window.location.assign(asset.browser_download_url);
    downloadStatusTimeout = setTimeout(clearDownloadStatus, 1000);
  } catch (error) {
    console.warn("Could not resolve the latest package.", error);
    setDownloadStatus(`Download lookup failed for ${installer.label}. Check your connection and try again; no download was started.`, "error", 5000);
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
});
