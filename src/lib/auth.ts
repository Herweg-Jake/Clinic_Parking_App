import { getRouteSupabase } from "./supabase/server";
import { prisma } from "./prisma";
import { NextResponse } from "next/server";

export async function requireAdmin() {
  const supabase = await getRouteSupabase();
  const { data: { user }, error } = await supabase.auth.getUser();

  if (error || !user) {
    throw new Error("unauthorized");
  }

  // Check in your Prisma User table
  const u = await prisma.user.findUnique({ where: { email: user.email! } });
  if (!u || u.role !== "admin") {
    throw new Error("forbidden");
  }

  return { user: u };
}

/** The 401 response for an error thrown by requireAdmin, or null for any other error. */
export function authErrorResponse(err: unknown): NextResponse | null {
  const msg = err instanceof Error ? err.message : "";
  if (msg !== "unauthorized" && msg !== "forbidden") return null;
  return NextResponse.json({ error: msg }, { status: 401 });
}
