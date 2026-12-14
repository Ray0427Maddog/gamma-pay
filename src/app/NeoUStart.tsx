'use client'

import { useState } from "react";
import NeoUAddExisting from "./NeoUAddExisting";
import NeoUNewDD from "./NeoUNewDD";

// "Add Neo U Customer": choose existing Direct Debit or a new stand-alone one.
export default function NeoUStart({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<"choose" | "existing" | "new">("choose");

  if (mode === "existing") return <NeoUAddExisting onClose={() => setMode("choose")} />;
  if (mode === "new") return <NeoUNewDD onClose={() => setMode("choose")} />;

  const opt =
    "w-full p-5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-left";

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

        <div className="p-6 rounded-xl bg-zinc-900 border border-zinc-700 space-y-4">
          <h2 className="text-xl font-bold">Add Neo U Customer</h2>
          <p className="text-zinc-400">How will the customer pay for Neo U?</p>

          <button type="button" onClick={() => setMode("existing")} className={opt}>
            <span className="block font-bold">Add to existing Direct Debit</span>
            <span className="block text-sm text-zinc-400 mt-1">
              Customer already pays HeatCover+ V4 monthly by Direct Debit.
            </span>
          </button>

          <button type="button" onClick={() => setMode("new")} className={opt}>
            <span className="block font-bold">New stand-alone Direct Debit</span>
            <span className="block text-sm text-zinc-400 mt-1">
              No Direct Debit to add on to (e.g. pays annually). Customer gets a
              GoCardless link by text.
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
