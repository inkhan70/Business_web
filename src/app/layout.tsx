import type {Metadata} from 'next';
import './globals.css';
import { cn } from "@/lib/utils";
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { Toaster } from "@/components/ui/toaster";
import { AuthProvider } from '@/contexts/AuthContext';
import { CartProvider } from '@/contexts/CartContext';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { FavoritesProvider } from '@/contexts/FavoritesContext';
import { FirebaseProvider } from '@/contexts/FirebaseContext';
import { FirebaseErrorListener } from '@/components/FirebaseErrorListener';

export const metadata: Metadata = {
  metadataBase: new URL('https://inkhan70.github.io/Business_web/'),
  title: {
    default: 'Business Web | Local Business Marketplace',
    template: '%s | Business Web',
  },
  description:
    'Find local businesses, trusted suppliers, and nearby service providers. Explore a local business marketplace for shopping, discovery, and community growth.',
  keywords: [
    'local business marketplace',
    'business directory',
    'find local businesses',
    'supplier marketplace',
    'small business website',
    'shop local online',
    'business web platform',
    'local marketplace app',
  ],
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: 'Business Web | Local Business Marketplace',
    description:
      'Discover local businesses, stores, and service providers in your city through an easy-to-use local marketplace experience.',
    url: 'https://inkhan70.github.io/Business_web/',
    siteName: 'Business Web',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Business Web | Local Business Marketplace',
    description:
      'Find trusted local businesses, products, and suppliers in one growing business marketplace.',
  },
  manifest: '/manifest.json',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700&family=PT+Sans:wght@400;700&display=swap" rel="stylesheet" />
        <link rel="apple-touch-icon" href="/icons/icon-192x192.png"></link>
        <meta name="theme-color" content="#fafafa" />
      </head>
      <body className={cn("min-h-screen bg-background font-body antialiased")}>
        <FirebaseProvider>
          <AuthProvider>
            <LanguageProvider>
              <FavoritesProvider>
                  <CartProvider>
                    <FirebaseErrorListener />
                    <div className="relative flex min-h-screen flex-col">
                      <Header />
                      <main className="flex-1">{children}</main>
                      <Footer />
                    </div>
                    <Toaster />
                  </CartProvider>
              </FavoritesProvider>
            </LanguageProvider>
          </AuthProvider>
        </FirebaseProvider>
      </body>
    </html>
  );
}
