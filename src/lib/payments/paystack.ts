import type { Paystack } from "@/lib/school/payments";
import { PaystackUnavailableError } from "@/lib/school/payments";
import type { PaystackTransaction } from "./rules";

/**
 * Paystack's API, as the school data layer uses it (#6, #17).
 *
 * PAYSTACK_API_BASE exists only so tests can point the app at a local
 * stand-in; leave it unset everywhere else.
 */
export function paystackApiBase(): string {
  return process.env.PAYSTACK_API_BASE?.trim() || "https://api.paystack.co";
}

/** True when the secret key is set; without it payments are switched off. */
export function paystackConfigured(): boolean {
  return Boolean(process.env.PAYSTACK_SECRET_KEY);
}

function secretKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new PaystackUnavailableError("PAYSTACK_SECRET_KEY is not set.");
  return key;
}

async function call(path: string, init: RequestInit = {}) {
  let res: Response;
  try {
    res = await fetch(`${paystackApiBase()}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${secretKey()}`, "content-type": "application/json" },
      cache: "no-store",
    });
  } catch (err) {
    throw new PaystackUnavailableError(`Paystack request failed: ${String(err)}`);
  }
  const body = (await res.json().catch(() => null)) as {
    status?: boolean;
    message?: string;
    data?: Record<string, unknown>;
  } | null;
  return { res, body };
}

export function paystack(): Paystack {
  return {
    async initialize({ email, amountKobo, currency, reference, callbackUrl, metadata }) {
      const { res, body } = await call("/transaction/initialize", {
        method: "POST",
        body: JSON.stringify({ email, amount: amountKobo, currency, reference, callback_url: callbackUrl, metadata }),
      });
      const url = body?.data?.authorization_url;
      if (!res.ok || !body?.status || typeof url !== "string") {
        throw new PaystackUnavailableError(`Paystack initialize returned ${res.status}: ${body?.message ?? "no body"}`);
      }
      return { authorizationUrl: url };
    },

    async verify(reference): Promise<PaystackTransaction | null> {
      const { res, body } = await call(`/transaction/verify/${encodeURIComponent(reference)}`);
      // Paystack answers 400/404 when the payer never reached checkout.
      if (res.status === 400 || res.status === 404) return null;
      if (!res.ok || !body?.status || !body.data) {
        throw new PaystackUnavailableError(`Paystack verify returned ${res.status}: ${body?.message ?? "no body"}`);
      }
      const { data } = body;
      return {
        reference: String(data.reference ?? ""),
        status: String(data.status ?? ""),
        amount: Number(data.amount ?? NaN),
        currency: String(data.currency ?? ""),
      };
    },
  };
}
