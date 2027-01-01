import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "EchoLogic — Testing Laboratory",
  description: "EchoLogic Testing Laboratory: record, extract, compile, simulate, verify and mutation-test behavioural models from authorized recordings.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
