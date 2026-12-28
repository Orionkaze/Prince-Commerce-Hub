export const WHATSAPP_NUMBER = "919814274574";
export const WHATSAPP_DISPLAY_NUMBER = "+91 98142 74574";

export function buildWhatsAppUrl(message: string): string {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}

export function openWhatsAppWithMessage(message: string): string {
  const url = buildWhatsAppUrl(message);
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
  return url;
}
