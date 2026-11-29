import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HDR Studio",
  description: "Batch-merge bracketed exposures into natural, polished images.",
};

// System font stack rather than next/font/google: one less network fetch at
// build time, and nothing here depends on a specific typeface.
export default function RootLayout({ children }: LayoutProps<"/">) {
  // suppressHydrationWarning: extensions like Dark Reader add attributes to <html> before React hydrates
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
