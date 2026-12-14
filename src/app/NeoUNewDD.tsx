'use client'

import { useEffect, useState } from "react";

// Neo U for a HeatCover+ V4 customer with NO Direct Debit to add on to
// (e.g. pays annually). Sets up a NEW Direct Debit just for Neo U:
// details -> script & consent -> link sent (wait for customer) -> done.

const pounds = (p: number) => `£${(p / 100).toFixed(2)}`;
const ordinal = (n: number) =>
  `${n}${
    [1, 21].includes(n) ? "st" : [2, 22].includes(n) ? "nd" : [3, 23].includes(n) ? "rd" : "th"
  }`;

const btnMain =
  "p-4 rounded-xl bg-gradient-to-r from-purple-600 to-pink-500 font-bold disabled:opacity-40 disabled:cursor-not-allowed";
const btnBack = "p-4 rounded-xl bg-zinc-700 font-bold";
const input = "w-full p-4 rounded-xl bg-black border border-zinc-700";

export default function NeoUNewDD({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<"details" | "script" | "waiting" | "done">("details");
  const [addId] = useState(() => crypto.randomUUID());

  const [f, setF] = useState({
    firstName: "", lastName: "", email: "", phone: "", address: "", city: "", postcode: "",
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: e.target.value });
  const [excessFree, setExcessFree] = useState<boolean | null>(null);
  const [day, setDay] = useState(1);

  const [price, setPrice] = useState<{ pricePence: number; regularPence: number; onSale: boolean } | null>(null);
  const [priceError, setPriceError] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [link, setLink] = useState<any>(null);
  const [status, setStatus] = useState("");

  useEffect(() => {
    fetch("/api/heatcover/neo-u-price", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => (d.success ? setPrice(d) : setPriceError(d.error || "price unavailable")))
      .catch(() => setPriceError("price unavailable"));
  }, []);

  // Watch the GoCardless page while on the phone.
  useEffect(() => {
    if (step !== "waiting" || !link?.billingRequestId) return;
    const check = async () => {
      try {
        const r = await fetch(
          `/api/gocardless/heatcover-link/status?id=${encodeURIComponent(link.billingRequestId)}`,
          { cache: "no-store" }
        );
        const d = await r.json();
        if (!d.success) return;
        setStatus(d.status);
        if (d.completed) setStep("done");
      } catch {}
    };
    check();
    const t = setInterval(check, 5000);
    return () => clearInterval(t);
  }, [step, link]);

  const install = price ? pounds(price.pricePence) : "…";
  const detailsOk =
    Object.values(f).every((v) => v.trim().length > 0) && excessFree !== null;

  async function sendLink() {
    setSending(true);
    setError("");
    try {
      const r = await fetch("/api/heatcover/neo-u/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ addId, ...f, excessFree, paymentDay: day }),
      });
      const d = await r.json();
      if (!d.success) throw new Error(d.error);
      setLink(d);
      setStep("waiting");
    } catch (e: any) {
      setError(e?.message || "Could not create the link");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="min-h-screen bg-black text-white flex flex-col items-center p-6">
      <div className="w-full max-w-md">
        <div className="relative mb-8">
          <button
            type="button"
            onClick={onClose}
            className="absolute left-0 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
          >
            ← Back
          </button>
          <h1 className="text-3xl font-bold text-pink-500 text-center">Neo U</h1>
        </div>

        <div className="p-6 rounded-xl bg-zinc-900 border border-zinc-700">
          <h2 className="text-xl font-bold mb-2">Neo U with New Direct Debit</h2>
          <p className="text-zinc-400">
            For HeatCover+ V4 customers with no Direct Debit to add on to (e.g. pay
            annually). Their HeatCover+ payments stay as they are.
          </p>

          {error && (
            <div className="mt-4 p-3 rounded-xl bg-red-900/40 border border-red-700">
              <p className="text-sm font-bold text-red-400">Problem</p>
              <p className="text-sm mt-1">{error}</p>
            </div>
          )}

          {/* ---------- DETAILS ---------- */}
          {step === "details" && (
            <div className="mt-6 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <input className={input} placeholder="First name" value={f.firstName} onChange={set("firstName")} />
                <input className={input} placeholder="Surname" value={f.lastName} onChange={set("lastName")} />
              </div>
              <input className={input} placeholder="Email" type="email" value={f.email} onChange={set("email")} />
              <input className={input} placeholder="Mobile" type="tel" value={f.phone} onChange={set("phone")} />
              <input className={input} placeholder="Address line 1" value={f.address} onChange={set("address")} />
              <div className="grid grid-cols-2 gap-2">
                <input className={input} placeholder="Town / city" value={f.city} onChange={set("city")} />
                <input className={input} placeholder="Postcode" value={f.postcode} onChange={set("postcode")} />
              </div>

              <p className="text-sm text-yellow-400 pt-2">Check they&apos;re on V4:</p>
              <div className="grid grid-cols-2 gap-2">
                {[false, true].map((ef) => (
                  <button
                    key={String(ef)}
                    type="button"
                    onClick={() => setExcessFree(ef)}
                    className={`p-3 rounded-lg border text-sm font-bold ${
                      excessFree === ef ? "bg-purple-600 border-pink-500" : "bg-zinc-900 border-zinc-700"
                    }`}
                  >
                    {ef ? "V4 Excess Free" : "V4"}
                  </button>
                ))}
              </div>

              <label className="block text-sm text-zinc-400">
                Take the £6 on the
                <select
                  value={day}
                  onChange={(e) => setDay(Number(e.target.value))}
                  className="ml-2 p-2 rounded-lg bg-black border border-zinc-700 text-white"
                >
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>{ordinal(d)}</option>
                  ))}
                </select>
                {" "}of each month
              </label>

              <div className="flex gap-3 pt-2">
                <button type="button" onClick={onClose} className={`w-1/3 ${btnBack}`}>Cancel</button>
                <button
                  type="button"
                  disabled={!detailsOk}
                  onClick={() => setStep("script")}
                  className={`w-2/3 ${btnMain}`}
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {/* ---------- SCRIPT ---------- */}
          {step === "script" && (
            <div className="mt-6 space-y-4">
              <div className="p-4 rounded-xl bg-yellow-900/40 border border-yellow-700 space-y-3">
                <p className="text-sm font-bold text-yellow-400">READ TO CUSTOMER</p>
                <p>
                  Our Neo U oil tank level monitor measures the oil in your tank and
                  emails you a weekly report of how much oil you have left, so you
                  never run out. It&apos;s £6 per month, and there&apos;s a one-off
                  installation fee of{" "}
                  {price?.onSale
                    ? `${pounds(price.regularPence)}, currently discounted to ${install}`
                    : install}
                  .
                </p>
                <p>
                  The equipment stays the property of Gamma Heating and we look after
                  it for you, including batteries and repairs.
                </p>
                <p>
                  As you pay your HeatCover+ annually, we&apos;ll set up a small separate
                  Direct Debit just for Neo U. Your HeatCover+ stays exactly as it is.
                </p>
                <p className="font-bold">
                  Are you happy for us to collect the one-off {install} installation
                  fee as soon as possible, and £6 every month on the {ordinal(day)}, by
                  Direct Debit? I&apos;ll text you a secure GoCardless link now to
                  enter your bank details.
                </p>
                {priceError && (
                  <p className="text-xs text-red-400">
                    Couldn&apos;t load the current price ({priceError}). Check it on
                    gammaheating.co.uk.
                  </p>
                )}
              </div>
              <p className="text-sm text-zinc-400">Only continue if the customer says YES.</p>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setStep("details")} className={`w-1/3 ${btnBack}`}>Back</button>
                <button
                  type="button"
                  disabled={!price || sending}
                  onClick={sendLink}
                  className={`w-2/3 ${btnMain}`}
                >
                  {sending ? "Sending link..." : "Customer Agrees — Text Link"}
                </button>
              </div>
            </div>
          )}

          {/* ---------- WAITING ---------- */}
          {step === "waiting" && link && (
            <div className="mt-6 space-y-4">
              <div className="p-4 rounded-xl bg-zinc-800 border border-zinc-700 space-y-2">
                {link.smsSentTo ? (
                  <p className="text-sm text-green-400">Link texted to {link.smsSentTo}.</p>
                ) : (
                  <p className="text-sm text-red-400">
                    Text failed ({link.smsError}). Read or send the link below.
                  </p>
                )}
                <p className="text-xs break-all text-zinc-300">{link.authorisationUrl}</p>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(link.authorisationUrl)}
                  className="text-xs underline text-zinc-400"
                >
                  Copy link
                </button>
              </div>
              <p className="text-sm text-zinc-400">
                Waiting for the customer to finish the GoCardless page…
                {status ? ` (${status.replace(/_/g, " ")})` : ""}
              </p>
              <p className="text-xs text-zinc-500">
                You can close this. Neo U is set up automatically when they finish,
                even later.
              </p>
              <button type="button" onClick={onClose} className={`w-full ${btnBack}`}>Close</button>
            </div>
          )}

          {/* ---------- DONE ---------- */}
          {step === "done" && link && (
            <div className="mt-6 space-y-4">
              <div className="p-4 rounded-xl bg-yellow-900/40 border border-yellow-700 space-y-3">
                <p className="text-sm font-bold text-yellow-400">READ TO CUSTOMER</p>
                <p>
                  That&apos;s all set up. The {pounds(link.installPence)} installation fee
                  will be collected as soon as your Direct Debit is ready, and £6 a month
                  on the {ordinal(link.paymentDay)}. GoCardless will email you to confirm
                  the dates.
                </p>
                <p>
                  We&apos;ll email your Neo U agreement to {f.email.trim()} and be in touch
                  to book the installation. Is there anything else I can help with today?
                </p>
              </div>
              <button type="button" onClick={onClose} className={`w-full ${btnMain}`}>Finish</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
