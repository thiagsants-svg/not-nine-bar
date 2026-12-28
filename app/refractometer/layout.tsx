import type { Metadata } from "next";
import { BASE_PATH } from "@/lib/base-path";
import { APP_NAME } from "@/lib/brand";

/** Its own manifest: added to the home screen from here, the icon opens this page (not the Station) */
export const metadata: Metadata = {
  title: `Refractometer · ${APP_NAME}`,
  description: "Dose, yield and TDS: extraction for espresso, filter and more. Works offline.",
  manifest: `${BASE_PATH}/refractometer.json`,
  alternates: { canonical: "/refractometer/" },
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "TDS" },
};

export default function RefractometerLayout({ children }: { children: React.ReactNode }) {
  return children;
}
