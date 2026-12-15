// Export only the session lookup. Never forward HTTP, mail or scheduled events to Community.
export { LoomIdentity } from "../../community/src/index.ts";

export default {
  fetch() {
    return new Response(null, { status: 404 });
  },
};
