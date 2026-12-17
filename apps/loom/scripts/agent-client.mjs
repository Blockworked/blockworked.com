import { connect } from "../public/loom-mcp.mjs";
export { begin } from "../public/loom-mcp.mjs";

export async function run(origin, projectId, open) {
  const call = await connect(
    origin,
    projectId,
    open ??
      (async (url) =>
        console.log("Open this address in your signed-in Loom browser within two minutes.\n" + url)),
  );
  const { revision } = await call("get_project", { projectId });
  const { candidateId } = await call("stage_candidate", {
    projectId,
    baseRevision: revision,
    version: 1,
    recipe: "add-collectible",
    args: { player: "Player", name: "Test Coin", counter: "Test Score", points: 1, x: -355, y: -82 },
  });
  const { url } = await call("preview_candidate", { projectId, candidateId });
  if (!open) console.log("Review in Studio\n" + url);
  return url;
}

if (import.meta.main) await run(process.argv[2], process.argv[3]);
