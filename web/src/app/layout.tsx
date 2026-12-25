import type { Metadata } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'VeilBid — Confidential Sealed-Bid RFQ & OTC Deal Room on BNB Chain',
  description:
    'Full-stack confidential procurement & sealed-bid settlement on BNB Smart Chain powered by Zama FHE (ERC-7984) and Nym Mixnet.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen bg-[#090b0f] text-[#f3f5f8] antialiased">
        {children}
      </body>
    </html>
  );
}
