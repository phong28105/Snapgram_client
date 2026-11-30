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

export const PAYMENT_PROVIDER_LOGO: Record<PaymentProvider, string> = {
  MOMO: "/png/momo.png",
  VNPAY: "/png/VNPAY.webp",
  PAYPAL: "/svg/paypal.svg",
}

export function formatPaymentProvider(provider?: PaymentProvider, _testMode?: boolean): string {
  return provider ? providerNames[provider] : ""
}

export function getPaymentProviderLogo(provider?: PaymentProvider): string | null {
  return provider ? PAYMENT_PROVIDER_LOGO[provider] ?? null : null
}

export function isPaypalApprovalUrl(value: string, testMode: boolean): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" || url.username || url.password || url.port) {
      return false
    }
    if (testMode) {
      return url.hostname === "www.sandbox.paypal.com" || url.hostname === "sandbox.paypal.com"
    }
    return url.hostname === "www.paypal.com" || url.hostname === "paypal.com"
  } catch {
    return false
  }
}

export function isPaypalSandboxUrl(value: string): boolean {
  return isPaypalApprovalUrl(value, true)
}
