import { IS_BETA } from "./channel.ts";
import { initInlayPanel } from "./inlay-panel.ts";
import { findRingSize } from "../core/ring-sizes.ts";
import { connectBridge } from "./bridge.ts";
import { initAutosave, initFiles, initSpotlightTour, restoreAutosave, saveProjectFile } from "./files.ts";
import { initImagePanel, registerImagePanelHooks } from "./image-panel.ts";
import { Preview } from "./preview.ts";
import { initSheetPanel } from "./sheet-panel.ts";
import { initSidePanels } from "./side-panels.ts";
import { current, layout, onRefresh, refresh } from "./state.ts";
import { activateTool, initViewportInput } from "./viewport-input.ts";
import { initWhatsNewLinks } from "./whats-new.ts";
import { initFeedback } from "./feedback.ts";

const preview = new Preview(document.getElementById("viewport")!);

// ---------- Sidebar Tabs & iPad Slide-Over Drawers ----------
function switchTab(group: "left" | "right", tabName: string): void {
  const panel = document.getElementById(group === "left" ? "panel-left" : "panel-right")!;
  panel.querySelectorAll<HTMLButtonElement>(".tab-btn").forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  panel.querySelectorAll<HTMLElement>(".tab-pane").forEach((pane) => {
    pane.classList.toggle("active", pane.dataset.pane === tabName);
  });
}

document.querySelectorAll<HTMLElement>(".panel-tabs").forEach((bar) => {
  const group = bar.dataset.tabgroup as "left" | "right";
  bar.querySelectorAll<HTMLButtonElement>(".tab-btn").forEach((btn) => {
    btn.onclick = () => switchTab(group, btn.dataset.tab!);
  });
});

const leftPanel = document.getElementById("panel-left")!;
const rightPanel = document.getElementById("panel-right")!;
const backdrop = document.getElementById("drawer-backdrop")!;

function closeDrawers(): void {
  leftPanel.classList.remove("open");
  rightPanel.classList.remove("open");
  backdrop.hidden = true;
}

function openDrawer(side: "left" | "right"): void {
  if (window.innerWidth > 900) {
    // On desktop & landscape iPad, topbar icons cleanly collapse/expand docked sidebars
    document.body.classList.toggle(side === "left" ? "collapse-left" : "collapse-right");
    return;
  }
  const target = side === "left" ? leftPanel : rightPanel;
  const other = side === "left" ? rightPanel : leftPanel;
  const willOpen = !target.classList.contains("open");
  other.classList.remove("open");
  target.classList.toggle("open", willOpen);
  backdrop.hidden = !willOpen;
}

document.getElementById("btn-drawer-left")!.onclick = () => openDrawer("left");
document.getElementById("btn-drawer-right")!.onclick = () => openDrawer("right");
backdrop.onclick = closeDrawers;
window.addEventListener("resize", () => {
  if (window.innerWidth > 900) closeDrawers();
});

// Cross-panel hooks
registerImagePanelHooks({
  onActivateMoveTool: () => {
    activateTool("image");
    if (window.innerWidth <= 900) closeDrawers();
  },
  onOpenImageTab: () => {
    switchTab("left", "image");
    closeDrawers(); // on small screens, show the result instead of the panel
  },
});

// Redraw the 3D view; re-fit only when the sheet's shape changes
let lastShape = "";
onRefresh(() => {
  const p = current(), l = layout();
  if (!l) return;
  const shape = `${p.cols}x${p.rows}|${p.rowMode}|${p.weave ?? ""}|${p.ringSizes.join("+")}|${p.relax}|${p.stretchX ?? ""}|${p.stretchY ?? ""}`;
  preview.setPattern(p, l, findRingSize(p.ringSizes[0]), shape !== lastShape);
  lastShape = shape;
});

// Generate and the Claude bridge need the local server; the hosted (static) build has neither
if (import.meta.env.DEV) initInlayPanel();
else document.getElementById("inlay-details")!.hidden = true;

// Initialize Image Panel before Viewport Input so overlay/transform hooks are ready
initImagePanel(document.getElementById("image-section")!, preview);
initSheetPanel(preview);
initWhatsNewLinks();
initFeedback();
initSidePanels({
  preview,
  onSelectTool: (t) => activateTool(t),
  onOpenColorsTab: () => {
    switchTab("left", "colors");
    if (window.innerWidth <= 900 && !leftPanel.classList.contains("open")) openDrawer("left");
  },
  onEnterBuildMode: closeDrawers, // the build bar sits behind an open drawer
});
initFiles(preview, closeDrawers);
initViewportInput(preview, saveProjectFile);
const hadAutosave = await restoreAutosave();
if (!hadAutosave) await refresh();
initAutosave();
initSpotlightTour({
  hadAutosave,
  onFocusTab: (side, tab) => {
    switchTab(side, tab);
    if (window.innerWidth <= 900) {
      const target = side === "left" ? leftPanel : rightPanel;
      const other = side === "left" ? rightPanel : leftPanel;
      other.classList.remove("open");
      target.classList.add("open");
      backdrop.hidden = false;
    }
  },
  onCloseDrawers: closeDrawers,
});
if (import.meta.env.DEV) connectBridge(preview);

export { preview };

// ---------- Beta page ----------
// beta.html is index.html plus a channel meta tag; it unlocks the Japanese weaves.
if (IS_BETA) {
  const brand = document.querySelector(".brand");
  const tag = document.createElement("a");
  tag.className = "beta-tag beta-link";
  tag.href = new URL("./", document.baseURI).href;
  tag.textContent = "Beta";
  tag.title = "Beta page: Japanese 12-in-2 and 6-in-1 are still being checked. Your designs here are saved separately from the main app. Click to go back to the main app.";
  brand?.after(tag);
}
