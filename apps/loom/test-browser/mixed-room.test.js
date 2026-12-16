import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";

test(
  "Published game starts in 3D, switches to 2D and back with both players' controls",
  { timeout: 60000 },
  async (t) => {
    const { origin, sessions, page: host } = await launch(t);
    const guest = await host
      .context()
      .browser()
      .newPage({ viewport: { width: 1280, height: 820 } });
    const errors = [];
    for (const [page, account] of [
      [host, "creator"],
      [guest, "other"],
    ]) {
      page.setDefaultTimeout(18000);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.context().addCookies([{ url: origin, name: "session", value: sessions[account] }]);
    }
    await host.goto(origin);
    const share = await host.evaluate(async () => {
      const { api } = await import("/ui.js");
      await api("session");
      const project = await api("starter");
      const launch = (await api("starter?mode=3d")).scenes[0];
      launch.name = "Tower";
      launch.path = "assets/scenes/Tower.blockscene";
      project.scenes.push(launch);
      project.default_scene = launch.id;
      project.multiplayer = { enabled: true, max_guests: 1, port: 7777, announce: false };
      let id = 0;
      const uid = () => "script" + id++;
      const block = (type, settings) => ({ id: uid(), kind: { type, ...settings } });
      const strand = (...instructions) => ({ id: uid(), x: 0, y: 0, instructions });
      const text = (value) => ({ kind: "Text", value });
      const number = (value) => ({ kind: "Number", value });
      const say = (value) => block("Say", { text: text(value) });
      const go = (name) => block("SwitchScene", { scene: text(name), transition: text("Cut") });
      launch.actors[0].strands = [
        strand(block("WhenSceneStarts"), block("SetRayTracing", { enabled: true }), say("In the tower")),
        strand(block("WhenKeyPressed", { key: "space" }), go("Scene 1")),
      ];
      // The last edited scene is flat. Player two controls the return trip.
      project.actors[0].strands = [
        strand(
          block("WhenSceneStarts"),
          say("At the gate"),
          block("Forever", {
            body: [
              block("If", {
                condition: {
                  kind: "Op",
                  op: "PlayerKeyDown",
                  args: [number(2), text("right arrow")],
                  saved: number(0),
                },
                body: [go("Tower")],
              }),
            ],
          }),
        ),
      ];
      project.scenes[0].actors = project.actors;
      const draft = await api("projects", "POST", {
        title: "Tower",
        project,
        kind: "game",
        description: "Two scenes",
      });
      const release = await api("projects/" + draft.id + "/publish", "POST", {
        revision: 1,
        shareSource: true,
      });
      return release.id;
    });
    const click = (page, name) => page.getByRole("button", { name, exact: true }).click();
    const both = (text) =>
      Promise.all([host, guest].map((page) => page.getByText(text, { exact: true }).waitFor()));
    const frames = [];
    const released = Promise.withResolvers();
    host.on("websocket", (socket) =>
      socket.on("framereceived", ({ payload }) => {
        const input = JSON.parse(payload);
        if (input.type === "input" && !input.keys.length) released.resolve();
      }),
    );
    guest.on("websocket", (socket) =>
      socket.on("framereceived", ({ payload }) => {
        const frame = JSON.parse(payload);
        if (frame.type === "frame") frames.push(frame);
      }),
    );
    await host.goto(origin + "/?share=" + share);
    await host.locator(".device-requirement").waitFor();
    await click(host, "Play online");
    await host.getByText("Waiting for the other player", { exact: true }).waitFor();
    await guest.goto(host.url());
    await click(guest, "Join room");
    await both("In the tower");
    assert.ok(frames.some((f) => f.scene === 1 && f.environment?.[3] === true && f.actors[0].length === 13));
    await host.keyboard.down("Space");
    await both("At the gate");
    await host.keyboard.up("Space");
    assert.ok(frames.some((f) => f.scene === 0 && !f.environment && f.actors[0].length === 10));
    frames.length = 0;
    await guest.keyboard.down("ArrowRight");
    await both("In the tower");
    await guest.keyboard.up("ArrowRight");
    assert.ok(frames.some((f) => f.scene === 1 && f.environment?.[3] === true));
    await released.promise;
    await host.getByRole("button", { name: "Space", exact: true }).hover();
    await host.mouse.down();
    await both("At the gate");
    await host.mouse.up();
    await click(guest, "Leave room");
    assert.deepEqual(errors, []);
  },
);
