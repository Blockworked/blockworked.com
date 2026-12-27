import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { gpuOptions, hostedSite } from "./hosted-fixture.js";

// A Web export whose manifest lists online players, such as Cairnlight's.
const build = process.env.LOOM_TEST_ROOM_GAME;
test(
  "players in a hosted game share its data and chat, and the host's room is kept",
  { skip: !build, timeout: 180000 },
  async (t) => {
    const { register, origin, sessions } = await hostedSite(t, build);
    const { url } = await register(build);
    const errors = [];
    // Each player gets a separate browser process and WebGPU device.
    const args = [
      ...gpuOptions.args,
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
    ];
    async function join(who, link, label) {
      const browser = await chromium.launch({ ...gpuOptions, args });
      t.after(() => browser.close());
      const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
      await page.context().addCookies([{ url: origin, name: "session", value: sessions[who] }]);
      page.on("pageerror", (e) => errors.push(e.message));
      const sent = [],
        received = [];
      page.on("websocket", (socket) => {
        socket.on("framesent", ({ payload }) => sent.push(JSON.parse(payload)));
        socket.on("framereceived", ({ payload }) => received.push(JSON.parse(payload)));
      });
      const player = { page, sent, received };
      player.until = async (what, frames, match) => {
        for (let n = 0; n < 300; n++) {
          const frame = frames.findLast(match);
          if (frame) return frame;
          await page.waitForTimeout(100);
        }
        assert.fail([who, what, await page.locator("body").innerText(), ...errors].join("\n"));
      };
      await page.goto(link);
      await page.getByRole("button", { name: label, exact: true }).click();
      await player.until("sends its state", sent, (m) => m.type === "data");
      return player;
    }
    const saved = (page) =>
      page.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open("loom-player-saves", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = reject;
        });
        const store = db.transaction("games").objectStore("games");
        const all = (request) => new Promise((resolve) => (request.onsuccess = () => resolve(request.result)));
        const [keys, values] = await Promise.all([all(store.getAllKeys()), all(store.getAll())]);
        db.close();
        return keys.map((key, i) => [key[1], [...values[i].values()].join("").length]);
      });

    const host = await join("creator", url, "Play online");
    const invite = host.page.url();
    const guest = await join("other", invite, "Join room");
    await guest.until("hears the host", guest.received, (m) => m.type === "data" && m.from === 0);
    await host.until("hears the guest", host.received, (m) => m.type === "data" && m.from === 1);
    assert.ok(!guest.received.some((m) => m.type === "data" && m.from !== 0));
    const seats = guest.received.findLast((m) => m.type === "state").seats;
    assert.equal(seats.filter((seat) => seat.connection).length, 2);

    // The same seat with a new connection, so the game knows to start it over.
    await guest.page.context().close();
    await host.until("sees the guest go", host.received, (m) => m.type === "state" && !m.seats[1].connection);
    const again = await join("other", invite, "Join room");
    await again.until("is heard again", host.received, (m) => m.type === "data" && m.from === 1);
    const back = host.received.findLast((m) => m.type === "state").seats[1];
    assert.ok(back.connection && back.connection !== seats[1].connection);

    // Release the first-person game's mouse before using the page controls.
    await host.page.evaluate(() => document.exitPointerLock());
    await host.page.waitForFunction(() => !document.pointerLockElement);
    await host.page.getByRole("button", { name: "End room" }).click();
    await again.page.getByText("This room has ended.").waitFor();
    const solo = host.page.getByRole("button", { name: "Play solo", exact: true });
    await solo.waitFor();
    const [[kind, size]] = await saved(host.page);
    assert.equal(kind, "room-host");
    assert.ok(size > 0);

    await host.page.getByRole("button", { name: "Clear saves" }).click();
    await host.page.locator("dialog").getByRole("button", { name: "Clear saves" }).click();
    await host.page.getByText("Saves cleared.").waitFor();
    assert.deepEqual(await saved(host.page), []);
    assert.deepEqual(errors, []);
  },
);
