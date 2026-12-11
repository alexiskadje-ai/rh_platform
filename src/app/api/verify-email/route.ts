import { NextResponse } from "next/server";
import { z } from "zod";
import { confirmEmail } from "@/server/actions/auth";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = z
    .string()
    .trim()
    .regex(/^[0-9a-f]{6,128}$/i)
    .safeParse(url.searchParams.get("token") ?? "").data;
  if (!token) {
    return NextResponse.redirect(new URL("/verify", request.url));
  }

  const result = await confirmEmail(token);
  if (!result.ok) {
    const next = new URL("/verify", request.url);
    next.searchParams.set("erreur", "lien");
    return NextResponse.redirect(next);
  }

  // createSession inside confirmEmail already redirects active candidates.
  return NextResponse.redirect(new URL("/verify", request.url));
}
