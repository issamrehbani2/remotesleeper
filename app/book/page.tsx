import type { Metadata } from "next";
import BookingPage from "../../components/BookingPage";
import { brandFonts } from "../fonts";

// Clients see this page, so it replaces the app's own title and description.
export const metadata: Metadata = {
  title: "Book a call",
  description: "Pick a time that suits you.",
  robots: { index: false, follow: false },
};

export default function Book() {
  return (
    <div className={brandFonts}>
      <BookingPage />
    </div>
  );
}
