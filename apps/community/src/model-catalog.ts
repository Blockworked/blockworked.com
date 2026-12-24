import { catalogHeader } from "./browse.ts";
import { factRows, fileRows, listingCard, listingHeader, listingResults, versionList } from "./catalog-ui.ts";
import type { User } from "./auth.ts";
import { filters, latestListings, listedVersions, MODELS, SLUG, VERSION } from "./catalog.ts";
import type { Env } from "./index.ts";
import { t, tn, tp } from "./i18n.ts";
import { esc, message, page } from "./pages.ts";

/** What a detection model listing says about itself. */
export interface ModelMetadata {
  name: string;
  description: string;
  labels: string[];
  input_size: number;
}

const LABEL = /^[\p{L}\p{N} _.-]{1,40}$/u;

/** Checks the publish form's fields; null if any is unusable. */
export function modelMetadata(form: FormData): ModelMetadata | null {
  const name = form.get("name"), description = form.get("description"), labels = form.get("labels"), size = form.get("input_size");
  if (typeof name !== "string" || typeof description !== "string" || typeof labels !== "string" || typeof size !== "string") return null;
  const list = labels.split(",").map(label => label.trim()).filter(label => label);
  const inputSize = Number(size);
  if (!name.trim() || name.length > 80 || description.length > 1000) return null;
  if (!list.length || list.length > 80 || !list.every(label => LABEL.test(label)) || new Set(list).size !== list.length) return null;
  if (!Number.isInteger(inputSize) || inputSize < 32 || inputSize > 2048 || inputSize % 32) return null;
  return { name: name.trim(), description: description.trim(), labels: list, input_size: inputSize };
}

/** An ONNX file is a protobuf ModelProto, which starts with its ir_version field. */
export function looksLikeOnnx(bytes: Uint8Array): boolean {
  return bytes.length > 16 && bytes[0] === 0x08;
}

export async function modelBrowse(env: Env, user: User | null, admin: boolean, url: URL): Promise<Response> {
  const { query, pageNumber } = filters(url);
  const { items, next_page } = await latestListings<ModelMetadata>(env, query, pageNumber, MODELS);
  return page(tp("Community"), user, admin,
    `${catalogHeader("/models", query)}
    ${listingResults(MODELS, {
      cards: items.map(item => listingCard(MODELS, item, [], `<p class="muted">${t("Finds {labels}", { labels: item.metadata.labels.join(", ") })}</p>`)),
      count: tn("{n} model", "{n} models", items.length), none: t("No models yet."), noMatch: t("No models match that."),
      seeAll: t("See every model"), query, pageNumber, nextPage: next_page,
    })}
    ${admin && env.MODEL_PUBLISH_ENABLED === "true" ? `<p><a href="/admin/models/publish">${t("Publish a model")}</a></p>` : ""}`);
}

export function modelDetails(metadata: ModelMetadata): string {
  return `<h2>${t("What it finds")}</h2><ul class="caps">${metadata.labels.map(label => `<li>${esc(label)}</li>`).join("")}</ul>
    <h2>${t("Input size")}</h2><p>${t("{size} px", { size: metadata.input_size })}</p>`;
}

export async function modelPage(env: Env, user: User | null, admin: boolean, slug: string, version: string | null): Promise<Response> {
  if (!SLUG.test(slug) || slug.length > 64 || (version !== null && !VERSION.test(version))) {
    return message(user, admin, tp("Not found"), tp("That model version doesn't exist."), 404);
  }
  const found = await listedVersions<ModelMetadata>(env, slug, version, MODELS);
  if (!found) return message(user, admin, tp("Not found"), tp("That model version doesn't exist."), 404);
  const { history, selected } = found;
  return page(selected.metadata.name, user, admin, `${listingHeader(MODELS, t("All models"), selected, history[0] ?? selected, [])}
    <p class="hint">${t("Install it from Blockwork's model picker on an object detection block, or download the file and add it there.")}</p>
    ${modelDetails(selected.metadata)}
    <h2>${t("Details")}</h2>${factRows(fileRows(selected))}
    ${versionList(MODELS, history, selected)}`);
}
