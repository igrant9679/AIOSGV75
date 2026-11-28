"use client";

import { useProductName } from "./useNetSettings";

/** This network's name for the app (Settings → Network), for use inside running text. */
export default function Product() {
  return <>{useProductName()}</>;
}
