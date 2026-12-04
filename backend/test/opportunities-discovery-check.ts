// Controlled Discord + disposable MongoDB: pagination, resume, source access and body retention.
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { loadConfig } from "../src/config.js";
import { connectOpportunityTestDb } from "./opportunities-test-db.js";
import { Account, Channel, IndexedMessage, OpportunityForum, OpportunityOriginal, OpportunitySource, Server } from "../src/models/domain.js";
import { encryptCredential } from "../src/credential-vault.js";
import { createForumPosts } from "../src/forum-posts.js";
import { createOpportunityDiscovery } from "../src/opportunity-discovery.js";
import { afterSnowflake } from "../src/scan-window.js";
import { DiscordReadError } from "../src/discord-reader.js";
import { buildApp } from "../src/app.js";
import { MemorySessionStore } from "../src/sessions.js";
import { cookieName } from "../src/cookies.js";
import { OPPORTUNITY_VERSION } from "../src/opportunity-rules.js";
const database = `orbitsentry_oppd_${randomUUID().replaceAll("-", "").slice(0,14)}`;
const config = loadConfig({ ...process.env, NODE_ENV: "test", ACCOUNT_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
let forums: ReturnType<typeof createForumPosts> | undefined, discovery: ReturnType<typeof createOpportunityDiscovery> | undefined, app: Awaited<ReturnType<typeof buildApp>> | undefined;
const calls: string[] = [], privateBodies = "original-body-must-not-be-stored";
const timestamp = new Date(Date.now() - 10 * 86400000), forumId = "40001";
const originals = Array.from({ length: 113 }, (_, index) => ({ id: (BigInt(afterSnowflake(new Date(timestamp.getTime() - index * 1000))) + 1n).toString(), timestamp: new Date(timestamp.getTime() - index * 1000).toISOString(),
  content: index % 5 === 0 ? "<@123456> https://example.test" : index % 5 === 1 ? `Looking for a translator. Paid $30/page. ${privateBodies}` : index % 5 === 2 ? `Developer partner wanted for our SaaS startup, revenue share. ${privateBodies}` : index % 5 === 3 ? `For hire: I build bots. My rates start at $250. ${privateBodies}` : "",
  author: { id: "123456", username: "fixture" }, embeds: index % 5 === 4 ? [{ title: "Hiring React developer", description: `Build a dashboard. ${privateBodies}`, fields: [{ name: "Budget", value: "$1500" }] }] : [],
}));
const threads = originals.map((message, index) => ({ id: message.id, parent_id: forumId, type: 11, name: index % 5 === 0 ? "Hiring Web Developers" : `Project ${index}`, last_message_id: message.id, thread_metadata: { archived: true } }));
const reader = (session: { authorization?: string }) => async (path: string) => {
  calls.push(path);
  if (session.authorization === "denied") throw new DiscordReadError(403, "Fixture denial");
  if (path.includes("/threads/search?")) {
    const url = new URL(path, "https://discord.com"), offset = Number(url.searchParams.get("offset")), limit = Number(url.searchParams.get("limit"));
    return { threads: threads.slice(offset, offset + limit), first_messages: originals.slice(offset, offset + limit).filter(message => message.id !== originals[2].id).map(message => ({ ...message, channel_id: message.id })), has_more: offset + limit < threads.length, total_results: threads.length };
  }
  const original = originals.find(message => path === `/channels/${message.id}/messages?around=${message.id}&limit=1`);
  if (original) return [original];
  throw new Error("Unexpected fixture resource");
};
async function drain() { for (let index=0; index<200; index++) { await sleep(50); if (!(await discovery!.status()).running) return; } throw new Error("Discovery did not finish its slice"); }
try {
  await connectOpportunityTestDb(config, database);
  const actors = await Account.insertMany(["denied", "readable"].map(alias => ({ alias, identifier: alias, status: "online" as const, encryptedCredential: encryptCredential(JSON.stringify({ authorization: alias }), config.ACCOUNT_ENCRYPTION_KEY!) })));
  const servers = await Server.insertMany(actors.map(actor => ({ accountId: actor._id, providerGuildId: "10001", name: "Paid community", active: true })));
  const parents = await Channel.insertMany(servers.map(server => ({ serverId: server._id, providerChannelId: forumId, name: "projects", channelType: 15 })));
  const restricted = await Channel.create({ serverId: servers[1]._id, providerChannelId: originals[1].id, parentProviderChannelId: forumId, name: threads[1].name, channelType: 11, restricted: true });
  await OpportunitySource.create({ _id: forumId, version: OPPORTUNITY_VERSION - 1, initialComplete: true, complete: false, offset: 75, postsChecked: 999, frontier: ["old-rules"] });
  forums = createForumPosts(config.ACCOUNT_ENCRYPTION_KEY, reader); discovery = createOpportunityDiscovery(forums, undefined, { automatic: false, pagesPerSlice: 4, drainBacklog: false });
  discovery.ensure(true); await drain();
  let state = await OpportunitySource.findById(forumId).lean();
  assert.equal(state?.offset, 100, JSON.stringify(state)); assert.equal(state?.complete, false);
  assert.equal(state?.initialComplete, false); assert.equal(state?.postsChecked, 100);
  await forums.close(); await discovery.close();
  forums = createForumPosts(config.ACCOUNT_ENCRYPTION_KEY, reader); discovery = createOpportunityDiscovery(forums, undefined, { automatic: false, pagesPerSlice: 4, drainBacklog: false });
  const before = calls.length; discovery.ensure(true); await drain();
  assert.ok(calls.slice(before).some(path => path.includes("offset=100")), "Restart must resume saved offset");
  assert.ok(!calls.slice(before).some(path => path.includes("offset=0")), "Restart cannot start all over");
  state = await OpportunitySource.findById(forumId).lean(); assert.equal(state?.complete,true); assert.equal(state?.postsChecked,113);
  assert.equal(await OpportunityForum.countDocuments(),90); // 23 link-only posts rejected.
  assert.equal((await Channel.findById(restricted._id).lean())?.restricted, false, "A successful authorized list read must recover a stale restriction");
  assert.ok(calls.some(path => path.includes(`around=${originals[2].id}`)), "Missing search originals use the user-session-compatible message list");
  assert.equal(await IndexedMessage.countDocuments(),0);
  await OpportunityOriginal.createIndexes();
  assert.equal(await OpportunityOriginal.countDocuments(), 90);
  assert.ok((await OpportunityOriginal.find().lean()).every(row => row.expiresAt.getTime() - row.capturedAt.getTime() === 86400000));
  assert.equal((await OpportunityOriginal.collection.indexes()).find(index => index.key.expiresAt === 1)?.expireAfterSeconds, 0);
  const persisted = await OpportunityForum.find().lean();
  assert.ok(!JSON.stringify(persisted).includes(privateBodies));
  assert.ok(persisted.every(row => !("text" in row) && !("evidence" in row)));
  const sessions = new MemorySessionStore();
  app = await buildApp(config,{sessions,enableScanWorker:false,enableChannelHistory:true, scanReader:reader, users:{ findById:async()=>({ id:"admin",loginId:"fixture",passwordHash:"unused" }),findByLoginId:async()=>null }});
  const cookies = { [cookieName(config)]:await sessions.create({userId:"admin",remember:false},3600) };
  const get = (url:string)=>app!.inject({url,cookies});
  let cursor:string|undefined; const seen = new Set<string>();
  for(let round=0; round<30; round++) {
    const result=await get(`/api/opportunities?limit=7${cursor?`&before=${encodeURIComponent(cursor)}`:""}`);
    assert.equal(result.statusCode,200,result.body);const page=result.json();
    for(const item of page.data){assert.ok(!seen.has(item.id));seen.add(item.id);assert.equal(item.source,"forum");assert.equal(item.contentCached,true);assert.ok(JSON.stringify(item.message).includes(privateBodies));}
    if(!page.pagination.hasMore)break;cursor=page.pagination.nextCursor;assert.ok(cursor);
  }
  assert.equal(seen.size,90,"All older forum opportunities must paginate without body retention");
  const target=persisted.find(row=>row.kind==="paid-project")!;
  const callsBeforeDetail = calls.length;
  const detail=await get(`/api/opportunities/forum/${target.channelId}/${target.providerMessageId}`);
  assert.equal(detail.statusCode,200,detail.body);assert.ok(JSON.stringify(detail.json()).includes(privateBodies));
  assert.equal(detail.headers["x-original-cache"], "HIT"); assert.equal(calls.length, callsBeforeDetail, "Saved originals cannot wait for Discord");
  assert.ok(detail.json().data.evidence.length>0);assert.equal(await IndexedMessage.countDocuments(),0);
  await OpportunityOriginal.updateOne({ _id: target.providerMessageId }, { $set: { expiresAt: new Date(Date.now() - 1) } });
  const expiredFeed = (await get(`/api/opportunities?q=${encodeURIComponent(target.title!)}`)).json();
  assert.ok(expiredFeed.data.filter((row:{message:{providerMessageId:string}})=>row.message.providerMessageId===target.providerMessageId).every((row:{contentCached?:boolean})=>!row.contentCached));
  const refreshed = await get(`/api/opportunities/forum/${target.channelId}/${target.providerMessageId}`);
  assert.equal(refreshed.statusCode,200,refreshed.body);assert.equal(refreshed.headers["x-original-cache"],"MISS");assert.equal(calls.length,callsBeforeDetail+1);
  const cachedAgain = await get(`/api/opportunities/forum/${target.channelId}/${target.providerMessageId}`);
  assert.equal(cachedAgain.headers["x-original-cache"],"HIT");assert.equal(calls.length,callsBeforeDetail+1);
  assert.equal((await app.inject(`/api/opportunities/forum/${target.channelId}/${target.providerMessageId}`)).statusCode,401);
  await Channel.updateMany({_id:{$in:parents.map(parent=>parent._id)}},{$set:{restricted:true}});
  assert.equal((await get("/api/opportunities")).json().data.length,0);
  assert.equal((await get(`/api/opportunities/forum/${target.channelId}/${target.providerMessageId}`)).statusCode,403);
  await Channel.updateMany({_id:parents[1]._id},{$set:{restricted:false}});
  const beforeRefresh=calls.length; await discovery.refresh();await drain();
  assert.equal(calls.slice(beforeRefresh).filter(path=>path.includes("/threads/search?")).length,1,"Caught-up refresh should read one head page");
  assert.equal(calls.slice(beforeRefresh).filter(path=>path.includes("/messages?")).length,0,"Unchanged originals must be reused instead of downloaded again");
  await discovery.disconnect(String(actors[1]._id));
  assert.equal(await OpportunityForum.countDocuments(),0);
  assert.equal(await OpportunityOriginal.countDocuments(),0);
  console.log("PASS: 113 originals yield 90 saved posts; loaded feed bodies and cached details require zero Discord requests; expiry refetches once; unchanged discovery avoids message reads; 24h TTL, restart, pagination, permissions and disconnect cleanup verified.");
} finally {
  await app?.close();await forums?.close();await discovery?.close();
  if(mongoose.connection.readyState===1){assert.equal(mongoose.connection.name,database);assert.match(database,/^orbitsentry_oppd_[a-f0-9]{14}$/);await mongoose.connection.dropDatabase();}
  await mongoose.disconnect();
}
