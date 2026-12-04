import type { FastifyInstance } from "fastify";
import { ForumError, forumQuery, type createForumPosts } from "../forum-posts.js";
export async function forumRoutes(app: FastifyInstance, { posts }: { posts: ReturnType<typeof createForumPosts> }) {
  app.get<{ Params: { id: string } }>("/channels/:id/posts", async (request, reply) => {
    if (!/^[a-f\d]{24}$/i.test(request.params.id)) return reply.code(400).send({ error: "Choose a forum channel." });
    const query = forumQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "Choose a valid forum post page or search." });
    try { return await posts.list(request.params.id, query.data); }
    catch (error) { return reply.code(error instanceof ForumError ? error.statusCode : 503).send({ error: error instanceof ForumError ? error.message : "Forum posts could not load. Retry shortly." }); }
  });
}
