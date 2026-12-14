import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/roles";
import { getMergedAdminOrders } from "@/lib/payments/orders";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = req.nextUrl;
    const status = searchParams.get("status") || "all";
    const search = searchParams.get("search") || "";

    const { orders } = await getMergedAdminOrders();

    const filtered = orders.filter((o) => {
      if (status !== "all" && o.payment_status !== status) {
        return false;
      }
      if (!search) return true;
      const lower = search.toLowerCase();
      return (
        o.student_name.toLowerCase().includes(lower) ||
        o.student_email.toLowerCase().includes(lower) ||
        o.transaction_id.toLowerCase().includes(lower) ||
        o.item_title.toLowerCase().includes(lower)
      );
    });

    const totalRevenue =
      Math.round(
        filtered
          .filter((o) => o.payment_status === "completed")
          .reduce((sum, o) => sum + o.amount, 0) * 100
      ) / 100;

    return NextResponse.json({
      orders: filtered,
      totalCount: filtered.length,
      totalRevenue,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Failed to fetch orders" },
      { status: 500 }
    );
  }
}
