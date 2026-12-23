// Point the download buttons at the right installer from the latest GitHub
// release. Falls back to the Releases page if anything goes wrong.
(function () {
  const REPO = "manthan787/shed";
  const RELEASES = `https://github.com/${REPO}/releases/latest`;

  function detectOS() {
    const p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    const ua = navigator.userAgent;
    if (/mac/i.test(p) || /Mac OS X/.test(ua)) return "mac";
    if (/win/i.test(p) || /Windows/.test(ua)) return "windows";
    if (/linux/i.test(p) || /Linux|X11/.test(ua)) return "linux";
    return null;
  }

  // Asset name patterns produced by tauri-action, best choice first.
  const PICK = {
    mac: [/universal\.dmg$/i, /aarch64\.dmg$/i, /\.dmg$/i],
    macIntel: [/universal\.dmg$/i, /x64\.dmg$/i],
    windows: [/-setup\.exe$/i, /\.msi$/i],
    linux: [/\.AppImage$/i, /\.deb$/i, /\.rpm$/i],
  };
  const LABEL = { mac: "Download for Mac", windows: "Download for Windows", linux: "Download for Linux" };

  const find = (assets, patterns) => {
    for (const re of patterns) {
      const a = assets.find((x) => re.test(x.name));
      if (a) return a;
    }
    return null;
  };

  const os = detectOS();
  const button = document.getElementById("download");
  const note = document.getElementById("download-note");
  const other = document.getElementById("other");
  if (os) button.textContent = LABEL[os];

  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((release) => {
      const assets = release.assets || [];
      const mac = find(assets, PICK.mac);
      const macIntel = find(assets, PICK.macIntel);
      const win = find(assets, PICK.windows);
      const linux = find(assets, PICK.linux);
      const primary = { mac, windows: win, linux }[os];
      if (primary) {
        button.href = primary.browser_download_url;
        note.textContent = `Version ${release.tag_name.replace(/^v/, "")}, ${(primary.size / 1048576).toFixed(0)} MB`;
      } else {
        note.textContent = `Version ${release.tag_name.replace(/^v/, "")}`;
      }

      // "Other platforms" line under the button.
      const links = [];
      if (os !== "mac" && mac) links.push(`<a href="${mac.browser_download_url}">Mac</a>`);
      if (os === "mac" && macIntel && macIntel !== mac) links.push(`<a href="${macIntel.browser_download_url}">Intel Mac</a>`);
      if (os !== "windows" && win) links.push(`<a href="${win.browser_download_url}">Windows</a>`);
      if (os !== "linux" && linux) links.push(`<a href="${linux.browser_download_url}">Linux</a>`);
      links.push(`<a href="${RELEASES}">All downloads</a>`);
      other.innerHTML = `Also for ${links.join(", ")}`;
      other.hidden = false;

      // Point the platform list at the exact files too.
      const rows = document.querySelectorAll("#platforms a");
      [mac, win, linux].forEach((a, i) => {
        if (a && rows[i]) rows[i].href = a.browser_download_url;
      });
    })
    .catch(() => {
      // No published release yet (or rate limited): keep the Releases links.
      button.href = RELEASES;
    });

  // Highlight the marker for the section in view.
  const markers = [...document.querySelectorAll(".markers a")];
  const sections = markers.map((m) => document.querySelector(m.getAttribute("href")));
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        markers.forEach((m) => m.setAttribute("aria-current", String(m.getAttribute("href") === `#${e.target.id}`)));
      }
    },
    { rootMargin: "-40% 0px -55% 0px" },
  );
  sections.forEach((s) => s && io.observe(s));
})();
