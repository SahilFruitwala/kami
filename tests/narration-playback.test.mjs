import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

const mem = new Map();
globalThis.window ??= {
  localStorage: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => void mem.set(k, String(v)),
    removeItem: (k) => void mem.delete(k),
  },
  addEventListener() {},
};

let urls = 0;
const positions = [];
globalThis.fetch = async (url, init) => {
  if (init.method === "PUT") positions.push(JSON.parse(init.body).seconds);
  if (String(url).endsWith("/audio")) return Response.json({ url: `https://r2.test/${++urls}` });
  return new Response(null, { status: 204 });
};

const player = await import("@/lib/narration-player");
const state = () => player.useNarrationPlayer.getState();
const track = { articleId: "a1", title: "T", byline: "", siteName: "", heroImage: null };
const view = { createdAt: 1, positionSeconds: 40, durationSeconds: 600, voice: "v" };
const tick = () => new Promise((r) => setTimeout(r, 5));

/** Stands in for the one `<audio>`; `pause`/`play` report back like the real element. */
function fakeAudio() {
  const el = {
    paused: true,
    currentTime: 0,
    duration: 600,
    error: null,
    playbackRate: 1,
    load() {},
    pause() {
      el.paused = true;
      player.audioEvents.onPause();
    },
    async play() {
      el.paused = false;
      player.audioEvents.onPlay();
    },
    fail() {
      Object.assign(el, { error: { code: 4 }, currentTime: 0, paused: true });
      player.audioEvents.onError(el);
    },
    ready() {
      Object.assign(el, { error: null, currentTime: 0 });
      player.audioEvents.onLoadedMetadata(el);
    },
  };
  return el;
}

describe("narration playback", () => {
  let el;
  beforeEach(async () => {
    player.close();
    positions.length = 0;
    el = fakeAudio();
    player.registerAudio(el);
    await player.load(track, view, { autoplay: true });
    el.ready();
    player.seek(100);
  });

  it("renews an expired link and carries on from the same place", async () => {
    const before = state().src;
    el.fail();
    await tick();
    assert.notEqual(state().src, before);
    el.ready();
    assert.equal(el.currentTime, 100);
    assert.equal(state().playing, true);
    assert.equal(el.paused, false);
  });

  it("stops showing as playing when the renewed link fails too, and a tap tries again", async () => {
    el.fail();
    await tick();
    const asked = urls;
    el.fail();
    await tick();
    assert.equal(urls, asked, "must not ask for links in a loop");
    assert.equal(state().playing, false);

    player.toggle();
    await tick();
    el.ready();
    assert.equal(el.currentTime, 100);
    assert.equal(state().playing, true);
  });

  it("closing failed audio keeps the place", async () => {
    el.fail();
    await tick();
    el.fail();
    positions.length = 0;
    player.close();
    assert.deepEqual(positions, [100]);
  });

  it("audio that was only made ready doesn't count as started", async () => {
    assert.equal(state().started, true);
    player.close();
    await player.load(track, view);
    assert.equal(state().started, false);
    el.ready();
    player.play();
    assert.equal(state().started, true);
    player.close();
  });
});
