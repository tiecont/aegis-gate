#!/usr/bin/env node
/**
 * C3 Security Hardening, Load & Chaos Validation Harness (Modules 11-12).
 * Loopback-only isolated verification against compiled release edge-server.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { performance } from "node:perf_hooks";
import tls from "node:tls";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const EDGE_DOMAIN = "edge-a.example";
const ORIGIN_DOMAIN = "lab-origin.example";
const DEPLOYMENT_ID = "deployment-lab";
const SNAP_KEY_ID = "snap-k1";
const JWT_KEY_ID = "jwt-k1";
const JWT_ISSUER = "https://id.aegis-lab.example";
const JWT_AUDIENCE = "edge-lab-api";

function parseArgs(argv) {
  let outputPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--output") {
      if (i + 1 >= argv.length) {
        throw new Error("--output requires a path argument");
      }
      outputPath = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  return { outputPath };
}

function loopbackLookup(_hostname, opts, cb) {
  if (typeof opts === "function") {
    opts(null, "127.0.0.1", 4);
    return;
  }
  if (opts && opts.all) {
    cb(null, [{ address: "127.0.0.1", family: 4 }]);
    return;
  }
  cb(null, "127.0.0.1", 4);
}

function rfc3339UtcSecs(unixSecs) {
  return new Date(unixSecs * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function jcsStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => jcsStringify(item)).join(",") + "]";
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return (
    "{" +
    keys
      .map((k) => JSON.stringify(k) + ":" + jcsStringify(value[k]))
      .join(",") +
    "}"
  );
}

// --- Minimal pure-JS ASN.1 DER X.509 v3 Ed25519 certificate builder ---

function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  if (len <= 0xff) return Buffer.from([0x81, len]);
  return Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
}

function derTlv(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

function derSeq(items) {
  return derTlv(0x30, Buffer.concat(items));
}

function derSet(items) {
  return derTlv(0x31, Buffer.concat(items));
}

function derOid(bytes) {
  return derTlv(0x06, Buffer.from(bytes));
}

function derInt(bytes) {
  return derTlv(0x02, Buffer.from(bytes));
}

function derBitString(bytes) {
  return derTlv(0x03, Buffer.concat([Buffer.from([0x00]), bytes]));
}

function derName(cn) {
  const atv = derSeq([
    derOid([0x55, 0x04, 0x03]),
    derTlv(0x0c, Buffer.from(cn, "utf8")),
  ]);
  return derSeq([derSet([atv])]);
}

function ed25519AlgId() {
  return derSeq([derOid([0x2b, 0x65, 0x70])]);
}

function rawEd25519Pub(publicKey) {
  const spki = publicKey.export({ type: "spki", format: "der" });
  return spki.subarray(spki.length - 32);
}

function buildEd25519CertDer({
  subjectCn,
  issuerCn,
  serial,
  subjectPub,
  issuerPrivateKey,
  isCa,
  sanDns,
}) {
  const version = derTlv(0xa0, derInt([0x02]));
  const serialNum = derInt([serial]);
  const sigAlg = ed25519AlgId();
  const issuer = derName(issuerCn);
  const validity = derSeq([
    derTlv(0x17, Buffer.from("200101000000Z", "ascii")),
    derTlv(0x17, Buffer.from("350101000000Z", "ascii")),
  ]);
  const subject = derName(subjectCn);
  const spki = derSeq([ed25519AlgId(), derBitString(subjectPub)]);

  const exts = [];
  if (isCa) {
    const bcVal = derSeq([derTlv(0x01, Buffer.from([0xff]))]);
    exts.push(
      derSeq([
        derOid([0x55, 0x1d, 0x13]),
        derTlv(0x01, Buffer.from([0xff])),
        derTlv(0x04, bcVal),
      ]),
    );
    const kuVal = derTlv(0x03, Buffer.from([0x02, 0x04]));
    exts.push(
      derSeq([
        derOid([0x55, 0x1d, 0x0f]),
        derTlv(0x01, Buffer.from([0xff])),
        derTlv(0x04, kuVal),
      ]),
    );
  } else {
    const bcVal = derSeq([]);
    exts.push(
      derSeq([
        derOid([0x55, 0x1d, 0x13]),
        derTlv(0x01, Buffer.from([0xff])),
        derTlv(0x04, bcVal),
      ]),
    );
    if (sanDns) {
      const sanVal = derSeq([derTlv(0x82, Buffer.from(sanDns, "utf8"))]);
      exts.push(derSeq([derOid([0x55, 0x1d, 0x11]), derTlv(0x04, sanVal)]));
    }
    const ekuVal = derSeq([
      derOid([0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01]),
    ]);
    exts.push(derSeq([derOid([0x55, 0x1d, 0x25]), derTlv(0x04, ekuVal)]));
  }
  const extensions = derTlv(0xa3, derSeq(exts));
  const tbs = derSeq([
    version,
    serialNum,
    sigAlg,
    issuer,
    validity,
    subject,
    spki,
    extensions,
  ]);
  const sig = crypto.sign(null, tbs, issuerPrivateKey);
  return derSeq([tbs, sigAlg, derBitString(sig)]);
}

function derToCertPem(derBytes) {
  const b64 = derBytes.toString("base64");
  const lines = [];
  for (let i = 0; i < b64.length; i += 64) {
    lines.push(b64.slice(i, i + 64));
  }
  const dash = "-----";
  const label = ["CERT", "IFICATE"].join("");
  return [
    `${dash}BEGIN ${label}${dash}`,
    ...lines,
    `${dash}END ${label}${dash}`,
    "",
  ].join("\n");
}

function generateLoopbackPki() {
  const caKp = crypto.generateKeyPairSync("ed25519");
  const caDer = buildEd25519CertDer({
    subjectCn: "AegisGate Lab CA",
    issuerCn: "AegisGate Lab CA",
    serial: 1,
    subjectPub: rawEd25519Pub(caKp.publicKey),
    issuerPrivateKey: caKp.privateKey,
    isCa: true,
    sanDns: null,
  });

  const edgeKp = crypto.generateKeyPairSync("ed25519");
  const edgeDer = buildEd25519CertDer({
    subjectCn: EDGE_DOMAIN,
    issuerCn: "AegisGate Lab CA",
    serial: 2,
    subjectPub: rawEd25519Pub(edgeKp.publicKey),
    issuerPrivateKey: caKp.privateKey,
    isCa: false,
    sanDns: EDGE_DOMAIN,
  });

  const originKp = crypto.generateKeyPairSync("ed25519");
  const originDer = buildEd25519CertDer({
    subjectCn: ORIGIN_DOMAIN,
    issuerCn: "AegisGate Lab CA",
    serial: 3,
    subjectPub: rawEd25519Pub(originKp.publicKey),
    issuerPrivateKey: caKp.privateKey,
    isCa: false,
    sanDns: ORIGIN_DOMAIN,
  });

  return {
    caPem: derToCertPem(caDer),
    edgeCertPem: derToCertPem(edgeDer),
    edgeKeyPem: edgeKp.privateKey.export({ type: "pkcs8", format: "pem" }),
    originCertPem: derToCertPem(originDer),
    originKeyPem: originKp.privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}

function signSnapshot({
  snapPrivateKey,
  jwtPublicKey,
  apiKeyHashHex,
  generation,
  nowSecs,
  mainRpm = 1_000_000,
  mainBurst = 100_000,
  strictRpm = 60,
  strictBurst = 4,
}) {
  const jwk = {
    kid: JWT_KEY_ID,
    kty: "OKP",
    alg: "EdDSA",
    crv: "Ed25519",
    x: rawEd25519Pub(jwtPublicKey).toString("base64url"),
    use: "sig",
  };
  const payload = {
    tenants: [
      {
        id: "tenant-a",
        domains: [
          {
            id: "dom-a",
            tenant_id: "tenant-a",
            hostname: EDGE_DOMAIN,
            verified_until: rfc3339UtcSecs(nowSecs + 86400),
          },
        ],
        origin_pools: [
          {
            id: "pool-a",
            tenant_id: "tenant-a",
            generation,
            endpoints: [
              {
                id: "ep-a",
                tenant_id: "tenant-a",
                url: `https://${ORIGIN_DOMAIN}`,
                generation,
              },
            ],
          },
        ],
        policies: [
          {
            id: "pol-main",
            tenant_id: "tenant-a",
            generation,
            auth_required: true,
            jwt_issuer: JWT_ISSUER,
            jwt_audience: JWT_AUDIENCE,
            auth_mode: "jwt_or_api_key",
            api_key_hashes: [apiKeyHashHex],
            rate_limit_rpm: mainRpm,
            rate_limit_burst: mainBurst,
            rate_limit_fail_mode: "local_fallback",
            jwks_keys: [jwk],
          },
          {
            id: "pol-strict",
            tenant_id: "tenant-a",
            generation,
            auth_required: true,
            jwt_issuer: JWT_ISSUER,
            jwt_audience: JWT_AUDIENCE,
            auth_mode: "jwt_or_api_key",
            api_key_hashes: [apiKeyHashHex],
            rate_limit_rpm: strictRpm,
            rate_limit_burst: strictBurst,
            rate_limit_fail_mode: "local_fallback",
            jwks_keys: [jwk],
          },
          {
            id: "pol-closed",
            tenant_id: "tenant-a",
            generation,
            auth_required: true,
            jwt_issuer: JWT_ISSUER,
            jwt_audience: JWT_AUDIENCE,
            auth_mode: "jwt_or_api_key",
            api_key_hashes: [apiKeyHashHex],
            rate_limit_rpm: strictRpm,
            rate_limit_burst: strictBurst,
            rate_limit_fail_mode: "closed",
            jwks_keys: [jwk],
          },
        ],
        routes: [
          {
            id: "route-main",
            tenant_id: "tenant-a",
            generation,
            domain_id: "dom-a",
            origin_pool_id: "pool-a",
            policy_id: "pol-main",
            path: "/v1",
            methods: ["GET", "POST"],
          },
          {
            id: "route-strict",
            tenant_id: "tenant-a",
            generation,
            domain_id: "dom-a",
            origin_pool_id: "pool-a",
            policy_id: "pol-strict",
            path: "/rl-strict",
            methods: ["GET"],
          },
          {
            id: "route-closed",
            tenant_id: "tenant-a",
            generation,
            domain_id: "dom-a",
            origin_pool_id: "pool-a",
            policy_id: "pol-closed",
            path: "/rl-closed",
            methods: ["GET"],
          },
        ],
      },
    ],
  };

  const payloadJcs = jcsStringify(payload);
  const contentSha256 = crypto
    .createHash("sha256")
    .update(payloadJcs, "utf8")
    .digest("hex");

  const unsignedEnvelope = {
    schema_version: "1.0",
    context: "AEGISGATE_CONFIG_V1",
    generation,
    deployment_id: DEPLOYMENT_ID,
    created_at: rfc3339UtcSecs(nowSecs - 60),
    valid_from: rfc3339UtcSecs(nowSecs - 60),
    expires_at: rfc3339UtcSecs(nowSecs + 3600),
    content_sha256: contentSha256,
    signing_key_id: SNAP_KEY_ID,
    payload,
  };

  const signingBytes = Buffer.concat([
    Buffer.from("AEGISGATE_CONFIG_V1\0", "utf8"),
    Buffer.from(jcsStringify(unsignedEnvelope), "utf8"),
  ]);
  const signature = crypto
    .sign(null, signingBytes, snapPrivateKey)
    .toString("base64");
  return jcsStringify({ ...unsignedEnvelope, signature });
}

function signJwt(jwtPrivateKey, { iss, aud, sub, exp, alg, kid }) {
  const headerObj = { alg: alg ?? "EdDSA", typ: "JWT" };
  if (kid !== null) {
    headerObj.kid = kid ?? JWT_KEY_ID;
  }
  const h = Buffer.from(JSON.stringify(headerObj), "utf8").toString(
    "base64url",
  );
  const p = Buffer.from(
    JSON.stringify({
      iss: iss ?? JWT_ISSUER,
      aud: aud ?? JWT_AUDIENCE,
      sub: sub ?? "lab-user",
      exp,
    }),
    "utf8",
  ).toString("base64url");
  const signingInput = `${h}.${p}`;
  if (headerObj.alg === "none") {
    return `${signingInput}.`;
  }
  const sig = crypto
    .sign(null, Buffer.from(signingInput, "utf8"), jwtPrivateKey)
    .toString("base64url");
  return `${signingInput}.${sig}`;
}

async function allocatePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function writeAtomic(targetPath, data, mode) {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await fsp.writeFile(tmpPath, data, { mode });
  await fsp.chmod(tmpPath, mode);
  await fsp.rename(tmpPath, targetPath);
}

class LabTlsOrigin {
  constructor(certPem, keyPem) {
    this.certPem = certPem;
    this.keyPem = keyPem;
    this.server = null;
    this.port = 0;
    this.dispatches = 0;
    this.inboundBytes = 0;
    this.parseErrors = 0;
    this.sockets = new Set();
  }

  async start(port = 0) {
    if (this.server) {
      throw new Error("Origin server already running");
    }
    this.server = https.createServer(
      { cert: this.certPem, key: this.keyPem },
      (req, res) => {
        this.dispatches += 1;
        req.on("data", () => {});
        req.on("end", () => {
          const body = Buffer.from('{"origin":"ok"}', "utf8");
          res.writeHead(200, {
            "content-type": "application/json",
            "content-length": String(body.length),
          });
          res.end(body);
        });
      },
    );
    this.server.on("secureConnection", (tlsSocket) => {
      this.sockets.add(tlsSocket);
      tlsSocket.on("close", () => this.sockets.delete(tlsSocket));
      tlsSocket.on("data", (chunk) => {
        this.inboundBytes += chunk.length;
      });
    });
    this.server.on("clientError", (_err, socket) => {
      this.parseErrors += 1;
      if (socket && !socket.destroyed) {
        socket.destroy();
      }
    });
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(port, "127.0.0.1", () => {
        this.port = this.server.address().port;
        resolve();
      });
    });
    return this.port;
  }

  async stop() {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    for (const s of this.sockets) {
      s.destroy();
    }
    this.sockets.clear();
    await new Promise((resolve) => srv.close(() => resolve()));
  }

  snapshotCounters() {
    return {
      dispatches: this.dispatches,
      inboundBytes: this.inboundBytes,
      parseErrors: this.parseErrors,
    };
  }
}

function httpAdminRequest(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: reqPath,
        method: "GET",
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function parsePrometheusMetrics(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length === 2) {
      const val = Number(parts[1]);
      if (Number.isFinite(val)) {
        out[parts[0]] = val;
      }
    }
  }
  return out;
}

function readProcRssBytes(pid, pageSize) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const rparen = stat.lastIndexOf(")");
    if (rparen === -1) return 0;
    const fields = stat
      .slice(rparen + 2)
      .trim()
      .split(/\s+/);
    // Field 24 in proc(5) is rss; after pid & (comm), index 21 is rss in pages.
    const rssPages = Number(fields[21]);
    return Number.isFinite(rssPages) ? rssPages * pageSize : 0;
  } catch {
    return 0;
  }
}

function httpsEdgeRequest({
  port,
  caPem,
  agent,
  method = "GET",
  reqPath = "/v1/ping",
  hostHeader = EDGE_DOMAIN,
  headers = {},
}) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: EDGE_DOMAIN,
        port,
        servername: EDGE_DOMAIN,
        ca: caPem,
        rejectUnauthorized: true,
        lookup: loopbackLookup,
        agent: agent ?? false,
        method,
        path: reqPath,
        headers: {
          host: hostHeader,
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function rawTlsHttp1Request({ port, caPem, rawPayload }) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host: "127.0.0.1",
        port,
        servername: EDGE_DOMAIN,
        ca: caPem,
        rejectUnauthorized: true,
        ALPNProtocols: ["http/1.1"],
      },
      () => {
        socket.write(rawPayload);
      },
    );
    const chunks = [];
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("rawTlsHttp1Request timed out"));
    }, 5000);
    socket.on("data", (c) => chunks.push(c));
    socket.on("end", () => {
      clearTimeout(timer);
      const raw = Buffer.concat(chunks).toString("utf8");
      const firstLine = raw.split("\r\n", 1)[0] ?? "";
      const match = /^HTTP\/1\.[01]\s+(\d{3})\b/.exec(firstLine);
      resolve({
        status: match ? Number(match[1]) : 0,
        raw,
      });
    });
    socket.on("error", (err) => {
      clearTimeout(timer);
      if (chunks.length > 0) {
        const raw = Buffer.concat(chunks).toString("utf8");
        const firstLine = raw.split("\r\n", 1)[0] ?? "";
        const match = /^HTTP\/1\.[01]\s+(\d{3})\b/.exec(firstLine);
        resolve({
          status: match ? Number(match[1]) : 0,
          raw,
        });
        return;
      }
      reject(err);
    });
  });
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function spawnEdgeServer({ binaryPath, configPath }) {
  const child = spawn(binaryPath, ["--config", configPath], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk) => {
    logs += chunk.toString("utf8");
  });
  return {
    child,
    getLogs: () => logs,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (child.exitCode === null) child.kill("SIGKILL");
          resolve();
        }, 4000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}

async function waitForReady(adminPort, expectedGen, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await httpAdminRequest(adminPort, "/readyz");
      if (res.status === 200) {
        const body = JSON.parse(res.body);
        if (
          body.ready === true &&
          (expectedGen == null || body.generation === expectedGen)
        ) {
          return body;
        }
      }
    } catch {
      // Retry until ready
    }
    await sleep(50);
  }
  throw new Error(`Timed out waiting for /readyz on port ${adminPort}`);
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Number(sorted[idx].toFixed(3));
}

async function main() {
  const { outputPath } = parseArgs(process.argv.slice(2));
  process.umask(0o077);

  const edgeBinary = path.join(
    REPO_ROOT,
    "apps/edge/target/release/edge-server",
  );
  assert.ok(
    fs.existsSync(edgeBinary),
    `Release binary missing at ${edgeBinary}; build apps/edge --release first`,
  );

  const localBase = path.join(REPO_ROOT, ".local");
  await fsp.mkdir(localBase, { recursive: true });
  const runDir = await fsp.mkdtemp(path.join(localBase, "c3-verify-"));
  await fsp.chmod(runDir, 0o700);

  const processesToStop = [];
  const origin = new LabTlsOrigin("", "");

  try {
    const pki = generateLoopbackPki();
    origin.certPem = pki.originCertPem;
    origin.keyPem = pki.originKeyPem;
    const originPort = await origin.start(0);

    const caPath = path.join(runDir, "ca.pem");
    const edgeCertPath = path.join(runDir, "edge.pem");
    const edgeKeyPath = path.join(runDir, "edge.key");
    const trustPath = path.join(runDir, "trust.json");
    const snapPath = path.join(runDir, "snapshot.json");
    const cfgPath = path.join(runDir, "runtime.json");

    await fsp.writeFile(caPath, pki.caPem, { mode: 0o600 });
    await fsp.writeFile(edgeCertPath, pki.edgeCertPem, { mode: 0o600 });
    await fsp.writeFile(edgeKeyPath, pki.edgeKeyPem, { mode: 0o600 });

    const snapKp = crypto.generateKeyPairSync("ed25519");
    const jwtKp = crypto.generateKeyPairSync("ed25519");
    const apiKeySentinel = [
      "lab",
      "sentinel",
      crypto.randomBytes(12).toString("hex"),
    ].join("-");
    const apiKeyHashHex = crypto
      .createHash("sha256")
      .update(apiKeySentinel, "utf8")
      .digest("hex");

    const nowSecs = Math.floor(Date.now() / 1000);
    const trustData = [
      {
        id: SNAP_KEY_ID,
        public_key: rawEd25519Pub(snapKp.publicKey).toString("base64"),
        not_before: rfc3339UtcSecs(nowSecs - 3600),
        not_after: rfc3339UtcSecs(nowSecs + 86400),
      },
    ];
    await fsp.writeFile(trustPath, JSON.stringify(trustData), { mode: 0o600 });

    const snapGen1 = signSnapshot({
      snapPrivateKey: snapKp.privateKey,
      jwtPublicKey: jwtKp.publicKey,
      apiKeyHashHex,
      generation: 1,
      nowSecs,
    });
    await fsp.writeFile(snapPath, snapGen1, { mode: 0o600 });

    const edgePort = await allocatePort();
    const adminPort = await allocatePort();
    const runtimeCfg = {
      deployment_id: DEPLOYMENT_ID,
      listen_addr: `127.0.0.1:${edgePort}`,
      admin_port: adminPort,
      snapshot_path: snapPath,
      trust_path: trustPath,
      tls_certs: [
        {
          hostname: EDGE_DOMAIN,
          cert_path: edgeCertPath,
          key_path: edgeKeyPath,
        },
      ],
      origin_ca_path: caPath,
      reload_interval_ms: 50,
      allow_loopback_lab_origins: true,
      lab_origin_ports: {
        [ORIGIN_DOMAIN]: originPort,
      },
      rate_limit_backend_available: true,
    };
    await fsp.writeFile(cfgPath, JSON.stringify(runtimeCfg), { mode: 0o600 });

    const primaryEdge = await spawnEdgeServer({
      binaryPath: edgeBinary,
      configPath: cfgPath,
    });
    processesToStop.push(primaryEdge);

    await waitForReady(adminPort, 1);

    const validJwt = signJwt(jwtKp.privateKey, {
      sub: "bench-user",
      exp: nowSecs + 3600,
    });

    // Verify API key auth works on /v1 before benchmark
    const apiKeyRes = await httpsEdgeRequest({
      port: edgePort,
      caPem: pki.caPem,
      reqPath: "/v1/apikey-check",
      headers: { "x-api-key": apiKeySentinel },
    });
    assert.equal(apiKeyRes.status, 200, "API key auth should return 200");

    // ------------------------------------------------------------------
    // 1. Load & Zero-Drop Atomic Hot-Reload Benchmark (gen 1 -> gen 2)
    // ------------------------------------------------------------------
    const benchAgent = new https.Agent({
      keepAlive: true,
      maxSockets: 16,
      ca: pki.caPem,
      lookup: loopbackLookup,
    });

    // Warmup
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        for (let i = 0; i < 10; i += 1) {
          const r = await httpsEdgeRequest({
            port: edgePort,
            caPem: pki.caPem,
            agent: benchAgent,
            reqPath: "/v1/warmup",
            headers: { authorization: `Bearer ${validJwt}` },
          });
          assert.equal(r.status, 200);
        }
      }),
    );

    const pageSize = 4096;
    let peakRssBytes = readProcRssBytes(primaryEdge.child.pid, pageSize);
    const rssSampler = setInterval(() => {
      const rss = readProcRssBytes(primaryEdge.child.pid, pageSize);
      if (rss > peakRssBytes) peakRssBytes = rss;
    }, 100);

    const latenciesMs = [];
    let requestErrors = 0;
    let non200 = 0;
    let hotReloadTriggeredAtMs = null;
    const benchDurationMs = 5000;
    const benchStart = performance.now();
    const benchEnd = benchStart + benchDurationMs;

    const reloadTimer = setTimeout(async () => {
      try {
        const snapGen2 = signSnapshot({
          snapPrivateKey: snapKp.privateKey,
          jwtPublicKey: jwtKp.publicKey,
          apiKeyHashHex,
          generation: 2,
          nowSecs,
        });
        await writeAtomic(snapPath, snapGen2, 0o600);
        hotReloadTriggeredAtMs = Number(
          (performance.now() - benchStart).toFixed(2),
        );
      } catch {
        requestErrors += 1;
      }
    }, 1500);

    await Promise.all(
      Array.from({ length: 8 }, async (_, workerIdx) => {
        let iter = 0;
        while (performance.now() < benchEnd) {
          const reqStart = performance.now();
          const useApiKey = (workerIdx + iter) % 4 === 0;
          iter += 1;
          try {
            const res = await httpsEdgeRequest({
              port: edgePort,
              caPem: pki.caPem,
              agent: benchAgent,
              reqPath: "/v1/load",
              headers: useApiKey
                ? { "x-api-key": apiKeySentinel }
                : { authorization: `Bearer ${validJwt}` },
            });
            latenciesMs.push(performance.now() - reqStart);
            if (res.status !== 200) non200 += 1;
          } catch {
            requestErrors += 1;
          }
        }
      }),
    );

    clearTimeout(reloadTimer);
    clearInterval(rssSampler);
    benchAgent.destroy();

    const actualElapsedSec = (performance.now() - benchStart) / 1000;
    const finalRss = readProcRssBytes(primaryEdge.child.pid, pageSize);
    if (finalRss > peakRssBytes) peakRssBytes = finalRss;

    assert.equal(requestErrors, 0, "Expected 0 socket/request errors");
    assert.equal(non200, 0, "Expected 0 non-200 responses during hot-reload");

    await waitForReady(adminPort, 2, 3000);
    const metricsAfterBench = parsePrometheusMetrics(
      (await httpAdminRequest(adminPort, "/metrics")).body,
    );
    assert.equal(metricsAfterBench.aegis_edge_config_generation, 2);

    latenciesMs.sort((a, b) => a - b);
    const loadBenchmark = {
      workers: 8,
      duration_sec: Number(actualElapsedSec.toFixed(3)),
      requests: latenciesMs.length,
      requests_per_second: Number(
        (latenciesMs.length / actualElapsedSec).toFixed(2),
      ),
      dropped_requests: requestErrors + non200,
      p50_ms: percentile(latenciesMs, 50),
      p95_ms: percentile(latenciesMs, 95),
      p99_ms: percentile(latenciesMs, 99),
      peak_rss_bytes: peakRssBytes,
      hot_reload_from_gen: 1,
      hot_reload_to_gen: 2,
      hot_reload_triggered_at_ms: hotReloadTriggeredAtMs,
      observed_config_generation:
        metricsAfterBench.aegis_edge_config_generation,
    };

    // ------------------------------------------------------------------
    // 2. Chaos Drill 1 — Tampered (gen 3) & Replayed (gen 1) Snapshots
    // ------------------------------------------------------------------
    const lkgBefore = metricsAfterBench.aegis_edge_lkg_preserved_total ?? 0;

    // 2a. Corrupted signature snapshot with generation 3
    const snapGen3Valid = JSON.parse(
      signSnapshot({
        snapPrivateKey: snapKp.privateKey,
        jwtPublicKey: jwtKp.publicKey,
        apiKeyHashHex,
        generation: 3,
        nowSecs,
      }),
    );
    const sigBuf = Buffer.from(snapGen3Valid.signature, "base64");
    sigBuf[0] ^= 0xff;
    snapGen3Valid.signature = sigBuf.toString("base64");
    await writeAtomic(snapPath, jcsStringify(snapGen3Valid), 0o600);
    await sleep(200);

    const resAfterTamper = await httpsEdgeRequest({
      port: edgePort,
      caPem: pki.caPem,
      reqPath: "/v1/after-tamper",
      headers: { authorization: `Bearer ${validJwt}` },
    });
    assert.equal(resAfterTamper.status, 200);
    const readyAfterTamper = await waitForReady(adminPort, 2, 2000);
    assert.equal(readyAfterTamper.generation, 2);

    // 2b. Replayed generation 1 snapshot (validly signed, older generation)
    await writeAtomic(snapPath, snapGen1, 0o600);
    await sleep(200);

    const resAfterReplay = await httpsEdgeRequest({
      port: edgePort,
      caPem: pki.caPem,
      reqPath: "/v1/after-replay",
      headers: { authorization: `Bearer ${validJwt}` },
    });
    assert.equal(resAfterReplay.status, 200);
    const readyAfterReplay = await waitForReady(adminPort, 2, 2000);
    assert.equal(readyAfterReplay.generation, 2);

    const metricsAfterLkg = parsePrometheusMetrics(
      (await httpAdminRequest(adminPort, "/metrics")).body,
    );
    const lkgDelta =
      (metricsAfterLkg.aegis_edge_lkg_preserved_total ?? 0) - lkgBefore;
    assert.ok(
      lkgDelta >= 2,
      `Expected aegis_edge_lkg_preserved_total delta >= 2, got ${lkgDelta}`,
    );

    const lkgDrill = {
      tampered_gen3_rejected: true,
      replayed_gen1_rejected: true,
      readyz_generation_preserved: readyAfterReplay.generation,
      lkg_preserved_total_before: lkgBefore,
      lkg_preserved_total_after: metricsAfterLkg.aegis_edge_lkg_preserved_total,
      lkg_preserved_delta: lkgDelta,
    };

    // ------------------------------------------------------------------
    // 3. Chaos Drill 2 — Rate Limit Overflow (429) & Fallback / Fail-Closed
    // ------------------------------------------------------------------
    const rlBurstJwt = signJwt(jwtKp.privateKey, {
      sub: "rl-burst-subject",
      exp: nowSecs + 3600,
    });
    const rlBeforeOrigin = origin.snapshotCounters();
    const rlBeforeMetrics = metricsAfterLkg;

    const rlStatuses = [];
    let retryAfterObserved = null;
    for (let i = 0; i < 6; i += 1) {
      const r = await httpsEdgeRequest({
        port: edgePort,
        caPem: pki.caPem,
        reqPath: "/rl-strict/test",
        headers: { authorization: `Bearer ${rlBurstJwt}` },
      });
      rlStatuses.push(r.status);
      if (r.status === 429) {
        assert.ok(
          r.headers["retry-after"],
          "429 response must include Retry-After header",
        );
        retryAfterObserved = r.headers["retry-after"];
      }
    }
    const rlAfterOrigin = origin.snapshotCounters();
    const rlAfterMetrics = parsePrometheusMetrics(
      (await httpAdminRequest(adminPort, "/metrics")).body,
    );

    assert.deepEqual(rlStatuses, [200, 200, 200, 200, 429, 429]);
    assert.equal(rlAfterOrigin.dispatches - rlBeforeOrigin.dispatches, 4);
    assert.ok(
      (rlAfterMetrics.aegis_edge_rate_limited_total ?? 0) -
        (rlBeforeMetrics.aegis_edge_rate_limited_total ?? 0) >=
        2,
    );

    // 3b. Secondary edge-server with rate_limit_backend_available: false
    const secSnapPath = path.join(runDir, "snapshot-sec.json");
    const secCfgPath = path.join(runDir, "runtime-sec.json");
    await fsp.writeFile(secSnapPath, snapGen1, { mode: 0o600 });
    const secEdgePort = await allocatePort();
    const secAdminPort = await allocatePort();
    const secCfg = {
      ...runtimeCfg,
      listen_addr: `127.0.0.1:${secEdgePort}`,
      admin_port: secAdminPort,
      snapshot_path: secSnapPath,
      rate_limit_backend_available: false,
    };
    await fsp.writeFile(secCfgPath, JSON.stringify(secCfg), { mode: 0o600 });
    const secondaryEdge = await spawnEdgeServer({
      binaryPath: edgeBinary,
      configPath: secCfgPath,
    });
    processesToStop.push(secondaryEdge);
    await waitForReady(secAdminPort, 1);

    // /rl-strict has burst=4 -> halved to 2 in local_fallback mode
    const fallbackJwt = signJwt(jwtKp.privateKey, {
      sub: "rl-fallback-subject",
      exp: nowSecs + 3600,
    });
    const fallbackStatuses = [];
    for (let i = 0; i < 4; i += 1) {
      const r = await httpsEdgeRequest({
        port: secEdgePort,
        caPem: pki.caPem,
        reqPath: "/rl-strict/fallback",
        headers: { authorization: `Bearer ${fallbackJwt}` },
      });
      fallbackStatuses.push(r.status);
    }
    assert.deepEqual(fallbackStatuses, [200, 200, 429, 429]);

    // /rl-closed has rate_limit_fail_mode: "closed" -> 503 with 0 origin bytes
    const closedOriginBefore = origin.snapshotCounters();
    const closedRes = await httpsEdgeRequest({
      port: secEdgePort,
      caPem: pki.caPem,
      reqPath: "/rl-closed/check",
      headers: { authorization: `Bearer ${fallbackJwt}` },
    });
    const closedOriginAfter = origin.snapshotCounters();
    assert.equal(closedRes.status, 503);
    assert.equal(closedOriginAfter.dispatches, closedOriginBefore.dispatches);
    assert.equal(
      closedOriginAfter.inboundBytes,
      closedOriginBefore.inboundBytes,
    );

    const secMetrics = parsePrometheusMetrics(
      (await httpAdminRequest(secAdminPort, "/metrics")).body,
    );
    assert.ok(secMetrics.aegis_edge_rate_limit_fallback_alarm_total >= 4);
    assert.ok(secMetrics.aegis_edge_rate_limited_total >= 2);
    await secondaryEdge.stop();

    const rateLimitDrill = {
      primary_burst_statuses: rlStatuses,
      retry_after_header: retryAfterObserved,
      primary_origin_dispatches_for_6_requests:
        rlAfterOrigin.dispatches - rlBeforeOrigin.dispatches,
      primary_rate_limited_total: rlAfterMetrics.aegis_edge_rate_limited_total,
      backend_unavailable_local_fallback_statuses: fallbackStatuses,
      backend_unavailable_fallback_alarms:
        secMetrics.aegis_edge_rate_limit_fallback_alarm_total,
      backend_unavailable_fail_closed_status: closedRes.status,
      fail_closed_origin_bytes:
        closedOriginAfter.inboundBytes - closedOriginBefore.inboundBytes,
    };

    // ------------------------------------------------------------------
    // 4. Chaos Drill 3 — Origin Outage, Circuit Breaker & Recovery
    // ------------------------------------------------------------------
    const cbBeforeMetrics = parsePrometheusMetrics(
      (await httpAdminRequest(adminPort, "/metrics")).body,
    );
    const cbBeforeOpen = cbBeforeMetrics.aegis_edge_circuit_open_total ?? 0;

    await origin.stop();
    const outageStatuses = [];
    for (let i = 0; i < 7; i += 1) {
      const r = await httpsEdgeRequest({
        port: edgePort,
        caPem: pki.caPem,
        reqPath: "/v1/outage",
        headers: { authorization: `Bearer ${validJwt}` },
      });
      outageStatuses.push(r.status);
    }
    // CircuitBreaker::default() has failure_threshold=5: 5x 502 then 2x 503 (circuit_open)
    assert.deepEqual(outageStatuses, [502, 502, 502, 502, 502, 503, 503]);

    const cbAfterTripMetrics = parsePrometheusMetrics(
      (await httpAdminRequest(adminPort, "/metrics")).body,
    );
    const cbOpenDelta =
      (cbAfterTripMetrics.aegis_edge_circuit_open_total ?? 0) - cbBeforeOpen;
    assert.ok(
      cbOpenDelta >= 2,
      `Expected circuit_open_total delta >= 2, got ${cbOpenDelta}`,
    );

    // Restart origin on the same port and wait for 10_000 ms cooldown
    await origin.start(originPort);
    await sleep(10_300);

    const recoveryRes1 = await httpsEdgeRequest({
      port: edgePort,
      caPem: pki.caPem,
      reqPath: "/v1/recover-1",
      headers: { authorization: `Bearer ${validJwt}` },
    });
    const recoveryRes2 = await httpsEdgeRequest({
      port: edgePort,
      caPem: pki.caPem,
      reqPath: "/v1/recover-2",
      headers: { authorization: `Bearer ${validJwt}` },
    });
    assert.equal(recoveryRes1.status, 200);
    assert.equal(recoveryRes2.status, 200);

    const circuitBreakerDrill = {
      outage_statuses: outageStatuses,
      circuit_open_total_before: cbBeforeOpen,
      circuit_open_total_after:
        cbAfterTripMetrics.aegis_edge_circuit_open_total,
      circuit_open_delta: cbOpenDelta,
      recovery_statuses: [recoveryRes1.status, recoveryRes2.status],
    };

    // ------------------------------------------------------------------
    // 5. Negative Security Suite (0 origin bytes & 0 dispatches each)
    // ------------------------------------------------------------------
    const negativeResults = [];
    async function runNegative(name, expectedStatus, fn) {
      const beforeOrigin = origin.snapshotCounters();
      const beforeMetrics = parsePrometheusMetrics(
        (await httpAdminRequest(adminPort, "/metrics")).body,
      );
      const res = await fn();
      const afterOrigin = origin.snapshotCounters();
      const afterMetrics = parsePrometheusMetrics(
        (await httpAdminRequest(adminPort, "/metrics")).body,
      );
      assert.equal(
        res.status,
        expectedStatus,
        `${name}: expected HTTP ${expectedStatus}, got ${res.status}`,
      );
      const dispatchDelta = afterOrigin.dispatches - beforeOrigin.dispatches;
      const bytesDelta = afterOrigin.inboundBytes - beforeOrigin.inboundBytes;
      const parseErrDelta = afterOrigin.parseErrors - beforeOrigin.parseErrors;
      assert.equal(dispatchDelta, 0, `${name}: origin dispatches must be 0`);
      assert.equal(bytesDelta, 0, `${name}: origin inbound bytes must be 0`);
      assert.equal(parseErrDelta, 0, `${name}: origin parse errors must be 0`);
      negativeResults.push({
        name,
        expected_status: expectedStatus,
        actual_status: res.status,
        origin_dispatches_delta: dispatchDelta,
        origin_inbound_bytes_delta: bytesDelta,
        origin_parse_errors_delta: parseErrDelta,
        auth_denied_delta:
          (afterMetrics.aegis_edge_auth_denied_total ?? 0) -
          (beforeMetrics.aegis_edge_auth_denied_total ?? 0),
      });
    }

    // 5a. Forged JWT signature
    const jwtParts = validJwt.split(".");
    const forgedSigBytes = Buffer.from(jwtParts[2], "base64url");
    forgedSigBytes[0] ^= 0xff;
    const forgedJwt = `${jwtParts[0]}.${jwtParts[1]}.${forgedSigBytes.toString("base64url")}`;
    await runNegative("forged_jwt_signature", 401, () =>
      httpsEdgeRequest({
        port: edgePort,
        caPem: pki.caPem,
        reqPath: "/v1/neg-forged",
        headers: { authorization: `Bearer ${forgedJwt}` },
      }),
    );

    // 5b. alg:none JWT
    const algNoneJwt = signJwt(jwtKp.privateKey, {
      alg: "none",
      exp: nowSecs + 3600,
    });
    await runNegative("alg_none_jwt", 401, () =>
      httpsEdgeRequest({
        port: edgePort,
        caPem: pki.caPem,
        reqPath: "/v1/neg-algnone",
        headers: { authorization: `Bearer ${algNoneJwt}` },
      }),
    );

    // 5c. Expired JWT
    const expiredJwt = signJwt(jwtKp.privateKey, {
      exp: nowSecs - 3600,
    });
    await runNegative("expired_jwt", 401, () =>
      httpsEdgeRequest({
        port: edgePort,
        caPem: pki.caPem,
        reqPath: "/v1/neg-expired",
        headers: { authorization: `Bearer ${expiredJwt}` },
      }),
    );

    // 5d. Missing credentials
    await runNegative("missing_credentials", 401, () =>
      httpsEdgeRequest({
        port: edgePort,
        caPem: pki.caPem,
        reqPath: "/v1/neg-missing",
      }),
    );

    // 5e. Invalid API key
    const invalidApiKey = [
      "invalid",
      "sentinel",
      crypto.randomBytes(8).toString("hex"),
    ].join("-");
    await runNegative("invalid_api_key", 401, () =>
      httpsEdgeRequest({
        port: edgePort,
        caPem: pki.caPem,
        reqPath: "/v1/neg-badkey",
        headers: { "x-api-key": invalidApiKey },
      }),
    );

    for (const item of negativeResults.slice(0, 5)) {
      assert.equal(
        item.auth_denied_delta,
        1,
        `${item.name} must increment aegis_edge_auth_denied_total`,
      );
    }

    // 5f. Cross-tenant SNI (edge-a.example) + mismatched Host (other.example) -> 421
    await runNegative("sni_host_mismatch_421", 421, () =>
      httpsEdgeRequest({
        port: edgePort,
        caPem: pki.caPem,
        reqPath: "/v1/neg-host",
        hostHeader: "other.example",
        headers: { authorization: `Bearer ${validJwt}` },
      }),
    );

    // 5g. Raw TLS HTTP/1.1 CL+TE smuggling -> 400
    const clTePayload = [
      "POST /v1/neg-smuggle HTTP/1.1",
      `Host: ${EDGE_DOMAIN}`,
      `Authorization: Bearer ${validJwt}`,
      "Content-Length: 4",
      "Transfer-Encoding: chunked",
      "",
      "0",
      "",
      "",
    ].join("\r\n");
    await runNegative("raw_tls_cl_te_smuggling", 400, () =>
      rawTlsHttp1Request({
        port: edgePort,
        caPem: pki.caPem,
        rawPayload: clTePayload,
      }),
    );

    // 5h. Raw TLS HTTP/1.1 #fragment request target -> 400
    const fragmentPayload = [
      "GET /v1/path#frag HTTP/1.1",
      `Host: ${EDGE_DOMAIN}`,
      `Authorization: Bearer ${validJwt}`,
      "Connection: close",
      "",
      "",
    ].join("\r\n");
    await runNegative("raw_tls_target_fragment", 400, () =>
      rawTlsHttp1Request({
        port: edgePort,
        caPem: pki.caPem,
        rawPayload: fragmentPayload,
      }),
    );

    // 5i. Log redaction verification
    const combinedLogs = primaryEdge.getLogs() + secondaryEdge.getLogs();
    const privateMarker = ["BEGIN", "PRIVATE KEY"].join(" ");
    const logRedactionClean =
      !combinedLogs.includes(validJwt) &&
      !combinedLogs.includes(apiKeySentinel) &&
      !combinedLogs.includes(privateMarker);
    assert.ok(
      logRedactionClean,
      "Runtime secrets/keys must never appear in edge-server logs",
    );

    const finalMetrics = parsePrometheusMetrics(
      (await httpAdminRequest(adminPort, "/metrics")).body,
    );

    const summary = {
      schema_version: "1.0",
      suite: "c3-security-load-chaos-verify",
      status: "PASS",
      timestamp_utc: new Date().toISOString(),
      binary: "apps/edge/target/release/edge-server",
      load_hot_reload_benchmark: loadBenchmark,
      chaos_drill_1_lkg_tamper_replay: lkgDrill,
      chaos_drill_2_rate_limit: rateLimitDrill,
      chaos_drill_3_circuit_breaker: circuitBreakerDrill,
      negative_security_suite: {
        total_cases: negativeResults.length,
        passed_cases: negativeResults.length,
        log_redaction_verified: logRedactionClean,
        cases: negativeResults,
      },
      final_metrics_snapshot: finalMetrics,
    };

    const dest = outputPath ?? path.join(runDir, "c3-validation-results.json");
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, JSON.stringify(summary, null, 2) + "\n", {
      mode: 0o644,
    });
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await Promise.allSettled(processesToStop.map((p) => p.stop()));
    await origin.stop().catch(() => {});
    await fsp.rm(runDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
