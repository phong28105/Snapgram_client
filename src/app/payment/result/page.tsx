"use client"

import { Suspense, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  XCircle,
} from "lucide-react"

import SnapgramLogo from "@/components/logo/SnapgramLogo"
import { Button } from "@/components/ui/button"
import { VerifiedBadge } from "@/components/ui/verified-badge"
import { useAuth } from "@/hooks/use-auth"
import { paymentService } from "@/services/payment.service"
import { getErrorMessage } from "@/lib/api"
import {
  formatPaymentAmount,
  formatPaymentProvider,
  getPaymentProviderLogo,
} from "@/lib/payment"
import { formatBlueTickExpiry } from "@/lib/verified"
import type { PaymentOrderResponse, PaymentStatus } from "@/types/payment.type"

const POLL_INTERVAL_MS = 2000
const MAX_POLL_ATTEMPTS = 10

const STATUS_LABEL: Record<PaymentStatus, string> = {
  PENDING: "Đang chờ xác nhận",
  SUCCESS: "Thành công",
  FAILED: "Thất bại",
  EXPIRED: "Hết hạn",
  CANCELLED: "Đã hủy",
  REFUNDED: "Hoàn tiền",
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

function ResultIcon({
  status,
  hasError,
}: {
  status?: PaymentStatus
  hasError: boolean
}) {
  if (status === "SUCCESS") {
    return (
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/15">
        <CheckCircle2 className="h-9 w-9 text-emerald-500" />
      </span>
    )
  }
  if (hasError || (status && status !== "PENDING")) {
    return (
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-500/15">
        <XCircle className="h-9 w-9 text-rose-500" />
      </span>
    )
  }
  return (
    <span className="flex h-16 w-16 items-center justify-center rounded-full bg-sky-500/15">
      <Clock className="h-9 w-9 text-sky-500" />
    </span>
  )
}

function PaymentResultContent({
  searchParams,
  auth,
}: {
  searchParams: ReturnType<typeof useSearchParams>
  auth: ReturnType<typeof useAuth>
}) {
  const orderId = searchParams.get("orderId")?.trim()
  const isPaypalReturn = searchParams.get("provider") === "PAYPAL"
  const token = isPaypalReturn ? searchParams.get("token")?.trim() : undefined
  const isPaypalCancelled = isPaypalReturn && searchParams.get("cancelled") === "1"
  const responseCode = isPaypalReturn ? null : searchParams.get("responseCode")
  const signatureValid = isPaypalReturn ? null : searchParams.get("signatureValid")
  const invalidReturn = isPaypalCancelled
    ? null
    : !orderId
      ? "Không tìm thấy mã đơn hàng trong đường dẫn thanh toán."
      : isPaypalReturn && !token
        ? "Không tìm thấy mã xác nhận PayPal. Hãy quay lại trang thanh toán để tạo đơn mới."
        : null

  const { user, isAuthenticated, isLoading: authLoading, refreshUser } = auth
  const [order, setOrder] = useState<PaymentOrderResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isChecking, setIsChecking] = useState(true)
  const [pollExhausted, setPollExhausted] = useState(false)
  const [retryKey, setRetryKey] = useState(0)

  const captureRef = useRef<Promise<PaymentOrderResponse> | null>(null)
  const refreshedRef = useRef(false)

  useEffect(() => {
    if (authLoading || !isAuthenticated || !orderId || isPaypalCancelled || invalidReturn) return

    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let attempts = 0

    const poll = async (firstCheck: boolean) => {
      let fallbackError = "Không thể tải trạng thái đơn hàng."
      try {
        let data = await paymentService.getOrder(orderId)
        if (cancelled) return

        if (isPaypalReturn && data.provider !== "PAYPAL") {
          throw new Error("Đơn hàng này không phải giao dịch PayPal.")
        }

        // Capture also reconciles locally failed or expired PayPal orders.
        if (firstCheck && isPaypalReturn && token && data.status !== "SUCCESS" && data.status !== "REFUNDED") {
          fallbackError = "Không thể xác nhận thanh toán PayPal. Vui lòng thử lại."
          captureRef.current ??= paymentService.capturePaypal(orderId, token).catch((err) => {
            captureRef.current = null
            throw err
          })
          data = await captureRef.current
          if (cancelled) return
        }

        setOrder(data)
        setError(null)
        setIsChecking(false)
        if (data.status === "SUCCESS" && !refreshedRef.current) {
          refreshedRef.current = true
          void refreshUser()
        }
        if (data.status === "PENDING") {
          if (attempts < MAX_POLL_ATTEMPTS) {
            attempts += 1
            timer = setTimeout(() => void poll(false), POLL_INTERVAL_MS)
          } else {
            setPollExhausted(true)
          }
        }
      } catch (err) {
        if (cancelled) return
        setError(getErrorMessage(err, fallbackError))
        setIsChecking(false)
      }
    }

    void poll(true)

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [authLoading, invalidReturn, isAuthenticated, isPaypalCancelled, isPaypalReturn, orderId, refreshUser, retryKey, token])

  // Sau khi đơn SUCCESS, auth-service có thể cần thêm vài giây để cấp Blue Tick qua Kafka.
  useEffect(() => {
    if (!isAuthenticated || order?.status !== "SUCCESS" || user?.verified) return
    let attempts = 0
    const timer = setInterval(async () => {
      attempts += 1
      await refreshUser()
      if (attempts >= 3) clearInterval(timer)
    }, 3000)
    return () => clearInterval(timer)
  }, [isAuthenticated, order?.status, refreshUser, user?.verified])

  const retry = () => {
    captureRef.current = null
    refreshedRef.current = false
    setPollExhausted(false)
    setError(null)
    setIsChecking(true)
    setRetryKey((key) => key + 1)
  }

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const expiry = formatBlueTickExpiry(user?.verifiedUntil)
  const query = searchParams.toString()
  const redirectPath = query ? `/payment/result?${query}` : "/payment/result"
  const loginHref = `/login?redirect=${encodeURIComponent(redirectPath)}`

  if (!isAuthenticated) {
    return (
      <PageFrame title="Phiên đăng nhập đã hết hạn">
        <div className="text-center space-y-4">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-500/15">
            <AlertTriangle className="h-8 w-8 text-amber-500" />
          </span>
          <p className="text-sm text-muted-foreground">
            Đăng nhập lại để xem kết quả thanh toán. Đơn hàng của bạn vẫn được giữ nguyên.
          </p>
          <Button asChild className="w-full h-11 rounded-xl">
            <Link href={loginHref}>Đăng nhập</Link>
          </Button>
        </div>
      </PageFrame>
    )
  }

  const status = order?.status
  const isLoading = isChecking && !invalidReturn && !isPaypalCancelled
  const resultError = invalidReturn || error
  const isSuccess = !isLoading && !resultError && status === "SUCCESS"
  const isPending = status === "PENDING" && !resultError
  const checkoutLabel = "Về trang mua tích xanh"
  const providerName = order && formatPaymentProvider(order.provider, order.testMode)

  let title = "Thanh toán thất bại"
  let description = "Giao dịch không thành công. Bạn có thể thử lại."
  if (isPaypalCancelled) {
    title = "Bạn đã hủy thanh toán PayPal"
    description = "Bạn có thể quay lại trang thanh toán để tạo đơn mới."
  } else if (isLoading) {
    title = "Đang xác nhận thanh toán..."
    description = "Vui lòng không đóng trang khi hệ thống đang kiểm tra trạng thái đơn."
  } else if (resultError) {
    title = "Không thể xác minh đơn hàng"
    description = resultError
  } else if (isSuccess) {
    title = "Thanh toán thành công"
    description = user?.verified
      ? `Blue Tick đã được kích hoạt${expiry ? `, hiệu lực đến ${expiry}` : ""}.`
      : "Thanh toán đã được xác nhận. Blue Tick đang được kích hoạt cho tài khoản của bạn..."
  } else if (isPending) {
    title = pollExhausted ? "Chưa nhận được xác nhận" : "Đang xác nhận thanh toán..."
    description = pollExhausted
      ? "Cổng thanh toán chưa gửi xác nhận. Bạn có thể thử lại sau ít giây."
      : "Hệ thống đang chờ xác nhận từ cổng thanh toán. Trang sẽ tự cập nhật."
  } else if (status === "CANCELLED") {
    title = "Bạn đã hủy thanh toán"
    description = "Bạn có thể tạo đơn mới nếu muốn thử lại."
  } else if (status === "EXPIRED") {
    title = "Đơn thanh toán đã hết hạn"
    description = "Đơn đã quá thời gian thanh toán. Hãy tạo đơn mới."
  } else if (status === "REFUNDED") {
    title = "Đơn hàng đã được hoàn tiền"
    description = "Khoản thanh toán đã được hoàn lại."
  }

  return (
    <PageFrame title="Kết quả thanh toán">
      <div className="text-center space-y-4">
        {isLoading ? (
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-sky-500/15">
            <Loader2 className="h-8 w-8 animate-spin text-sky-500" />
          </span>
        ) : (
          <div className="mx-auto w-fit">
            <ResultIcon status={isPaypalCancelled ? "CANCELLED" : status} hasError={Boolean(resultError)} />
          </div>
        )}

        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
        </div>

        {isSuccess && (
          <div className="flex items-center justify-center gap-1.5 rounded-xl bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-600 dark:text-sky-400">
            {user?.verified ? (
              <VerifiedBadge verified size={15} />
            ) : (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )}
            {user?.verified
              ? `${user.username} đã có tích xanh`
              : "Đang kích hoạt tích xanh cho tài khoản..."}
          </div>
        )}

        {signatureValid === "false" && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-left text-[11px] text-amber-700 dark:text-amber-400">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Chữ ký phản hồi từ cổng thanh toán không hợp lệ. Trạng thái đơn hiển thị ở trên
              được lấy trực tiếp từ máy chủ Snapgram.
            </span>
          </div>
        )}

        {order && (
          <div className="rounded-xl border border-border bg-muted/30 p-3 text-left text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Mã đơn</span>
              <span className="font-mono font-medium truncate max-w-[200px]" title={order.orderId}>
                {order.orderId}
              </span>
            </div>
            {providerName && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Phương thức</span>
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  {getPaymentProviderLogo(order.provider) && (
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-white p-0.5 border border-border/60 overflow-hidden">
                      <img
                        src={getPaymentProviderLogo(order.provider)!}
                        alt={providerName}
                        className="h-full w-full object-contain"
                      />
                    </span>
                  )}
                  {providerName}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Số tiền</span>
              <span className="font-semibold">{formatPaymentAmount(order.amount, order.currency)}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Trạng thái</span>
              <span className="font-semibold">{STATUS_LABEL[order.status]}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Tạo lúc</span>
              <span>{formatDateTime(order.createdAt)}</span>
            </div>
            {responseCode && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Mã phản hồi</span>
                <span className="font-mono">{responseCode}</span>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          {isSuccess ? (
            <>
              <Button asChild className="w-full h-11 rounded-xl">
                <Link href="/profile">Xem hồ sơ</Link>
              </Button>
              <Button asChild variant="secondary" className="w-full h-11 rounded-xl">
                <Link href="/verified">Gia hạn thêm 30 ngày</Link>
              </Button>
            </>
          ) : isLoading || (isPending && !pollExhausted) ? (
            <Button type="button" variant="secondary" disabled className="w-full h-11 rounded-xl gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Đang chờ xác nhận...
            </Button>
          ) : (
            <>
              {!invalidReturn && !isPaypalCancelled && !isSuccess && (
                <Button type="button" onClick={retry} className="w-full h-11 rounded-xl gap-2">
                  <RefreshCw className="h-4 w-4" />
                  Kiểm tra lại
                </Button>
              )}
              <Button asChild variant="secondary" className="w-full h-11 rounded-xl">
                <Link href="/verified">{checkoutLabel}</Link>
              </Button>
            </>
          )}

          <Button asChild variant="ghost" className="w-full h-10 rounded-xl gap-2 text-muted-foreground">
            <Link href="/profile">
              <ArrowLeft className="h-4 w-4" />
              Về trang cá nhân
            </Link>
          </Button>
        </div>
      </div>
    </PageFrame>
  )
}

function PageFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="h-14 border-b border-border/60 px-4 md:px-8 flex items-center justify-between sticky top-0 bg-background/95 backdrop-blur z-20">
        <Link
          href="/"
          className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition"
        >
          <ArrowLeft className="h-4 w-4" />
          <span className="hidden sm:inline">Trang chủ</span>
        </Link>
        <SnapgramLogo className="w-24 h-auto text-foreground" />
        <span className="w-16" aria-hidden="true" />
      </header>

      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 md:p-8 shadow-sm">
          <p className="mb-4 text-center text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {title}
          </p>
          {children}
        </div>
      </main>
    </div>
  )
}

function PaymentResultRoute() {
  const searchParams = useSearchParams()
  const auth = useAuth()
  const resultKey = JSON.stringify([auth.user?.id, searchParams.toString()])
  return <PaymentResultContent key={resultKey} searchParams={searchParams} auth={auth} />
}

export default function PaymentResultPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <PaymentResultRoute />
    </Suspense>
  )
}
