import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTunnelSettings, getTunnelProblem } from "../../scripts/tunnel.ts";

const ID = "2f1c0000-aaaa-4bbb-8ccc-0123456789ab";

test("the tunnel only answers to the names it's given", () => {
  const settings = JSON.parse(buildTunnelSettings(ID, [{ hostname: "home.example.com", port: 4321 }]));
  assert.deepEqual(settings, {
    tunnel: ID,
    ingress: [{ hostname: "home.example.com", service: "http://127.0.0.1:4321" }, { service: "http_status:404" }],
  });
});

test("the tunnel never runs in front of a server that takes passwords", () => {
  assert.equal(getTunnelProblem(ID, true), null);
  assert.match(getTunnelProblem(ID, false)!, /HOME_AI_BEHIND_PROXY=on/);
  assert.match(getTunnelProblem("home-ai", true)!, /tunnel's ID/);
});
