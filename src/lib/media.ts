/**
 * Helper dùng chung cho việc quyết định render media dạng ảnh hay video.
 *
 * Backend `media-service` không sinh poster cho video nên với video
 * `thumbnailUrl` thường là null (hoặc tệ hơn: bị gán nhầm thành chính URL file
 * video). Hai helper dưới đây giúp mọi nơi trong app xử lý thống nhất.
 */

export const STORAGE_BASE_URL = (
  process.env.NEXT_PUBLIC_STORAGE_API_URL || "http://localhost:9000"
).replace(/\/+$/, "")

const LOCAL_PUBLIC_ASSETS = new Set([
  "/profile.jpg",
  "/auth-image-1.webp",
  "/auth-image-2.webp",
  "/snapgram-logo.ico",
  "/text-logo.png",
])

/**
 * Chuẩn hóa URL ảnh/video từ Object Storage.
 * - Giữ nguyên URL nếu là link tuyệt đối (http://, https://, blob:, data:).
 * - Giữ nguyên nếu là asset tĩnh trong public/ (ví dụ /profile.jpg, /svg/...).
 * - Tự động ghép tiền tố NEXT_PUBLIC_STORAGE_API_URL nếu URL là đường dẫn tương đối của Storage.
 */
export function resolveStorageUrl(
  url?: string | null,
  fallback = "/profile.jpg"
): string {
  if (!url || typeof url !== "string" || url.trim() === "") {
    return fallback
  }
  const trimmed = url.trim()

  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("blob:") ||
    trimmed.startsWith("data:")
  ) {
    return trimmed
  }

  // Nếu là file tĩnh cục bộ trong thư mục public
  if (LOCAL_PUBLIC_ASSETS.has(trimmed) || trimmed.startsWith("/svg/")) {
    return trimmed
  }

  const cleanPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`
  return `${STORAGE_BASE_URL}${cleanPath}`
}

const VIDEO_FILE_PATTERN = /\.(mp4|mov|webm|m4v)(\?.*)?$/i

/** URL có phải là file video (theo phần mở rộng) hay không. */
export function isVideoUrl(url?: string): boolean {
  if (!url) return false
  return VIDEO_FILE_PATTERN.test(url)
}

/**
 * True nếu media là video: `mediaType` là "VIDEO" (hoặc mime `video/*`),
 * hoặc URL trỏ tới file video.
 */
export function isVideoMedia(mediaUrl?: string, mediaType?: string): boolean {
  if (mediaType) {
    const normalized = mediaType.toLowerCase()
    if (normalized === "video" || normalized.startsWith("video/")) return true
  }
  return isVideoUrl(mediaUrl)
}

/**
 * Trả về poster hợp lệ cho media:
 * - `undefined` nếu thumbnailUrl rỗng
 * - `undefined` nếu thumbnailUrl trùng mediaUrl (dữ liệu cũ bị gán nhầm)
 * - `undefined` nếu thumbnailUrl chính là file video
 * - ngược lại trả về thumbnailUrl
 */
export function safePoster(
  thumbnailUrl?: string | null,
  mediaUrl?: string
): string | undefined {
  if (!thumbnailUrl) return undefined
  if (mediaUrl && thumbnailUrl === mediaUrl) return undefined
  if (isVideoUrl(thumbnailUrl)) return undefined
  return thumbnailUrl
}
