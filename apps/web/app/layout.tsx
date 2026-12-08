import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "@/components/providers";

export const metadata: Metadata = {
  title: { default: "OminiFlow AI — Design. Automate. Orchestrate.", template: "%s · OminiFlow AI" },
  description: "AI-powered visual workflow automation for teams and developers.",
};
export const viewport: Viewport = { themeColor: "#060b1a", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
