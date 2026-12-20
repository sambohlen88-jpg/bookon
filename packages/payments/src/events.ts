import {
  entryByCheckout,
  markEntryAbandoned,
  markMpEntryAbandoned,
  markTeeBookingAbandoned,
  markTeePaymentAbandoned,
  mpEntryByCheckout,
  setClubPaymentsReady,
  teePaymentByCheckout,
} from "@bookon/db";
import { entryPaid } from "./club-events";
import type { PaymentContext } from "./context";
import { mpEntryPaid } from "./matchplay";
import { teeCheckoutPaid, teePaymentPaid } from "./tee-bookings";
import type { WebhookEvent } from "./provider";

/** Act on a webhook from Stripe, for an event entry, a match play entry or a tee booking. */
export async function handlePaymentEvent(ctx: PaymentContext, event: WebhookEvent): Promise<void> {
  switch (event.type) {
    case "checkout.complete": {
      const entry = await entryByCheckout(ctx.db, event.checkoutId);
      if (entry) {
        await entryPaid(ctx, entry.id, event.paymentId);
        return;
      }
      const mp = await mpEntryByCheckout(ctx.db, event.checkoutId);
      if (mp) {
        await mpEntryPaid(ctx, mp.id, event.paymentId);
        return;
      }
      // A tee time booked on a club's own page (Milestone 31), or a share of one (Milestone 32).
      const tee = await teePaymentByCheckout(ctx.db, event.checkoutId);
      if (!tee) return;
      // The booker's split checkout keeps a card, which only the full checkout shows.
      if (tee.role === "booker") {
        const booking = await teeCheckoutPaid(ctx, tee);
        if (booking) return;
      }
      await teePaymentPaid(ctx, tee.id, event.paymentId);
      return;
    }
    case "checkout.expired": {
      const entry = await entryByCheckout(ctx.db, event.checkoutId);
      if (entry) {
        await markEntryAbandoned(ctx.db, entry.id);
        return;
      }
      const mp = await mpEntryByCheckout(ctx.db, event.checkoutId);
      if (mp) {
        await markMpEntryAbandoned(ctx.db, mp.id);
        return;
      }
      const tee = await teePaymentByCheckout(ctx.db, event.checkoutId);
      if (!tee) return;
      await markTeePaymentAbandoned(ctx.db, tee.id);
      if (tee.role === "booker") await markTeeBookingAbandoned(ctx.db, tee.bookingId, ctx.now);
      return;
    }
    case "account.updated":
      // A club's payment account.
      await setClubPaymentsReady(ctx.db, event.accountId, event.ready, ctx.now);
      return;
    case "ignored":
      return;
  }
}
