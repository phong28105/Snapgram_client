import { formatVnd } from "@/lib/verified"
import type { PaymentProvider } from "@/types/payment.type"

const usdFormatter = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })

export function formatPaymentAmount(amount: number, currency: string): string {
  if (currency === "USD") return `${usdFormatter.format(amount / 100)} USD`
  if (currency === "VND") return formatVnd(amount)
  return `${new Intl.NumberFormat("vi-VN").format(amount)} ${currency}`
}

const providerNames: Record<PaymentProvider, string> = {
  MOMO: "MoMo",
  VNPAY: "VNPAY",
  PAYPAL: "PayPal",
}

export function formatPaymentProvider(provider?: PaymentProvider, testMode?: boolean): string {
  const name = provider ? providerNames[provider] : ""
  return testMode ? (name ? `${name} Sandbox` : "Sandbox") : name
}

export function isPaypalSandboxUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      (url.hostname === "www.sandbox.paypal.com" || url.hostname === "sandbox.paypal.com")
    )
  } catch {
    return false
  }
}
