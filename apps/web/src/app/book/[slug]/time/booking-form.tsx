"use client";

import { useActionState, useState } from "react";
// Only these modules: the rest of @bookon/core is server code.
import { formatPrice } from "@bookon/core/money";
import {
  PAY_CHOICES,
  bookerPayment,
  laterChargeNote,
  parseAmountCents,
  type PayChoice,
} from "@bookon/core/split-pay";
import type { PlayerType } from "@bookon/core";
import { Notice, primaryButton, textInput } from "@/components/ui";
import { startBooking, type BookState } from "./actions";

/**
 * Who's playing, their details, and the total (Milestone 31), and how to pay it: in full, the
 * booker's share, or a custom amount, with partners paying the rest by link (Milestone 32). The
 * server works the prices out again.
 */
export function BookingForm({
  hidden,
  players,
  prices,
  defaults,
  cancelNote,
  splitDeadline,
}: {
  hidden: Record<string, string>;
  players: number;
  prices: { player: PlayerType; name: string; cents: number }[];
  defaults: { name: string; email: string; phone: string };
  cancelNote: string;
  /** When partners must pay by (ISO), or null if this time must be paid in full. */
  splitDeadline: string | null;
}) {
  const [state, action, pending] = useActionState<BookState, FormData>(startBooking, {
    problem: null,
  });
  const [types, setTypes] = useState<PlayerType[]>(() => Array(players).fill("adult"));
  const price = (t: PlayerType) => prices.find((p) => p.player === t)?.cents ?? 0;
  const total = types.reduce((n, t) => n + price(t), 0);
  const label = "mb-1.5 block text-sm font-medium";
  const [choice, setChoice] = useState<PayChoice>("full");
  const [custom, setCustom] = useState("");
  const payNow = bookerPayment(splitDeadline ? choice : "full", {
    totalCents: total,
    bookerShareCents: price(types[0] ?? "adult"),
    customCents: parseAmountCents(custom),
  });
  const nowCents = "cents" in payNow ? payNow.cents : null;
  const splitting = splitDeadline !== null && nowCents !== null && nowCents < total;

  return (
    <form action={action} className="flex flex-col gap-5">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-semibold">Who&apos;s playing</legend>
        {types.map((type, i) => (
          <div
            key={i}
            className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-[1fr_auto]"
          >
            <div>
              <label htmlFor={i === 0 ? "name" : `other-${i}`} className={label}>
                {i === 0 ? "Your name" : `Player ${i + 1}'s name (optional)`}
              </label>
              <input
                id={i === 0 ? "name" : `other-${i}`}
                name={i === 0 ? "name" : "other"}
                required={i === 0}
                maxLength={80}
                autoComplete={i === 0 ? "name" : "off"}
                defaultValue={i === 0 ? defaults.name : ""}
                className={textInput}
              />
            </div>
            {prices.length > 1 ? (
              <div>
                <label htmlFor={`type-${i}`} className={label}>
                  Green fee
                </label>
                <select
                  id={`type-${i}`}
                  name="type"
                  value={type}
                  onChange={(e) =>
                    setTypes((all) =>
                      all.map((t, j) => (j === i ? (e.target.value as PlayerType) : t)),
                    )
                  }
                  className={textInput}
                >
                  {prices.map((p) => (
                    <option key={p.player} value={p.player}>
                      {p.name} {formatPrice(p.cents)}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <input type="hidden" name="type" value="adult" />
            )}
          </div>
        ))}
        {prices.length > 1 && (
          <p className="text-sm text-muted">Concessions may need a card or ID at the pro shop.</p>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-semibold">Your details</legend>
        <div>
          <label htmlFor="email" className={label}>
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            defaultValue={defaults.email}
            className={textInput}
          />
          <p className="mt-1 text-sm text-muted">We&apos;ll send your booking here.</p>
        </div>
        <div>
          <label htmlFor="phone" className={label}>
            Mobile
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            required
            autoComplete="tel"
            inputMode="tel"
            placeholder="04xx xxx xxx"
            defaultValue={defaults.phone}
            className={textInput}
          />
          <p className="mt-1 text-sm text-muted">In case the club needs to reach you.</p>
        </div>
      </fieldset>

      <div className="rounded-xl border border-border p-4">
        <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm tabular-nums">
          {prices
            .map((p) => ({ ...p, count: types.filter((t) => t === p.player).length }))
            .filter((p) => p.count > 0)
            .map((p) => (
              <div key={p.player} className="contents">
                <dt>
                  {p.count} × {p.name}
                </dt>
                <dd>{formatPrice(p.count * p.cents)}</dd>
              </div>
            ))}
          <dt className="font-semibold">Total</dt>
          <dd className="font-semibold">{formatPrice(total)}</dd>
        </dl>
        <p className="mt-3 text-sm text-muted">{cancelNote}</p>
      </div>

      {splitDeadline && (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-lg font-semibold">How you&apos;ll pay</legend>
          {PAY_CHOICES.map((c) => (
            <label
              key={c.value}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-4 py-3 has-[:checked]:border-brand"
            >
              <input
                type="radio"
                name="pay"
                value={c.value}
                checked={choice === c.value}
                onChange={() => setChoice(c.value)}
                className="size-5 shrink-0 accent-brand"
              />
              <span className="flex-1 font-medium">{c.label}</span>
              <span className="text-sm tabular-nums text-muted">
                {c.value === "full"
                  ? formatPrice(total)
                  : c.value === "share"
                    ? formatPrice(price(types[0] ?? "adult"))
                    : "$1 or more"}
              </span>
            </label>
          ))}
          {choice === "custom" && (
            <div>
              <label htmlFor="amount" className={label}>
                Amount to pay now
              </label>
              <input
                id="amount"
                name="amount"
                inputMode="decimal"
                placeholder="e.g. 50"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                className={textInput}
              />
            </div>
          )}
          {splitting && (
            <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
              <p className="text-sm">
                After you pay, you&apos;ll get a link to send your playing partners so they can pay
                their share. We can email it to them too (optional):
              </p>
              {Array.from({ length: players - 1 }, (_, i) => (
                <div key={i}>
                  <label htmlFor={`partner-${i}`} className={label}>
                    Player {i + 2}&apos;s email
                  </label>
                  <input
                    id={`partner-${i}`}
                    name="partnerEmail"
                    type="email"
                    autoComplete="off"
                    className={textInput}
                  />
                </div>
              ))}
            </div>
          )}
        </fieldset>
      )}

      {state.problem && <Notice tone="warning">{state.problem}</Notice>}
      {splitting && nowCents !== null && (
        <p className="rounded-xl border border-brand p-4 text-sm font-medium">
          {laterChargeNote(new Date(splitDeadline), total - nowCents)}
        </p>
      )}
      <button type="submit" disabled={pending} className={primaryButton}>
        {pending
          ? "Holding your time…"
          : nowCents === null
            ? "Pay"
            : `Pay ${formatPrice(nowCents)}`}
      </button>
      <p className="text-center text-xs text-muted">
        We hold the time for 30 minutes while you pay. Payments are by Stripe (card, Apple Pay or
        Google Pay). By paying you agree to the club&apos;s cancellation rule above
        {splitting ? ", the later charge to your card," : ""} and BookOn&apos;s{" "}
        <a href="/terms" className="underline">
          terms
        </a>
        .
      </p>
    </form>
  );
}
