import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { razorpayInstance } from "@/lib/payments/razorpay";

function normalizeStatus(raw?: string | null): string {
  const s = (raw || "").toLowerCase();
  if (s === "completed" || s === "captured" || s === "paid" || s === "success") {
    return "completed";
  }
  if (s === "pending" || s === "created" || s === "authorized") {
    return "pending";
  }
  if (s === "refunded") {
    return "refunded";
  }
  return "failed";
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = req.nextUrl;
    const status = searchParams.get("status") || "all";
    const search = searchParams.get("search") || "";

    const supabase = createAdminClient();

    // 1. Fetch purchases, payments, users, and courses from Supabase in parallel
    const [purchasesRes, paymentsRes, usersRes, coursesRes] = await Promise.all([
      supabase.from("purchases").select("*").order("created_at", { ascending: false }),
      supabase.from("payments").select("*").order("created_at", { ascending: false }),
      supabase.from("user_roles").select("user_id, email, full_name"),
      supabase.from("courses").select("id, title, price"),
    ]);

    if (purchasesRes.error) {
      console.error("Purchases query error:", purchasesRes.error);
    }

    const userMap = new Map((usersRes.data || []).map((u) => [u.user_id, u]));
    const emailMap = new Map(
      (usersRes.data || [])
        .filter((u) => u.email)
        .map((u) => [u.email.toLowerCase(), u])
    );
    const courseMap = new Map((coursesRes.data || []).map((c) => [c.id, c]));

    const ordersByTxn = new Map<string, any>();

    // 2. Add verified purchases from Supabase
    for (const p of purchasesRes.data || []) {
      const user = userMap.get(p.student_id);
      const course = p.course_id ? courseMap.get(p.course_id) : null;
      const txnId = p.transaction_id || p.id;

      ordersByTxn.set(txnId, {
        id: p.id,
        student_id: p.student_id,
        student_name: user?.full_name || user?.email?.split("@")[0] || "Student",
        student_email: user?.email || "student@primecommerce.com",
        item_title: course?.title || (p.course_id ? `Course (${p.course_id})` : "Lecture Access"),
        amount: Number(p.amount) || 0,
        currency: "INR",
        payment_status: normalizeStatus(p.payment_status),
        transaction_id: p.transaction_id || "TXN_PENDING",
        created_at: p.created_at,
      });
    }

    // 3. Merge Supabase payments table rows not already in purchases
    for (const pay of paymentsRes.data || []) {
      const txnId = pay.razorpay_payment_id || pay.gateway_payment_id || pay.gateway_order_id || pay.id;
      if (ordersByTxn.has(txnId)) continue;

      const user = userMap.get(pay.student_id);
      ordersByTxn.set(txnId, {
        id: pay.id,
        student_id: pay.student_id,
        student_name: user?.full_name || user?.email?.split("@")[0] || "Student",
        student_email: user?.email || "student@primecommerce.com",
        item_title: "Course Checkout",
        amount: Number(pay.amount) || 0,
        currency: pay.currency || "INR",
        payment_status: normalizeStatus(pay.payment_status || pay.status),
        transaction_id: txnId,
        created_at: pay.created_at,
      });
    }

    // 4. Merge live Razorpay payments so no captured/failed Razorpay payment is ever missed
    if (razorpayInstance) {
      try {
        const rzpPayments = await razorpayInstance.payments.all({ count: 100 });
        for (const rzp of rzpPayments.items || []) {
          if (ordersByTxn.has(rzp.id)) continue;

          const notes = (rzp.notes || {}) as Record<string, string>;
          const matchedUser =
            (notes.userId ? userMap.get(notes.userId) : null) ||
            (rzp.email ? emailMap.get(rzp.email.toLowerCase()) : null);
          const matchedCourse = notes.courseId ? courseMap.get(notes.courseId) : null;

          const fallbackEmail = rzp.email || notes.userEmail || rzp.contact || "—";
          const fallbackName =
            matchedUser?.full_name ||
            notes.userName ||
            (rzp.email ? rzp.email.split("@")[0] : null) ||
            "Customer";

          const itemTitle =
            matchedCourse?.title ||
            notes.itemTitle ||
            (notes.courseId ? `Course (${notes.courseId})` : null) ||
            (notes.initiatedSource === "graphy" ? "Graphy Course Payment" : "Razorpay Payment");

          ordersByTxn.set(rzp.id, {
            id: rzp.id,
            student_id: notes.userId || matchedUser?.user_id || rzp.id,
            student_name: fallbackName,
            student_email: String(fallbackEmail),
            item_title: itemTitle,
            amount: Math.round(((Number(rzp.amount) || 0) / 100) * 100) / 100,
            currency: rzp.currency || "INR",
            payment_status: normalizeStatus(rzp.status),
            transaction_id: rzp.id,
            created_at: new Date((rzp.created_at || 0) * 1000).toISOString(),
          });
        }
      } catch (rzpErr) {
        console.warn("Razorpay payments sync warning:", rzpErr);
      }
    }

    const allOrders = Array.from(ordersByTxn.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    const filtered = allOrders.filter((o) => {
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

    return NextResponse.json({
      orders: filtered,
      totalCount: filtered.length,
      totalRevenue: filtered
        .filter((o) => o.payment_status === "completed")
        .reduce((sum, o) => sum + o.amount, 0),
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Failed to fetch orders" },
      { status: 500 }
    );
  }
}
