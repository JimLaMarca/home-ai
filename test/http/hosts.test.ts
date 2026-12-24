import assert from "node:assert/strict";
import os from "node:os";
import { test } from "node:test";
import { getAllowedHostnames, isAllowedHost, isLoopback } from "../../src/http/hosts.ts";

const allowed = getAllowedHostnames(["home-ai.lan"]);

test("allows localhost, this machine's names and IPs, and extras, on our port", () => {
  assert.ok(isAllowedHost("localhost:4321", allowed, 4321, false));
  assert.ok(isAllowedHost("127.0.0.1:4321", allowed, 4321, false));
  assert.ok(isAllowedHost("HOME-AI.lan:4321", allowed, 4321, false));
  const name = os
    .hostname()
    .toLowerCase()
    .replace(/\.local$/, "");
  assert.ok(isAllowedHost(`${name}.local:4321`, allowed, 4321, false));
  assert.ok(isAllowedHost(`${name}:4321`, allowed, 4321, false));
});

test("refuses other names, other ports, and junk", () => {
  assert.ok(!isAllowedHost("evil.example:4321", allowed, 4321, false));
  assert.ok(!isAllowedHost("localhost:9999", allowed, 4321, false));
  assert.ok(!isAllowedHost("localhost", allowed, 4321, false)); // no port means 80
  assert.ok(!isAllowedHost("localhost.evil.example:4321", allowed, 4321, false));
  assert.ok(!isAllowedHost("user@localhost:4321", allowed, 4321, false));
  assert.ok(!isAllowedHost(undefined, allowed, 4321, false));
  assert.ok(!isAllowedHost("", allowed, 4321, false));
});

test("port 80 works without a port in the Host header", () => {
  assert.ok(isAllowedHost("localhost", allowed, 80, false));
});

test("HTTPS works without a port on 443", () => {
  assert.ok(isAllowedHost("home-ai.lan", allowed, 443, true));
  assert.ok(!isAllowedHost("home-ai.lan", allowed, 4321, true));
});

test("knows which bind addresses are local-only", () => {
  assert.ok(isLoopback("127.0.0.1"));
  assert.ok(isLoopback("localhost"));
  assert.ok(!isLoopback("0.0.0.0"));
});
