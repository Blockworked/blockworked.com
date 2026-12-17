import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";

test("your own AI chat hands out a message-only prompt and validates the pasted reply", async (t) => {
  // No browserAI flag: the handoff needs no provider policy and makes no provider request.
  const { origin, sessions, page, click, ready } = await launch(t, { connectedAgents: true });
  const outside = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== origin) outside.push(request.url());
  });
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  const { id } = await page.evaluate(async () => {
    const { api } = await import("/ui.js");
    await api("session");
    return api("projects", "POST", {
      project: await api("examples/platformer"),
      kind: "game",
      title: "Private game",
    });
  });
  await page.goto(origin + "/studio?id=" + id + "&view=code");
  await ready();
  await click("Studio chat");
  const chat = page.locator("#studio-chat");
  const picker = chat.getByLabel("Provider", { exact: true });
  await picker.selectOption("handoff");
  await chat.getByText(/Studio sends nothing to them/).waitFor();
  assert.equal(await chat.getByRole("button", { name: "Connect", exact: true }).isHidden(), true);
  const message = chat.getByLabel("Message Studio");
  async function send(text) {
    await message.fill(text);
    await message.press("Enter");
  }

  await send("Can you put a 5-point coin at (-355,-82)?");
  const prompt = await chat.getByLabel("Prompt to copy").inputValue();
  assert.match(prompt, /Creator's request:\nCan you put a 5-point coin at \(-355,-82\)\?$/);
  assert.doesNotMatch(prompt, /Private game|Player|Ground|session|csrf/i);
  for (const name of ["ChatGPT", "Claude", "Gemini"]) {
    const link = chat.getByRole("link", { name: "Open " + name });
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
  }
  const reply = chat.getByLabel("Reply from your AI chat");
  await reply.fill('Sure! {"type":"coin","points":5}');
  await click("Use reply");
  await chat.getByText(/Paste only the JSON object/).waitFor();
  await reply.fill('{"type":"coin","points":500}');
  await click("Use reply");
  await chat.getByText(/Studio can't use that reply/).waitFor();
  await click("Cancel");
  await chat.getByText("Cancelled. Nothing was changed.").waitFor();

  const read = () => page.evaluate(() => window.loomWorkspace.read());
  const before = await read();
  await send("Can you put a 5-point coin at (-355,-82)?");
  await chat
    .getByLabel("Reply from your AI chat")
    .fill('```json\n{"type":"coin","points":5,"x":-355,"y":-82}\n```');
  await click("Use reply");
  await chat.getByText(/Connect Studio chat to Private game/).waitFor();
  await click("Allow for 15 minutes");
  await page.locator("#agents").getByText("Chat Score 0", { exact: true }).waitFor({ timeout: 15000 });
  assert.equal(await read(), before);
  assert.deepEqual(outside, []);
  assert.equal(
    await page.evaluate(() =>
      JSON.stringify([localStorage, sessionStorage, location.href]).includes("Can you put"),
    ),
    false,
  );
});

test("guests see the handoff as sign-in only", async (t) => {
  const { origin, page, click, ready } = await launch(t);
  await page.goto(origin + "/studio?example=platformer&view=code");
  await ready();
  await click("Studio chat");
  const chat = page.locator("#studio-chat");
  await chat.getByLabel("Provider", { exact: true }).selectOption("handoff");
  await chat.getByText(/Sign in, save to your account and open that project to use Your own AI chat/).waitFor();
  await chat.getByLabel("Message Studio").fill("Add a big coin");
  await click("Send");
  await chat.getByText("Choose an available provider.").waitFor();
  assert.equal(await chat.getByLabel("Prompt to copy").count(), 0);
});
