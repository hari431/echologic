import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "EchoLogic — Recording to verified behavioural model",
  description: "Upload an authorized screen recording, extract a typed behavioral model with Gemini, and inspect the deterministic compile result.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
