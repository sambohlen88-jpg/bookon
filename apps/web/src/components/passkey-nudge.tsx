import { hasPasskey } from "@bookon/db";
import { getDb } from "@/lib/db";
import { Notice } from "./ui";

/**
 * Milestone 31: club owners and the admin are asked to add a passkey, as their accounts can
 * change bookings, refunds and payment settings. Nothing shows once they have one.
 */
export async function PasskeyNudge({ userId }: { userId: string }) {
  if (await hasPasskey(getDb(), userId)) return null;
  return (
    <div className="mb-4">
      <Notice tone="info">
        Your account looks after bookings and money, so protect it with a passkey: sign in with your
        face or fingerprint, and nobody can get in with just your email.{" "}
        <a href="/account?tab=settings#security" className="font-medium underline">
          Add a passkey
        </a>
      </Notice>
    </div>
  );
}
