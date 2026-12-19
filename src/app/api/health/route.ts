export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const deep = new URL(req.url).searchParams.get("deep") === "1";
  if (!deep) {
    return Response.json({ status: "ok", timestamp: Date.now() });
  }

  try {
    const { pool } = await import("@/lib/db/pool");
    await pool.query("SELECT 1");
    return Response.json({ status: "ok", db: "ok", timestamp: Date.now() });
  } catch (err) {
    console.error("[health] database probe failed:", err);
    return Response.json(
      { status: "degraded", db: "error", timestamp: Date.now() },
      { status: 503 },
    );
  }
}