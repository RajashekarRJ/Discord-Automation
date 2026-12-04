import { NextResponse, type NextRequest } from "next/server";

const BACKEND = process.env.BACKEND_URL ?? "http://localhost:4001";

/** Gate every dashboard page: a request without a valid backend session is sent to /login (fails closed). */
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (/\.[a-zA-Z0-9]+$/.test(pathname)) return NextResponse.next(); // static files in /public
  const cookie = req.headers.get("cookie");

  let authed = false;
  if (cookie) {
    try {
      const res = await fetch(`${BACKEND}/api/auth/me`, { headers: { cookie }, cache: "no-store" });
      authed = res.ok;
    } catch {
      authed = false;
    }
  }

  if (pathname === "/login") {
    return authed ? NextResponse.redirect(new URL("/", req.url)) : NextResponse.next();
  }
  if (authed) return NextResponse.next();
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = {
  // Everything except the API proxy and Next.js internals.
  matcher: ["/((?!api|_next|favicon.ico).*)"],
};
