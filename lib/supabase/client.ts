import { createClient } from "@supabase/supabase-js";
import { clientEnv } from "@/lib/env/client";

/**
 * Creates a browser Supabase client that forwards Clerk's session token on every request.
 */
export function createBrowserSupabaseClient(
  getToken: () => Promise<string | null>,
) {
  return createClient(
    clientEnv.NEXT_PUBLIC_SUPABASE_URL,
    clientEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      accessToken: getToken,
    },
  );
}
