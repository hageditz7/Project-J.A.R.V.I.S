import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/** Supabase Auth client for Route Handlers and Server Components. */
export async function createSupabaseServerClient() {
  // Prefer the variables synced by the connected Supabase integration.
  // Keep legacy names as a fallback so existing local setups still work.
  const url =
    process.env.NEXT_PUBLIC_PROJECT_JAVRIS_SUPABASE_URL ??
    process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey =
    process.env.NEXT_PUBLIC_PROJECT_JAVRIS_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_PROJECT_JAVRIS_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      "Supabase is not configured. Connect the Supabase integration or set NEXT_PUBLIC_PROJECT_JAVRIS_SUPABASE_URL and NEXT_PUBLIC_PROJECT_JAVRIS_SUPABASE_PUBLISHABLE_KEY in Vercel."
    );
  }

  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Cookie writes are unavailable in read-only Server Components.
          // Auth mutations run in Route Handlers, where writes are supported.
        }
      },
    },
  });
}
