// Private identity RPC. Never forward HTTP, mail or scheduled events to Community.
import { LoomIdentity as CommunityIdentity } from "../../community/src/index.ts";
import { adminRole, isReservedName, loomOrigin, type User } from "../../community/src/auth.ts";

export class LoomIdentity extends CommunityIdentity {
  async desktopAccount(id: string) {
    if (!loomOrigin(this.env.LOOM_URL) || typeof id !== "string") return null;
    const user = await this.env.DB.prepare(
      "SELECT id,name,avatar,banned,auth_version FROM users WHERE id=? AND banned=0 AND deactivated_at=0 AND deleted_at=0",
    ).bind(id).first<User & { auth_version: number }>();
    if (!user || (isReservedName(user.name) && !adminRole(this.env, user))) return null;
    return { name: user.name, version: user.auth_version };
  }
}

export default {
  fetch() {
    return new Response(null, { status: 404 });
  },
};
