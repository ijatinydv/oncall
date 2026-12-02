import type { Metadata } from "next";
import "./globals.css";

// page metadata gives the incident room a clear browser identity
export const metadata: Metadata = {
  title: "Oncall — Incident workspace",
  description: "An evidence-first workspace for incident response.",
};

// the root layout applies shared styles and metadata to every workspace view
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
