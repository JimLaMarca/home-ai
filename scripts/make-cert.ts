// `npm run cert`: makes the HTTPS certificate for the web UI, using openssl.
//
// Two layers, like real HTTPS, just private to your home:
//   certs/ca.crt, ca.key          your own little certificate authority (CA). Made once and
//                                 kept; install ca.crt on your devices to trust it.
//   certs/server.crt, server.key  the server's certificate, signed by your CA, valid for this
//                                 machine's names and IP addresses. Re-made each run.
//
// Re-run it whenever the machine's name or IP address changes. Devices that trust your CA keep
// trusting the new server certificate, so you only install ca.crt once per device.
// The .key files are secrets (git ignores certs/); ca.crt is safe to share.

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "../src/config.ts";

const certDir = config.certDir;
const certPath = (fileName: string) => path.join(certDir, fileName);
const openssl = (args: string[]) => execFileSync("openssl", args, { stdio: ["ignore", "ignore", "pipe"] });
const EC_KEY = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];

mkdirSync(certDir, { recursive: true, mode: 0o700 });

// 1. The CA, made only once.
if (!existsSync(certPath("ca.crt")) || !existsSync(certPath("ca.key"))) {
  openssl([
    "req",
    "-x509",
    ...EC_KEY,
    "-keyout",
    certPath("ca.key"),
    "-out",
    certPath("ca.crt"),
    "-days",
    "3650",
    "-subj",
    `/CN=home-ai local CA (${os.hostname()})`,
    "-addext",
    "basicConstraints=critical,CA:TRUE",
    "-addext",
    "keyUsage=critical,keyCertSign,cRLSign",
  ]);
  chmodSync(certPath("ca.key"), 0o600);
  console.log("Made a new local certificate authority: certs/ca.crt");
} else {
  console.log("Using the existing certificate authority: certs/ca.crt");
}

// 2. The server certificate, for every name and address devices might use to reach this machine.
const host = os
  .hostname()
  .toLowerCase()
  .replace(/\.local$/, "");
const dnsNames = new Set([
  "localhost",
  host,
  `${host}.local`,
  config.publicHost,
  ...config.webAllowedHosts.map((hostname) => hostname.trim().toLowerCase()),
]);
const ips = new Set(["127.0.0.1"]);
for (const addresses of Object.values(os.networkInterfaces())) {
  for (const networkAddress of addresses ?? []) {
    if (networkAddress.family === "IPv4" && !networkAddress.internal) ips.add(networkAddress.address);
  }
}
// Names go in as DNS: entries and IP addresses as IP: entries. A name you added in
// HOME_AI_ALLOWED_HOSTS might be an IP address, so sort those out.
const isIpAddress = (name: string) => /^\d+\.\d+\.\d+\.\d+$/.test(name);
const hostnames = [...dnsNames].filter((name) => !isIpAddress(name));
const ipAddresses = [...ips, ...[...dnsNames].filter(isIpAddress)];
const altNames = [...hostnames.map((name) => `DNS:${name}`), ...ipAddresses.map((ip) => `IP:${ip}`)];

const extFile = certPath("server.ext");
writeFileSync(
  extFile,
  [
    "basicConstraints=CA:FALSE",
    // Which key this is, and which CA signed it. Python, which Mealie runs on, requires both.
    "subjectKeyIdentifier=hash",
    "authorityKeyIdentifier=keyid,issuer",
    "keyUsage=critical,digitalSignature",
    "extendedKeyUsage=serverAuth",
    `subjectAltName=${altNames.join(",")}`,
  ].join("\n"),
);
openssl([
  "req",
  "-new",
  ...EC_KEY,
  "-keyout",
  certPath("server.key"),
  "-out",
  certPath("server.csr"),
  "-subj",
  `/CN=${host}.local`,
]);
openssl([
  "x509",
  "-req",
  "-in",
  certPath("server.csr"),
  "-CA",
  certPath("ca.crt"),
  "-CAkey",
  certPath("ca.key"),
  "-CAcreateserial",
  "-out",
  certPath("server.crt"),
  "-days",
  "825", // Apple devices reject server certificates valid for longer
  "-extfile",
  extFile,
]);
chmodSync(certPath("server.key"), 0o600);
rmSync(certPath("server.csr"));
rmSync(extFile);

console.log(`Made certs/server.crt, valid for 825 days, for:\n  ${[...hostnames, ...ipAddresses].join("\n  ")}`);
console.log(`
Next: so your devices trust it without warnings, install certs/ca.crt on each one once.
With the server running, open https://${host}.local:${config.webPort}/ca.crt on the device:
  iPhone/iPad: install the downloaded profile (Settings > General > VPN & Device Management),
               then turn it on in Settings > General > About > Certificate Trust Settings.
  Android:     Settings > Security > Encryption & credentials > Install a certificate > CA certificate.
  Mac:         open ca.crt, add it to the System keychain, set it to "Always Trust".
  Windows:     open ca.crt > Install Certificate > Local Machine > Trusted Root Certification Authorities.`);
