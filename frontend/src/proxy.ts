import { NextResponse, type NextRequest } from "next/server";

/** Adds the shared secret to every /api call before next.config forwards it, so the backend can refuse direct traffic. */
export function proxy(request: NextRequest) {
  const internalKey = process.env.INTERNAL_API_KEY;
  if (!internalKey)
    return NextResponse.next();

  const headers = new Headers(request.headers);
  headers.set("x-internal-key", internalKey);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: "/api/:path*",
};
