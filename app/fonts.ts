import { Outfit, Source_Sans_3 } from "next/font/google";

// The landing page's fonts, for the pages that share its look.
const outfit = Outfit({ variable: "--font-outfit", subsets: ["latin"] });
const sourceSans = Source_Sans_3({ variable: "--font-source-sans", subsets: ["latin"] });

export const brandFonts = `${outfit.variable} ${sourceSans.variable}`;
