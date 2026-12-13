// Read-only: which API-key names are configured in Settings (values never printed).
import { prisma, db } from "../../lib/leads";
(async () => {
  const s = await db(() => prisma.settings.findMany());
  for (const r of s) {
    const d = (r.data || {}) as Record<string, unknown>;
    console.log(r.id, Object.entries(d).map(([k, v]) => `${k}:${v ? "set" : "empty"}`).join(", "));
  }
  if (!s.length) console.log("no settings rows");
  await prisma.$disconnect();
})();
