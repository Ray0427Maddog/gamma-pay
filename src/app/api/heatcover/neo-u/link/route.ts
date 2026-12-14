import { NextResponse } from "next/server";
import {
  GC_BASE,
  gcHeaders,
  cleanPhone,
  isUkMobile,
  sendTextMagicSms,
  getNeoUInstallPrice,
  NEO_U_MONTHLY_PENCE,
} from "@/lib/heatcover";

// Neo U for a HeatCover+ V4 customer who has NO Direct Debit to add on to
// (e.g. pays their cover annually). Sets up a NEW Direct Debit just for Neo U
// via the GoCardless hosted page, same way as the HeatCover+ sign-up link:
//   1. Billing Request (Bacs mandate) with the Neo U terms in metadata
//   2. Billing Request Flow -> secure link
//   3. Text the link with TextMagic
// When the customer finishes the page, the webhook (src/lib/neo-u-newdd.ts)
// takes the installation fee, starts the £6/month and emails the Neo U
// agreement. Their existing HeatCover+ payments are not touched.

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ordinal = (n: number) =>
  `${n}${
    [1, 21].includes(n) ? "st" : [2, 22].includes(n) ? "nd" : [3, 23].includes(n) ? "rd" : "th"
  }`;

export async function POST(req: Request) {
  try {
    const {
      addId,
      firstName,
      lastName,
      email,
      phone,
      address,
      city,
      postcode,
      excessFree,
      paymentDay,
      sendSms,
    } = await req.json();

    if (typeof addId !== "string" || !UUID_RE.test(addId)) {
      return NextResponse.json({ success: false, error: "Invalid request ID" }, { status: 400 });
    }
    if (
      !firstName?.trim() || !lastName?.trim() || !email?.trim() || !phone?.trim() ||
      !address?.trim() || !city?.trim() || !postcode?.trim()
    ) {
      return NextResponse.json({ success: false, error: "Missing customer details" }, { status: 400 });
    }
    if (typeof excessFree !== "boolean") {
      return NextResponse.json({ success: false, error: "Confirm V4 or V4 Excess Free" }, { status: 400 });
    }
    if (!Number.isInteger(paymentDay) || paymentDay < 1 || paymentDay > 28) {
      return NextResponse.json({ success: false, error: "Invalid payment day" }, { status: 400 });
    }

    // Installation price is locked in NOW (so a sale price quoted on the
    // phone still applies if the customer completes the page later).
    let installPence = 0;
    try {
      installPence = (await getNeoUInstallPrice()).pricePence;
    } catch {
      return NextResponse.json(
        { success: false, error: "Couldn't read the Neo U installation price from the website. Try again in a minute." },
        { status: 502 }
      );
    }

    const token = process.env.HEATCOVER_GOCARDLESS_ACCESS_TOKEN;
    if (!token) {
      return NextResponse.json({ success: false, error: "Missing GoCardless token" }, { status: 500 });
    }

    // Max 3 metadata keys. heatcover_signup_id is deliberately NOT used,
    // so the HeatCover+ sign-up part of the webhook ignores this.
    const metadata = {
      neo_u_add_id: addId,
      heatcover_item: "neo_u_new_dd",
      neo_u_terms: `ef=${excessFree ? "yes" : "no"};inst=${installPence};day=${paymentDay}`,
    };

    const install = `£${(installPence / 100).toFixed(2)}`;
    const monthly = `£${(NEO_U_MONTHLY_PENCE / 100).toFixed(2)}`;

    // ---------- 1. BILLING REQUEST ----------
    const brRes = await fetch(`${GC_BASE}/billing_requests`, {
      method: "POST",
      headers: gcHeaders(token, `neou-${addId}-br`),
      body: JSON.stringify({
        billing_requests: {
          mandate_request: {
            scheme: "bacs",
            currency: "GBP",
            description: `Neo U tank monitor - ${monthly} per month, taken on the ${ordinal(
              paymentDay
            )}, plus ${install} one-off installation taken as soon as possible`,
            metadata,
          },
          metadata,
        },
      }),
    });
    const brData = await brRes.json().catch(() => ({}));
    if (!brRes.ok) {
      console.error("Neo U new DD billing request failed:", { status: brRes.status, error: brData?.error });
      return NextResponse.json(
        { success: false, error: brData?.error?.message || "Could not create GoCardless request" },
        { status: brRes.status }
      );
    }
    const billingRequestId = brData.billing_requests?.id;
    if (!billingRequestId) {
      return NextResponse.json({ success: false, error: "GoCardless returned no request ID" }, { status: 500 });
    }

    // ---------- 2. HOSTED LINK ----------
    const flowRes = await fetch(`${GC_BASE}/billing_request_flows`, {
      method: "POST",
      headers: gcHeaders(token),
      body: JSON.stringify({
        billing_request_flows: {
          prefilled_customer: {
            given_name: firstName.trim(),
            family_name: lastName.trim(),
            email: email.trim(),
            phone_number: phone.trim(),
            address_line1: address.trim(),
            city: city.trim(),
            postal_code: postcode.trim().toUpperCase(),
            country_code: "GB",
          },
          lock_customer_details: false,
          lock_bank_account: false,
          links: { billing_request: billingRequestId },
        },
      }),
    });
    const flowData = await flowRes.json().catch(() => ({}));
    const authorisationUrl = flowData.billing_request_flows?.authorisation_url;
    if (!flowRes.ok || !authorisationUrl) {
      console.error("Neo U new DD flow failed:", { status: flowRes.status, error: flowData?.error });
      return NextResponse.json(
        { success: false, error: flowData?.error?.message || "Could not create GoCardless link" },
        { status: flowRes.ok ? 500 : flowRes.status }
      );
    }

    // ---------- 3. TEXT THE LINK ----------
    let smsSentTo: string | null = null;
    let smsError: string | null = null;
    if (sendSms !== false) {
      try {
        smsSentTo = cleanPhone(phone);
        if (!isUkMobile(smsSentTo)) throw new Error(`"${phone}" doesn't look like a UK mobile number`);
        await sendTextMagicSms(
          smsSentTo,
          `Gamma Heating: Hi ${firstName.trim()}, please set up your Neo U tank monitor ` +
            `Direct Debit (${monthly}/month + ${install} installation) securely with ` +
            `GoCardless here: ${authorisationUrl}`
        );
      } catch (err: any) {
        smsError = err?.message || "SMS failed";
        smsSentTo = null;
        console.error("Neo U new DD SMS failed:", smsError);
      }
    }

    return NextResponse.json({
      success: true,
      billingRequestId,
      authorisationUrl,
      smsSentTo,
      smsError,
      installPence,
      monthlyPence: NEO_U_MONTHLY_PENCE,
      paymentDay,
    });
  } catch (err: any) {
    console.error("Neo U new DD link error:", err?.message || err);
    return NextResponse.json({ success: false, error: err?.message || "Neo U link failed" }, { status: 500 });
  }
}
