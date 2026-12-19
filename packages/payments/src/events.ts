import {
  entryByCheckout,
  markEntryAbandoned,
  markMpEntryAbandoned,
  markTeeBookingAbandoned,
  mpEntryByCheckout,
  setClubPaymentsReady,
  teeBookingByCheckout,
} from "@bookon/db";
import { entryPaid } from "./club-events";
import type { PaymentContext } from "./context";
import { mpEntryPaid } from "./matchplay";
import { teeBookingPaid } from "./tee-bookings";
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
      // A tee time booked on a club's own page (Milestone 31).
      const tee = await teeBookingByCheckout(ctx.db, event.checkoutId);
      if (tee) await teeBookingPaid(ctx, tee.id, event.paymentId);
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
      const tee = await teeBookingByCheckout(ctx.db, event.checkoutId);
      if (tee) await markTeeBookingAbandoned(ctx.db, tee.id, ctx.now);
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
