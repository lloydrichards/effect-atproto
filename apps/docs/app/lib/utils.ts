import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Allow atom consumers to override the registry's custom utilities by class.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      "font-weight": ["base", "heading"],
      radius: ["base"],
      shadow: ["shadow", "button", "panel"],
      spacing: [
        "boxShadowX",
        "boxShadowY",
        "reverseBoxShadowX",
        "reverseBoxShadowY",
      ],
      text: ["meta", "label", "brand", "section", "article"],
    },
  },
});

export function cn(...inputs: Array<ClassValue>) {
  return twMerge(clsx(inputs));
}
