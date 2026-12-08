import { appIconResponse } from "@/app/pwa-icon/app-icon";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon for iPhone and iPad (added to the page as apple-touch-icon). */
export default function AppleIcon() {
  return appIconResponse(180);
}
