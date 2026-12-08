import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const PUBLIC_PATH_PREFIXES = [
  "/sign-in",
  "/sign-up",
  "/preview",
  "/api/agent/tools",
];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

// Redirect signed-out visitors to /sign-in before Next.js renders or streams any HTML.
export default clerkMiddleware(async (auth, req) => {
  if (isPublicPath(req.nextUrl.pathname)) {
    return;
  }

  const { isAuthenticated } = await auth();
  if (!isAuthenticated) {
    const signInUrl = new URL("/sign-in", req.url);
    signInUrl.searchParams.set("redirect_url", req.url);
    return NextResponse.redirect(signInUrl);
  }

  if (req.nextUrl.pathname === "/") {
    return NextResponse.redirect(new URL("/workspace", req.url));
  }
});

export const config = {
  matcher: [
    // Skip Next.js internals and all static files, unless found in search params
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
  ],
};
