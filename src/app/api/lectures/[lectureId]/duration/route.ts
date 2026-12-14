import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDuration } from "@/lib/utils/formatDuration";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ lectureId: string }> }
) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { lectureId } = await context.params;
    const body = await req.json();
    const durationSeconds = Number(body?.durationSeconds);

    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      return NextResponse.json({ error: "Invalid durationSeconds" }, { status: 400 });
    }

    const formatted = formatDuration(durationSeconds);
    const supabase = createAdminClient();

    const { data: existing } = await supabase
      .from("lectures")
      .select("duration")
      .eq("id", lectureId)
      .maybeSingle();

    const cur = (existing?.duration || "").trim();
    if (!cur || cur === "45 mins" || cur === "45:00" || cur === "0:00" || cur === "00:00") {
      await supabase
        .from("lectures")
        .update({ duration: formatted, updated_at: new Date().toISOString() })
        .eq("id", lectureId);
    }

    return NextResponse.json({ success: true, duration: formatted });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Failed to update duration" },
      { status: 500 }
    );
  }
}
