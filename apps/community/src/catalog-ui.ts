// Cards, headers and version lists shared by the macro, model and plugin pages.

import { authorLink, BACK, CHECK, date } from "./browse.ts";
import type { Kind, listing } from "./catalog.ts";
import { raw, t } from "./i18n.ts";
import { esc, verifiedBadge } from "./pages.ts";

type Listing = Pick<ReturnType<typeof listing>, "slug" | "version" | "sha256" | "published_at" | "publisher" | "official">
  & { metadata: { name: string; description: string } };

function byline(item: Listing): string {
  const badge = item.official ? verifiedBadge(t("Verified official publisher")) : "";
  return t("by {author}", { author: raw(authorLink(item.publisher.name, item.publisher.id, badge)) });
}

/** The facts after the author; each is already-escaped HTML, empty ones are left out. */
function metaLine(item: Listing, facts: string[]): string {
  return `<p class="muted by meta">${[byline(item), ...facts].filter(Boolean).map(fact => `<span>${fact}</span>`).join("")}</p>`;
}

export function listingCard(section: Kind, item: Listing, facts: string[], extra = ""): string {
  return `<article class="card pack">
    <div class="pack-head"><h3><a href="${section.path}/${esc(item.slug)}">${esc(item.metadata.name)}</a> <span class="version">${esc(item.version)}</span></h3></div>
    ${metaLine(item, [...facts, t("updated {date}", { date: date(item.published_at) })])}
    ${item.metadata.description ? `<p>${esc(item.metadata.description)}</p>` : ""}${extra}</article>`;
}

/** The cards with their count and page links, or what to do when there are none. */
export function listingResults(section: Kind, view: {
  cards: string[]; count: string; none: string; noMatch: string; seeAll: string;
  query: string; pageNumber: number; nextPage: number | null;
}): string {
  const { cards, query, pageNumber, nextPage } = view;
  const link = (n: number, label: string) =>
    `<a class="button" href="${section.path}?${esc(new URLSearchParams({ q: query, page: String(n) }).toString())}">${label}</a>`;
  const pages = (pageNumber > 1 ? link(pageNumber - 1, t("Previous")) : "") + (nextPage ? link(nextPage, t("Next")) : "");
  const clear = query ? `<a href="${section.path}">${t("Clear search")}</a>` : "";
  if (!cards.length) {
    return `<div class="empty"><p>${query ? view.noMatch : view.none}</p>${query || pageNumber > 1 ? `<p><a href="${section.path}">${view.seeAll}</a></p>` : ""}</div>`;
  }
  // The total is only known when everything fits on one page.
  const count = pages ? "" : `<span>${view.count}</span>`;
  return `${count || clear ? `<p class="results muted meta">${count}${clear}</p>` : ""}
    <div class="pack-list">${cards.join("")}</div>${pages ? `<nav class="pager" aria-label="${t("Pages")}">${pages}</nav>` : ""}`;
}

export function listingHeader(section: Kind, all: string, item: Listing, latest: Listing, facts: string[]): string {
  const old = item.version !== latest.version
    ? t("showing version {version} ({link})", { version: item.version, link: raw(`<a href="${section.path}/${esc(item.slug)}">${t("see current")}</a>`) })
    : "";
  return `<p class="crumbs"><a href="${section.path}">${BACK}${all}</a></p>
    <div class="pack-title"><h1>${esc(item.metadata.name)} <span class="version">${esc(item.version)}</span></h1>
      <p class="actions"><a class="button" href="${fileLink(section, item)}">${t("Download")}</a></p></div>
    ${metaLine(item, [...facts, t("updated {date}", { date: date(item.published_at) }), old])}
    ${item.metadata.description ? `<p class="lede">${esc(item.metadata.description)}</p>` : ""}`;
}

function fileLink(section: Kind, item: Listing): string {
  return `${section.api}/${esc(item.slug)}/versions/${esc(item.version)}/download`;
}

export function versionList(section: Kind, history: Listing[], selected: Listing): string {
  return `<h2>${t("Versions")}</h2><ul class="versions">${history.map((row, i) =>
    `<li><span class="v">${esc(row.version)}</span>${i === 0 ? ` <span class="mark latest">${CHECK}${t("latest")}</span>` : ""}
      <span class="muted">${date(row.published_at)}</span>
      <span class="links"><a href="${section.path}/${esc(row.slug)}?version=${esc(row.version)}"${row.version === selected.version ? ' aria-current="page"' : ""}>${t("details")}</a>
        <a href="${fileLink(section, row)}">${t("file")}</a></span></li>`).join("")}</ul>`;
}

/** Name and value rows; values are already-escaped HTML, and empty ones are left out. */
export function factRows(rows: [name: string, value: string][]): string {
  return `<dl class="inputs facts">${rows.filter(([, value]) => value)
    .map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
}

export function fileSize(bytes: number): string {
  return bytes < 1024 * 1024
    ? t("{size} KB", { size: Math.max(1, Math.round(bytes / 1024)) })
    : t("{size} MB", { size: (bytes / (1024 * 1024)).toFixed(1) });
}

/** The download's size and checksum, for people who check what they got. */
export function fileRows(item: { byte_length: number; sha256: string }): [string, string][] {
  return [[t("Size"), fileSize(item.byte_length)], ["SHA-256", `<span class="mono">${esc(item.sha256)}</span>`]];
}
