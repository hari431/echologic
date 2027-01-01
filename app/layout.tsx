import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "EchoLogic — Software Behavior Intelligence",
  description:
    "EchoLogic turns authorized screen recordings into executable software knowledge: record, reconstruct, explore, simulate and verify software behavior.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
