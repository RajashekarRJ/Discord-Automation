// Authenticated API and disposable MongoDB regression. Never reads or writes live Discord data.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { connectOpportunityTestDb } from "./opportunities-test-db.js";
import { Account, Channel, Draft, IndexedMessage, OpportunityForum, Server } from "../src/models/domain.js";
import { MemorySessionStore } from "../src/sessions.js";
import { cookieName } from "../src/cookies.js";
import { hashPassword } from "../src/passwords.js";
import { encryptCredential } from "../src/credential-vault.js";
import { classifyOpportunity, OPPORTUNITY_VERSION } from "../src/opportunity-rules.js";
import { afterSnowflake } from "../src/scan-window.js";

const database = `orbitsentry_opps_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
const serve = process.argv.includes("--serve");
const config = loadConfig({ ...process.env, NODE_ENV: "test", PORT: "4100", WEB_ORIGIN: "http://localhost:3200", LOGIN_ALLOWED_IPS: "", TRUST_PROXY: "", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
let app: Awaited<ReturnType<typeof buildApp>> | undefined, serving = false, closed = false;
async function cleanup() {
  if (closed) return; closed = true; await app?.close();
  try { if (mongoose.connection.readyState === 1) { assert.equal(mongoose.connection.name, database); assert.match(database, /^orbitsentry_opps_[a-f0-9]{14}$/); await mongoose.connection.dropDatabase(); } }
  finally { await mongoose.disconnect(); }
}
try {
  await connectOpportunityTestDb(config, database);
  const accounts = await Account.insertMany(["Project account", "Shared account"].map(alias => ({ alias, identifier: alias, status: "online" as const, autoScanEnabled: false, encryptedCredential: encryptCredential(JSON.stringify({ authorization: "fixture-only" }), config.ACCOUNT_ENCRYPTION_KEY!) })));
  const servers = await Server.insertMany(accounts.map(account => ({ accountId: account._id, providerGuildId: "10001", name: "Developer Community", active: true })));
  const inactive = await Server.create({ accountId: accounts[0]._id, providerGuildId: "10002", name: "Disconnected server", active: false });
  const channels = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: "20001", name: "paid-projects", channelType: 0 })));
  const privateChannel = await Channel.create({ serverId: servers[0]._id, providerChannelId: "20002", name: "private", channelType: 0, restricted: true });
  const inactiveChannel = await Channel.create({ serverId: inactive._id, providerChannelId: "20003", name: "disconnected", channelType: 0 });
  const parents = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: "40001", name: "project-forum", channelType: 15 })));
  const posts = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: "50001", parentProviderChannelId: "40001", name: "Looking for a Next.js developer", channelType: 11 })));
  const deniedParent = await Channel.create({ serverId: servers[0]._id, providerChannelId: "40002", name: "private-forum", channelType: 15, restricted: true });
  const deniedPost = await Channel.create({ serverId: servers[0]._id, providerChannelId: "50002", parentProviderChannelId: deniedParent.providerChannelId, name: "Hiring a developer $900", channelType: 11 });
  const now = Date.now();
  let serial = 0;
  function message(text: string, channelId = channels[0]._id, at = now - (++serial) * 1000) {
    return { channelId, providerMessageId: (BigInt(afterSnowflake(new Date(at))) + BigInt(++serial)).toString(), authorId: "123456789012345678", author: "Project Owner", authorUsername: "project_owner", authorDiscriminator: "0", text, sentAt: new Date(at), contentVersion: 1 };
  }
  const paid = Array.from({ length: 12 }, (_, index) => message(`Hiring a React developer for a paid project ${index + 1}. Budget $${650 + index * 50}. Please send your portfolio.`));
  const revenue = Array.from({ length: 6 }, (_, index) => message(`Looking for a developer partner to build SaaS venture ${index + 1}. Revenue share, no pay upfront.`));
  await IndexedMessage.insertMany([...paid, ...revenue]);
  await IndexedMessage.insertMany(paid.slice(0, 5).map(row => ({ ...row, channelId: channels[1]._id })));
  const original = message("Budget $950. A small Next.js dashboard for a paid client project. Please include examples of similar builds.", posts[0]._id, now - 3600000);
  for (const post of posts) await IndexedMessage.insertMany([
    { ...original, channelId: post._id },
    message("The delivery timeline is two weeks.", post._id, now - 1800000),
    message("Please DM your portfolio.", post._id, now - 900000),
  ]);
  await IndexedMessage.insertMany(Array.from({ length: 105 }, (_, index) => message(`Need help understanding my paid Python course example ${index}. No developer request here.`, channels[0]._id, now - index - 1)));
  await IndexedMessage.insertMany([
    message("[FOR HIRE] React developer available for paid work. $40/hr."),
    message("Looking for a volunteer developer for an unpaid project."),
    message("Hiring React developer hidden-private-sentinel $1500", privateChannel._id),
    message("hidden-parent-sentinel budget $300", deniedPost._id),
    message("Hiring React developer disconnected-sentinel $1500", inactiveChannel._id),
    message("Hiring React developer expired-sentinel $1500", channels[0]._id, now - 25 * 3600000),
    message("Hiring React developer future-sentinel $1500", channels[0]._id, now + 86400000),
  ]);
  await Draft.create({ viewerId: "opportunity-admin", title: "Keep my saved reply", body: "Existing content", folder: "Support", tags: [], status: "draft" });
  const passwordHash = await hashPassword("opportunity-test-password");
  const user = { id: "opportunity-admin", loginId: "opportunity-test", passwordHash };
  const sessions = new MemorySessionStore();
  const archived = { id: (BigInt(afterSnowflake(new Date(now - 10 * 86400000))) + 1n).toString(), timestamp: new Date(now - 10 * 86400000).toISOString(), author: { id: "123456789012345678", username: "project_owner", global_name: "Project Owner" }, content: "Hiring a React developer to build our paid dashboard. Budget $2400. Please share your portfolio. This original was published ten days ago." };
  app = await buildApp(config, { sessions, enableScanWorker: false, enableChannelHistory: true,
    users: { findByLoginId: async id => id === user.loginId ? user : null, findById: async id => id === user.id ? user : null },
    scanReader: () => async path => { if (path === `/channels/${archived.id}/messages?around=${archived.id}&limit=1`) return [archived]; throw new Error("This fixture must never contact Discord"); },
  });
  if (serve) app.post("/__test/cleanup", { preHandler: app.requireUser }, async (_request, reply) => {
    reply.send({ ok: true }); setTimeout(() => { void cleanup().then(() => process.exit(0)); }, 100);
  });
  const cookies = { [cookieName(config)]: await sessions.create({ userId: user.id, remember: false }, 3600) };
  const get = (url: string) => app!.inject({ url, cookies });
  assert.equal((await app.inject("/api/opportunities")).statusCode, 401);
  for (const query of ["?kind=anything", "?limit=51", "?before=bad", "?serverId=bad", "?q=" + "a".repeat(101), "?untrusted=1"]) assert.equal((await get("/api/opportunities" + query)).statusCode, 400);
  const beforeCount = await IndexedMessage.countDocuments();
  const first = await get("/api/opportunities?limit=3"); assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.headers["cache-control"], "no-store"); assert.equal(first.json().data.length, 3);
  const seen = new Map<string, { id: string; kind: string; compensation: string; message: { text: string; avatarUrl?: string } }>();
  let page = first.json();
  for (let round = 0; round < 15; round++) {
    for (const row of page.data) { assert.ok(!seen.has(row.id), "Pagination cannot duplicate shared memberships or forum replies."); seen.set(row.id, row); }
    if (!page.pagination.hasMore) break;
    assert.ok(page.pagination.nextCursor);
    const response = await get(`/api/opportunities?limit=3&before=${encodeURIComponent(page.pagination.nextCursor)}&until=${encodeURIComponent(first.json().pagination.windowEndAt)}`);
    assert.equal(response.statusCode, 200, response.body); page = response.json();
  }
  assert.equal(seen.size, 20); assert.equal([...seen.values()].filter(row => row.kind === "paid-project").length, 14); assert.equal([...seen.values()].filter(row => row.kind === "revenue-project").length, 6);
  const forum = [...seen.values()].find(row => row.compensation === "$950" && row.message.text.includes("dashboard")); assert.ok(forum); assert.equal(forum.compensation, "$950"); assert.ok(forum.message.text.includes("dashboard"));
  assert.ok([...seen.values()].every(row => row.message.avatarUrl?.startsWith("https://cdn.discordapp.com/")));
  assert.ok(!JSON.stringify([...seen.values()]).includes("sentinel"));
  const revenueOnly = await get("/api/opportunities?kind=revenue-project"); assert.equal(revenueOnly.statusCode, 200, revenueOnly.body); assert.equal(revenueOnly.json().data.length, 6); assert.ok(revenueOnly.json().data.every((row: { kind: string }) => row.kind === "revenue-project"));
  const search = await get("/api/opportunities?q=%24950"); assert.equal(search.statusCode, 200, search.body); assert.equal(search.json().data.length, 2); assert.ok(search.json().data.some((row: { id: string; message: { text: string } }) => row.message.text.includes("dashboard")));
  const server = await get(`/api/opportunities?serverId=${servers[1]._id}`); assert.equal(server.statusCode, 200, server.body); assert.equal(server.json().data.length, 20);
  assert.equal((await get("/api/opportunities?q=%5B%24ne%5D")).json().data.length, 0);
  await Channel.updateMany({ _id: { $in: parents.map(parent => parent._id) } }, { $set: { restricted: true } });
  const hidden = await get("/api/opportunities"); assert.equal(hidden.statusCode, 200, hidden.body); assert.ok(hidden.json().data.every((row: { id: string; message: { text: string } }) => !row.message.text.includes("dashboard")));
  await Channel.updateMany({ _id: { $in: parents.map(parent => parent._id) } }, { $set: { restricted: false } });
  assert.equal(await IndexedMessage.countDocuments(), beforeCount, "Opportunities must not copy, mutate, or extend the lifetime of message bodies.");
  assert.equal((await get("/api/drafts")).json().data[0].body, "Existing content");
  console.log("PASS: 20 real persisted opportunities paginate through 105 unrelated candidates; paid/revenue/search/server filters work; memberships and forum replies deduplicate; private, expired, future and disconnected sources stay hidden; saved replies and message retention are preserved.");
  if (serve) {
    const post = await Channel.create({ serverId: servers[0]._id, providerChannelId: archived.id, parentProviderChannelId: parents[0].providerChannelId, name: "Archived dashboard contract", channelType: 11 });
    const match = classifyOpportunity(archived.content, post.name)!;
    const { evidence: _quotes, ...facts } = match;
    await OpportunityForum.create({ _id: `${post._id}:${archived.id}`, ...facts, version: OPPORTUNITY_VERSION, forumProviderId: parents[0].providerChannelId, channelId: post._id, parentId: parents[0]._id, serverId: servers[0]._id, accountId: accounts[0]._id, providerMessageId: archived.id, author: "Project Owner", authorId: archived.author.id, postedAt: new Date(archived.timestamp), activityAt: new Date(archived.timestamp) });
    await app.listen({ port: 4100, host: "127.0.0.1" }); serving = true;
    console.log(JSON.stringify({ ready: true, url: "http://localhost:3200/opportunities", login: user.loginId, database }));
    process.once("SIGINT", () => { void cleanup().then(() => process.exit(0)); }); process.once("SIGTERM", () => { void cleanup().then(() => process.exit(0)); });
    await new Promise(() => {});
  }
} finally { if (!serving) await cleanup(); }
