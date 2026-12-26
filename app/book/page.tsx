import type { Metadata } from "next";
import { Outfit, Source_Sans_3 } from "next/font/google";
import BookingPage from "../../components/BookingPage";

const outfit = Outfit({ variable: "--font-outfit", subsets: ["latin"] });
const sourceSans = Source_Sans_3({ variable: "--font-source-sans", subsets: ["latin"] });

// Clients see this page, so it replaces the app's own title and description.
export const metadata: Metadata = {
  title: "Book a call",
  description: "Pick a time that suits you.",
  robots: { index: false, follow: false },
};

export default function Book() {
  return (
    <div className={`${outfit.variable} ${sourceSans.variable}`}>
      <BookingPage />
    </div>
  );
}
