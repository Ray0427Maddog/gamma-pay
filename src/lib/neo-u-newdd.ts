import { NextRequest } from "next/server";
import { GC_BASE, gcHeaders, NEO_U_MONTHLY_PENCE, notifyPortalNeoU } from "@/lib/heatcover";
import { POST as generateContract } from "@/app/api/gocardless/heatcover-signup/contract/route";

// Webhook side of "Neo U with a new Direct Debit" (see
// src/app/api/heatcover/neo-u/link/route.ts). Runs when the customer has
// finished the GoCardless page (billing request "fulfilled"):
//   1. one-off installation fee, as soon as the new mandate allows
//   2. £6/month "Neo U tank monitor" subscription on their chosen day
//   3. HeatCover portal Neo U list + Neo U agreement email (never fatal)
// Throws only if the GoCardless payments themselves fail, so GoCardless
// retries the webhook. Retries are safe (idempotency keys).

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function unpack(s: string | undefined) {
  const out: Record<string, string> = {};
  String(s || "").split(";").forEach((p) => {
    const [k, v] = p.split("=");
    if (k && v !== undefined) out[k.trim()] = v.trim();
  });
  return { excessFree: out.ef === "yes", installPence: Number(out.inst), day: Number(out.day) };
}

function firstDateOnOrAfter(earliest: string, day: number) {
  const e = new Date(`${earliest}T00:00:00Z`);
  let d = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), day));
  if (d < e) d = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth() + 1, day));
  return d.toISOString().slice(0, 10);
}

async function gc(method: "GET" | "POST", path: string, token: string, body?: unknown, key?: string) {
  const res = await fetch(`${GC_BASE}${path}`, {
    method,
    headers: gcHeaders(token, key),
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  const conflictId =
    res.status === 409 && data?.error?.errors?.[0]?.links?.conflicting_resource_id;
  if (!res.ok && !conflictId) throw new Error(data?.error?.message || `GoCardless error ${res.status}`);
  return { data, conflictId: (conflictId as string) || null };
}

export async function handleNeoUNewDD(billingRequest: any, token: string) {
  const metadata = billingRequest?.metadata || {};
  const addId = metadata.neo_u_add_id;
  const terms = unpack(metadata.neo_u_terms);

  if (typeof addId !== "string" || !UUID_RE.test(addId)) {
    throw new Error(`Neo U request ${billingRequest?.id} has invalid add ID`);
  }
  if (!Number.isInteger(terms.day) || terms.day < 1 || terms.day > 28) {
    throw new Error(`Neo U request ${billingRequest?.id} has invalid payment day`);
  }
  if (!Number.isInteger(terms.installPence) || terms.installPence <= 0 || terms.installPence > 50000) {
    throw new Error(`Neo U request ${billingRequest?.id} has invalid installation fee`);
  }

  const mandateId = billingRequest?.links?.mandate_request_mandate;
  if (!mandateId) throw new Error(`Neo U request ${billingRequest?.id} has no mandate`);

  const mandate = (await gc("GET", `/mandates/${encodeURIComponent(mandateId)}`, token)).data.mandates;
  if (!mandate) throw new Error(`GoCardless mandate ${mandateId} missing`);

  const today = new Date().toISOString().slice(0, 10);
  const earliest = [today, mandate.next_possible_charge_date || today].sort()[1];

  // ---- 1. installation fee, as soon as possible ----
  const install = await gc(
    "POST",
    "/payments",
    token,
    {
      payments: {
        amount: terms.installPence,
        currency: "GBP",
        charge_date: earliest,
        description: "Neo U tank monitor installation",
        links: { mandate: mandateId },
        metadata: { heatcover_signup_id: addId, heatcover_item: "neo_u_install" },
      },
    },
    `neou-${addId}-install`
  );
  const installChargeDate: string = install.data?.payments?.charge_date || earliest;

  // ---- 2. £6/month ----
  const monthlyStart = firstDateOnOrAfter(earliest, terms.day);
  const monthly = await gc(
    "POST",
    "/subscriptions",
    token,
    {
      subscriptions: {
        amount: NEO_U_MONTHLY_PENCE,
        currency: "GBP",
        name: "Neo U tank monitor",
        interval_unit: "monthly",
        interval: 1,
        day_of_month: terms.day,
        start_date: monthlyStart,
        links: { mandate: mandateId },
        metadata: { heatcover_signup_id: addId, heatcover_item: "neo_u_monthly" },
      },
    },
    `neou-${addId}-monthly`
  );

  if (monthly.conflictId) {
    // Webhook retry: everything below already happened first time round.
    console.log("Neo U new DD already set up (webhook retry):", { addId });
    return;
  }

  console.log("Neo U new DD set up:", {
    addId,
    mandateId,
    installPence: terms.installPence,
    installChargeDate,
    monthlyStart,
    day: terms.day,
  });

  // ---- 3. portal + agreement (never fatal) ----
  try {
    const customerId = mandate.links?.customer;
    const customer = (await gc("GET", `/customers/${encodeURIComponent(customerId)}`, token)).data.customers;
    if (!customer) throw new Error("customer missing");

    await notifyPortalNeoU({
      ref: addId,
      source: "addon",
      gcCustomerId: customerId,
      firstName: customer.given_name || "",
      lastName: customer.family_name || "",
      postcode: customer.postal_code || "",
      address: customer.address_line1 || "",
      installPence: terms.installPence,
      installDate: installChargeDate,
    });

    const res = await generateContract(
      new NextRequest("https://internal/neo-u-agreement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signupId: addId,
          firstName: customer.given_name || "",
          lastName: customer.family_name || "",
          email: customer.email || "",
          phone: customer.phone_number || "",
          address: customer.address_line1 || "",
          city: customer.city || "",
          postcode: customer.postal_code || "",
          paymentDay: terms.day,
          plan: "v4",
          excessFree: terms.excessFree,
          neoU: true,
          neoUOnly: true,
          neoUInstallPence: terms.installPence,
          neoUInstallDate: installChargeDate,
          neoUMonthlyDay: terms.day,
        }),
      })
    );
    if (!res.ok) throw new Error(`agreement status ${res.status}`);
    console.log("Neo U agreement handed to Zapier:", { addId });
  } catch (e: any) {
    console.error("Neo U new DD: portal/agreement step FAILED - check portal and send agreement manually:", {
      addId,
      error: e?.message || e,
    });
  }
}
