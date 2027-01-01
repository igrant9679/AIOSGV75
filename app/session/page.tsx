import { Suspense } from "react";
import SessionPage from "@/components/hub/SessionPage";

export default function Page() {
  return (
    <Suspense>
      <SessionPage />
    </Suspense>
  );
}
