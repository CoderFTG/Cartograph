import "server-only";
import { auth } from "@clerk/nextjs/server";
import { createClient } from "@supabase/supabase-js";
import { serverEnv } from "@/lib/env/server";

/**
 * Creates a server-side Supabase client authenticated with the active Clerk session JWT.
 * Clerk owns the session; Supabase receives the token per request so RLS policies can read claims.
 */
export function createServerSupabaseClient() {
  return createClient(
    serverEnv.NEXT_PUBLIC_SUPABASE_URL,
    serverEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      accessToken: async () => {
        const { getToken } = await auth();
        return getToken();
      },
    },
  );
}
