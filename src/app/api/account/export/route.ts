import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { recordAudit } from "@/lib/security/audit-log";
import { loadPersonalData } from "@/server/actions/privacy";

export async function GET() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "Connexion requise." }, { status: 401 });
  }
  const data = await loadPersonalData(userId);
  if (!data) {
    return NextResponse.json({ error: "Compte introuvable." }, { status: 404 });
  }
  await recordAudit({
    action: "data.export",
    entity: "User",
    entityId: userId,
    userId,
    metadata: { format: "json" },
  });
  const body = JSON.stringify({ exportedAt: new Date().toISOString(), profile: data }, null, 2);
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="mes-donnees.json"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
