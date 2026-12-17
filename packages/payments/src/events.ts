import {
  entryByCheckout,
  markEntryAbandoned,
  markMpEntryAbandoned,
  mpEntryByCheckout,
  setClubPaymentsReady,
} from "@bookon/db";
import { entryPaid } from "./club-events";
import type { PaymentContext } from "./context";
import { mpEntryPaid } from "./matchplay";
import type { WebhookEvent } from "./provider";

/** Act on a webhook from Stripe, for an event entry or a match play entry. */
export async function handlePaymentEvent(ctx: PaymentContext, event: WebhookEvent): Promise<void> {
  switch (event.type) {
    case "checkout.complete": {
      const entry = await entryByCheckout(ctx.db, event.checkoutId);
      if (entry) {
        await entryPaid(ctx, entry.id, event.paymentId);
        return;
      }
      const mp = await mpEntryByCheckout(ctx.db, event.checkoutId);
      if (mp) await mpEntryPaid(ctx, mp.id, event.paymentId);
      return;
    }
    case "checkout.expired": {
      const entry = await entryByCheckout(ctx.db, event.checkoutId);
      if (entry) {
        await markEntryAbandoned(ctx.db, entry.id);
        return;
      }
      const mp = await mpEntryByCheckout(ctx.db, event.checkoutId);
      if (mp) await markMpEntryAbandoned(ctx.db, mp.id);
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
