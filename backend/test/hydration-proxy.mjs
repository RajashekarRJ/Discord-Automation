// Local QA proxy: simulates the exact browser-injected attributes from the reported hydration error.
// Run against the isolated frontend on :3100. No production code loads this file.
import { createServer } from "node:http";
const server = createServer(async (request, reply) => {
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const headers = {};
    for (const name of ["cookie", "origin", "content-type", "accept", "rsc", "next-router-state-tree", "next-url"]) {
      if (typeof request.headers[name] === "string") headers[name] = request.headers[name];
    }
    const response = await fetch(`http://127.0.0.1:3100${request.url}`, { method: request.method, headers, redirect: "manual", ...(body.length ? { body } : {}) });
    reply.statusCode = response.status;
    for (const name of ["content-type", "cache-control"]) { const value = response.headers.get(name); if (value) reply.setHeader(name, value); }
    const cookies = response.headers.getSetCookie();
    if (cookies.length) reply.setHeader("set-cookie", cookies);
    const location = response.headers.get("location");
    if (location) reply.setHeader("location", location.replace(/https?:\/\/(?:localhost|127\.0\.0\.1):3100/, "http://127.0.0.1:3200"));
    if (request.url?.split("?")[0] === "/accounts" && response.headers.get("content-type")?.includes("text/html")) {
      let index = 0;
      reply.end((await response.text()).replace(/<(input|select)(?=\s)/g, (tag) => `${tag} data-sharkid="__${index++}"`));
    } else reply.end(Buffer.from(await response.arrayBuffer()));
  } catch { reply.statusCode = 502; reply.end("Hydration QA frontend is unavailable."); }
});
server.listen(3200, "127.0.0.1", () => console.log("Hydration QA proxy ready on 127.0.0.1:3200; injects data-sharkid into Accounts HTML before hydration."));
