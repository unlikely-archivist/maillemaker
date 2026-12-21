// Shopping tab: what to buy, from which supplier, and what it costs.
import { buildShoppingPlan, formatMoney, getSupplier, offerKey, SUPPLIER_CATALOG, type ShoppingPlan } from "../core/catalog.ts";
import { patternStats } from "../core/counts.ts";
import { getMetal } from "../core/metals.ts";
import { trackEvent } from "./analytics.ts";
import { el } from "./dom.ts";
import { current, layout, notifyMetaChange, setStatus, state } from "./state.ts";

let lastShoppingPlan: ShoppingPlan | null = null;

function formatPackLabel(packType: "rings" | "oz" | "ozt", packQty: number, ringsPerPack: number, est: boolean): string {
  const approx = est ? "≈" : "";
  if (packType === "ozt") return `${packQty} troy oz (${approx}${ringsPerPack}r)`;
  if (packType === "oz") return `${packQty} oz (${approx}${ringsPerPack}r)`;
  return `bag of ${ringsPerPack}r`;
}

function shoppingListText(plan: ShoppingPlan): string {
  const lines: string[] = [
    `${state.projectName || "Untitled Inlay"} — Maillemaker Shopping List`,
    `Ring size${plan.ringSizes.length > 1 ? "s" : ""}: ${plan.ringSizes.join(" + ")}${state.sparePct > 0 ? ` (+${state.sparePct}% spare included)` : ""}`,
    `Est. total: ~${formatMoney(plan.estimatedTotalUsd, "USD")} USD${plan.hasUnpricedItems ? " (plus unpriced/custom items)" : ""} · ${plan.totalPacks} packs across ${plan.supplierCount} supplier${plan.supplierCount === 1 ? "" : "s"}`,
    `Catalog snapshot: ${SUPPLIER_CATALOG.scrapedAt} (prices & stock are estimates; verify on supplier site)`,
    "",
  ];
  for (const g of plan.bySupplier) {
    lines.push(`=== ${g.supplierName} (${g.region}) — ${g.usdSubtotal !== null ? `est. ${formatMoney(g.usdSubtotal, "USD")}` : "check site"} ===`);
    for (const item of g.items) {
      const o = item.selectedOffer!;
      const packStr = formatPackLabel(o.packType, o.packQty, o.ringsPerPack, o.ringsPerPackEstimated);
      const costStr = item.estimatedNativeCost !== null ? formatMoney(item.estimatedNativeCost, item.currency) : "check site";
      const matchTag = o.match === "exact" ? "" : ` [${o.supplierSize}]`;
      lines.push(`  - ${item.name} (${getMetal(item.metal).label})${sizeTag(item)}: need ${item.ringsToBuy.toLocaleString()}r -> ${item.packsNeeded} × ${packStr} = ${costStr}${matchTag}`);
      lines.push(`    ${o.url}`);
    }
    lines.push("");
  }
  if (plan.unmatched.length) {
    lines.push("=== Custom / Source Separately ===");
    for (const item of plan.unmatched) {
      lines.push(`  - ${item.name} (${getMetal(item.metal).label}): need ${item.ringsToBuy.toLocaleString()} rings in ${item.ringSize}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** " · small rings 18 SWG 5/32"" for Japanese weaves, nothing with one ring size. */
function sizeTag(item: { sizeLabel: string; ringSize: string }): string {
  return item.sizeLabel ? ` · ${item.sizeLabel.toLowerCase()} ${item.ringSize}` : "";
}

const rerender = () => renderShopping(current(), patternStats(current(), layout()!, state.ringsPerHour).groups);

export function renderShopping(p: ReturnType<typeof current>, colorCounts: ReturnType<typeof patternStats>["groups"] | ReturnType<typeof patternStats>["colors"]): void {
  const sumCards = document.getElementById("shop-summary-cards");
  const metaEl = document.getElementById("shop-meta");
  const colorListEl = document.getElementById("shop-color-list");
  const supGroupsEl = document.getElementById("shop-supplier-groups");
  const extraEl = document.getElementById("shop-extra-notes");
  if (!sumCards || !colorListEl || !supGroupsEl || !extraEl) return;

  const plan = buildShoppingPlan(p, colorCounts, {
    sparePct: state.sparePct,
    defaultMetal: p.defaultMetal,
    preferredOffers: state.preferredOffers,
    priceOverrides: state.priceOverrides,
  });
  lastShoppingPlan = plan;

  const costText = plan.totalRingsToBuy === 0
    ? "$0.00"
    : `~${formatMoney(plan.estimatedTotalUsd, "USD")}${plan.hasUnpricedItems ? "+" : ""}`;
  document.getElementById("stats-cost")?.replaceChildren(
    el("span", { className: "m-label", textContent: "Est. Cost" }),
    el("span", { className: "m-val", textContent: costText }),
    el("span", { className: "m-sub", textContent: plan.unmatched.length
      ? `missing ${plan.unmatched.length} color${plan.unmatched.length === 1 ? "" : "s"} not sold in this size`
      : `${plan.totalPacks} pack${plan.totalPacks === 1 ? "" : "s"}, before shipping & tax` }),
  );

  sumCards.replaceChildren();
  const addCard = (label: string, val: string, sub?: string) => {
    const card = el("div", { className: "metric-card" },
      el("span", { className: "m-label", textContent: label }),
      el("span", { className: "m-val", textContent: val }),
    );
    if (sub) card.append(el("span", { className: "m-sub", textContent: sub }));
    sumCards.append(card);
  };
  addCard(
    "Est. Cost",
    costText,
    "excl. shipping & tax",
  );
  const orderedRings = plan.lines.reduce((s, l) => s + (l.selectedOffer ? l.ringsToBuy : 0), 0);
  addCard(
    "Order Plan",
    `${plan.totalPacks} pack${plan.totalPacks === 1 ? "" : "s"}`,
    plan.supplierCount === 0
      ? "no order needed"
      : `${plan.supplierCount} supplier${plan.supplierCount === 1 ? "" : "s"} · ${orderedRings.toLocaleString()}r`,
  );

  if (metaEl) {
    metaEl.textContent = `Prices from ${SUPPLIER_CATALOG.suppliers.length} suppliers, checked ${SUPPLIER_CATALOG.scrapedAt}. Confirm price and stock with the shop. You can pick a different shop for each color.`;
  }

  // Per-color supplier & custom price selector
  colorListEl.replaceChildren();
  for (const item of plan.lines) {
    const row = el("div", { className: "shop-item-card" });
    const dot = el("span", { className: "dot" });
    dot.style.background = item.hex;
    const head = el("div", { className: "shop-item-head" },
      el("div", { className: "shop-item-title" }, dot, el("strong", { textContent: item.name }), el("span", { className: "metal-tag", textContent: getMetal(item.metal).shortLabel }),
        ...(item.sizeLabel ? [el("span", { className: "metal-tag size-tag", textContent: item.sizeLabel === "Small rings" ? "small" : "large", title: `${item.sizeLabel}: ${item.ringSize}` })] : [])),
      el("span", {
        className: "mono-val",
        textContent: `Buy ${item.ringsToBuy.toLocaleString()}r`,
      }),
    );
    row.append(head);

    if (item.offers.length === 0) {
      row.append(
        el("div", {
          className: "shop-item-sub warn-text",
          textContent: `Not found in catalog for ${item.ringSize}. You can still design with it or check nearby sizes in the Sheet tab.`,
        }),
      );
      colorListEl.append(row);
      continue;
    }

    const key = item.prefKey;
    const controls = el("div", { className: "shop-item-controls" });
    const sel = el("select", { title: `Supplier for ${item.name}` });
    sel.setAttribute("aria-label", `Supplier for ${item.name}`);
    for (const o of item.offers) {
      const sup = getSupplier(o.supplier);
      const priceTxt = o.price !== null ? formatMoney(o.price, o.currency) : "check site";
      const matchTxt = o.match === "exact" ? "" : ` [${o.supplierSize}]`;
      const finishTxt = o.finish && o.finish !== "bare" && o.finish !== "shiny" ? ` (${o.finish})` : "";
      const shortPack = o.packType === "rings" ? `${o.ringsPerPack}r` : formatPackLabel(o.packType, o.packQty, o.ringsPerPack, o.ringsPerPackEstimated);
      const opt = el("option", {
        value: offerKey(o),
        textContent: `${sup?.short ?? o.supplier.toUpperCase()}${finishTxt} · ${priceTxt}/${shortPack}${matchTxt}`,
      });
      if (item.selectedOffer === o) opt.selected = true;
      sel.append(opt);
    }
    sel.onchange = () => {
      state.preferredOffers[key] = sel.value;
      notifyMetaChange();
      rerender();
    };

    const customPrice = el("input", {
      type: "number",
      min: "0",
      step: "0.01",
      className: "shop-price-override",
      placeholder: "$/pk",
      title: "Optional custom USD price per pack",
      value: item.packPriceOverride !== undefined ? String(item.packPriceOverride) : "",
    });
    customPrice.setAttribute("aria-label", `Custom USD pack price for ${item.name}`);
    customPrice.onchange = () => {
      const raw = customPrice.value.trim();
      if (raw === "") delete state.priceOverrides[key];
      else state.priceOverrides[key] = Math.max(0, Number(raw));
      notifyMetaChange();
      rerender();
    };
    controls.append(sel, customPrice);
    row.append(controls);

    const o = item.selectedOffer!;
    const subParts: string[] = [
      `${item.packsNeeded} × ${formatPackLabel(o.packType, o.packQty, o.ringsPerPack, o.ringsPerPackEstimated)}`,
      item.estimatedNativeCost !== null
        ? `${formatMoney(item.estimatedNativeCost, item.currency)}${item.currency !== "USD" && item.estimatedUsdCost !== null ? ` (≈${formatMoney(item.estimatedUsdCost, "USD")})` : ""}`
        : "check price on site",
    ];
    if (o.match !== "exact") subParts.push(`close match: ${o.supplierSize}`);
    row.append(el("div", { className: "shop-item-sub", textContent: subParts.join(" · ") }));
    colorListEl.append(row);
  }

  // Grouped by Supplier order cards
  supGroupsEl.replaceChildren();
  if (plan.bySupplier.length === 0) {
    supGroupsEl.append(
      el("p", {
        className: "hint",
        textContent: "No catalog listings matched for this ring size.",
      }),
    );
  } else {
    for (const g of plan.bySupplier) {
      const card = el("div", { className: "supplier-order-card" });
      const subTxt =
        g.usdSubtotal !== null
          ? g.currency !== "USD" && g.nativeSubtotal !== null
            ? `${formatMoney(g.nativeSubtotal, g.currency)} (≈${formatMoney(g.usdSubtotal, "USD")})`
            : formatMoney(g.usdSubtotal, "USD")
          : "check site";
      card.append(
        el("div", { className: "supplier-order-head" },
          el("div", {},
            el("strong", { textContent: g.supplierName }),
            el("span", { className: "supplier-region", textContent: ` · ${g.region}` }),
          ),
          el("span", { className: "mono-val", textContent: subTxt }),
        ),
      );
      for (const item of g.items) {
        const o = item.selectedOffer!;
        const dot = el("span", { className: "dot" });
        dot.style.background = item.hex;
        const orderLink = el("a", {
          className: "sol-link",
          href: o.url,
          target: "_blank",
          rel: "noopener noreferrer",
          textContent: "Order ↗",
          title: `Open ${g.supplierName} product page (${o.supplierSize})`,
        });
        orderLink.addEventListener("click", () => trackEvent(`order/${g.supplierId}`, `Order click: ${g.supplierName}`));
        const lineEl = el("div", { className: "supplier-order-line" },
          el("span", { className: "sol-name" }, dot, `${item.name}${item.sizeLabel ? ` (${item.sizeLabel === "Small rings" ? "small" : "large"})` : ""} × ${item.packsNeeded}`),
          orderLink,
        );
        card.append(lineEl);
      }
      supGroupsEl.append(card);
    }
  }

  // Extra helpful notes (unmatched custom colors)
  extraEl.replaceChildren();
  if (plan.unmatched.length > 0) {
    const box = el("div", { className: "avail-note spaced-sm" });
    box.textContent = `Custom / separate sourcing: ${plan.unmatched.map((u) => `${u.name}${sizeTag(u)} (${u.ringsToBuy.toLocaleString()}r)`).join(", ")}.`;
    extraEl.append(box);
  }
}

export function initShoppingPanel(): void {
  const copyShopBtn = document.getElementById("btn-copy-shopping");
  if (copyShopBtn) {
    copyShopBtn.onclick = async () => {
      if (!lastShoppingPlan) return;
      const txt = shoppingListText(lastShoppingPlan);
      try {
        await navigator.clipboard.writeText(txt);
        setStatus("Copied shopping list to clipboard");
      } catch {
        setStatus("Could not copy automatically — export Rows .txt or select text", true);
      }
    };
  }
}
